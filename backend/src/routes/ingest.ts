/**
 * Android upload endpoint.
 *
 * `PUT /api/ingest/trips/:id` is deliberately non-destructive: the insert uses
 * `INSERT OR IGNORE` so a cellular timeout retry can never overwrite a row that
 * already exists (and, in particular, never clobbers human-reviewed tax edits).
 * A phone-captured stop inside a saved place that has an address is stored
 * with that address instead of the phone's guess; existing rows never change.
 *
 * `PUT /api/ingest/trips/:id/route` adds the recorded route to a trip that was
 * uploaded before the phone sent routes. It only fills an empty route.
 */

import { z } from 'zod';
import { apiError, json, readJsonBody } from '../lib/http';
import { categorySchema, distanceSourceSchema, formatZodIssues, isoDateTimeSchema, triggerSourceSchema } from '../lib/schemas';
import { addressesFromPlaces } from '../lib/placeMatch';
import { OWNER_TENANT_ID, type Env } from '../types';

const MAX_ID_LENGTH = 128;

const ingestTripSchema = z
  .object({
    vehicle_name: z.string().trim().min(1).max(120),
    started_at: isoDateTimeSchema,
    ended_at: isoDateTimeSchema,
    start_lat: z.number().finite().min(-90).max(90).nullish(),
    start_lng: z.number().finite().min(-180).max(180).nullish(),
    end_lat: z.number().finite().min(-90).max(90).nullish(),
    end_lng: z.number().finite().min(-180).max(180).nullish(),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    distance_miles: z.number().finite().min(0).max(100_000),
    encoded_polyline: z.string().max(200_000).nullish(),
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
    distance_source: distanceSourceSchema,
    trigger_source: triggerSourceSchema,
    captured_at: isoDateTimeSchema,
  })
  .superRefine((value, context) => {
    // GPS-measured trips come from the phone and always carry both endpoints.
    // Imported and manual trips may only have addresses.
    if (value.distance_source === 'gps_measured') {
      for (const field of ['start_lat', 'start_lng', 'end_lat', 'end_lng'] as const) {
        if (value[field] === undefined || value[field] === null) {
          context.addIssue({
            code: 'custom',
            path: [field],
            message: `${field} is required for gps_measured trips`,
          });
        }
      }
    }
    if (Date.parse(value.ended_at) < Date.parse(value.started_at)) {
      context.addIssue({
        code: 'custom',
        path: ['ended_at'],
        message: 'ended_at must be at or after started_at',
      });
    }
  });

const INSERT_TRIP_SQL = `
  INSERT OR IGNORE INTO trips (
    id, owner_id, vehicle_name, started_at, ended_at,
    start_lat, start_lng, end_lat, end_lng,
    start_address, end_address, distance_miles, encoded_polyline,
    category, purpose_note, review_status, distance_source, trigger_source,
    captured_at, reviewed_at, gap_dismissed_reason, gap_dismissed_prev_trip_id
  ) VALUES (?, 'owner', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?, ?, ?, NULL, NULL, NULL)
`;

export async function handleIngestTrip(request: Request, env: Env, rawId: string): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = ingestTripSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Trip payload failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const trip = parsed.data;
  const startedAt = new Date(trip.started_at).toISOString();
  const endedAt = new Date(trip.ended_at).toISOString();
  const capturedAt = new Date(trip.captured_at).toISOString();
  // A one-off import keeps the addresses the owner typed in the old app.
  const addresses =
    trip.trigger_source === 'imported'
      ? { start_address: trip.start_address ?? null, end_address: trip.end_address ?? null }
      : await addressesFromPlaces(env, OWNER_TENANT_ID, trip);

  const result = await env.DB.prepare(INSERT_TRIP_SQL)
    .bind(
      id,
      trip.vehicle_name,
      startedAt,
      endedAt,
      trip.start_lat ?? null,
      trip.start_lng ?? null,
      trip.end_lat ?? null,
      trip.end_lng ?? null,
      addresses.start_address,
      addresses.end_address,
      trip.distance_miles,
      trip.encoded_polyline ?? null,
      trip.category ?? 'unassigned',
      // Only a one-off import (e.g. from TripLog) brings an existing purpose
      // note; the phone never sets review fields.
      trip.trigger_source === 'imported' ? (trip.purpose_note ?? null) : null,
      trip.distance_source,
      trip.trigger_source,
      capturedAt,
    )
    .run();

  const inserted = (result.meta.changes ?? 0) > 0;
  return json({ id, inserted }, { status: 200 });
}

const ingestRouteSchema = z
  .object({
    // Encoded polylines only use the characters "?" (63) to "~" (126).
    encoded_polyline: z.string().min(1).max(200_000).regex(/^[?-~]+$/),
  })
  .strict();

/**
 * Fills in a missing route on an existing trip and touches nothing else: not
 * miles, category or review state, and never a route that is already there. A
 * deleted trip stays deleted, so the phone is told `no_trip` with a 200.
 */
export async function handleIngestTripRoute(request: Request, env: Env, rawId: string): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = ingestRouteSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Route payload failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const result = await env.DB.prepare(
    'UPDATE trips SET encoded_polyline = ? WHERE id = ? AND owner_id = ? AND encoded_polyline IS NULL',
  )
    .bind(parsed.data.encoded_polyline, id, OWNER_TENANT_ID)
    .run();
  if ((result.meta.changes ?? 0) > 0) {
    return json({ id, route: 'added' });
  }
  const existing = await env.DB.prepare('SELECT 1 FROM trips WHERE id = ? AND owner_id = ?')
    .bind(id, OWNER_TENANT_ID)
    .first();
  return json({ id, route: existing === null ? 'no_trip' : 'exists' });
}
