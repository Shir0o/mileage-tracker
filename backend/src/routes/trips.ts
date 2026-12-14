/**
 * PWA review endpoints.
 *
 * `GET /api/trips` is cursor-paginated newest-first on `(started_at, id)` so the
 * queue stays stable while trips are being reviewed. `PATCH /api/trips/:id`
 * records the human review: category, notes, editable addresses, and the
 * transition to `reviewed` with an audit `reviewed_at` timestamp.
 */

import { z } from 'zod';
import { apiError, json, readJsonBody } from '../lib/http';
import { decodeCursor, encodeCursor, normalizeInstant } from '../lib/query';
import {
  categorySchema,
  formatZodIssues,
  isoDateTimeSchema,
  reviewStatusSchema,
} from '../lib/schemas';
import type { Env, TripRow } from '../types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_ID_LENGTH = 128;

const listTripsQuerySchema = z.object({
  review_status: reviewStatusSchema.optional(),
  vehicle_name: z.string().trim().min(1).max(120).optional(),
  category: categorySchema.optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z.string().trim().min(1).optional(),
});

const patchTripSchema = z
  .object({
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    review_status: reviewStatusSchema.optional(),
    distance_miles: z.number().finite().min(0).max(100_000).optional(),
  })
  .strict();

const createTripSchema = z
  .object({
    vehicle_name: z.string().trim().min(1).max(120),
    started_at: isoDateTimeSchema,
    ended_at: isoDateTimeSchema,
    distance_miles: z.number().finite().min(0).max(100_000),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Date.parse(value.ended_at) < Date.parse(value.started_at)) {
      context.addIssue({
        code: 'custom',
        path: ['ended_at'],
        message: 'ended_at must be at or after started_at',
      });
    }
  });

type PatchTripInput = z.infer<typeof patchTripSchema>;

export async function handleListTrips(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const parsedQuery = listTripsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsedQuery.success) {
    return apiError(400, 'validation_error', 'Invalid trip query parameters', {
      issues: formatZodIssues(parsedQuery.error),
    });
  }

  const query = parsedQuery.data;
  const conditions: string[] = [];
  const bindings: (string | number)[] = [];

  if (query.review_status !== undefined) {
    conditions.push('review_status = ?');
    bindings.push(query.review_status);
  }
  if (query.vehicle_name !== undefined) {
    conditions.push('vehicle_name = ?');
    bindings.push(query.vehicle_name);
  }
  if (query.category !== undefined) {
    conditions.push('category = ?');
    bindings.push(query.category);
  }

  if (query.from !== undefined) {
    const from = normalizeInstant(query.from, 'start');
    if (from === null) {
      return apiError(400, 'validation_error', '`from` must be an ISO 8601 date or timestamp', {
        issues: [{ path: 'from', message: 'Invalid date' }],
      });
    }
    conditions.push('started_at >= ?');
    bindings.push(from);
  }

  if (query.to !== undefined) {
    const to = normalizeInstant(query.to, 'end');
    if (to === null) {
      return apiError(400, 'validation_error', '`to` must be an ISO 8601 date or timestamp', {
        issues: [{ path: 'to', message: 'Invalid date' }],
      });
    }
    conditions.push('started_at <= ?');
    bindings.push(to);
  }

  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor);
    if (cursor === null) {
      return apiError(400, 'invalid_cursor', 'The pagination cursor is malformed');
    }
    conditions.push('(started_at < ? OR (started_at = ? AND id < ?))');
    bindings.push(cursor.started_at, cursor.started_at, cursor.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `SELECT * FROM trips ${whereClause} ORDER BY started_at DESC, id DESC LIMIT ?`;

  const result = await env.DB.prepare(sql)
    .bind(...bindings, query.limit + 1)
    .all<TripRow>();

  const rows = result.results ?? [];
  const hasMore = rows.length > query.limit;
  const trips = hasMore ? rows.slice(0, query.limit) : rows;
  const lastTrip = trips[trips.length - 1];
  const nextCursor =
    hasMore && lastTrip !== undefined
      ? encodeCursor({ started_at: lastTrip.started_at, id: lastTrip.id })
      : null;

  return json({ trips, next_cursor: nextCursor });
}

export async function handlePatchTrip(request: Request, env: Env, rawId: string): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = patchTripSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Trip update failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const patch = parsed.data;
  if (Object.keys(patch).length === 0) {
    return apiError(400, 'empty_patch', 'Provide at least one field to update');
  }

  const existing = await findTrip(env, id);
  if (existing === null) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }

  const { assignments, values } = buildUpdateAssignments(patch);
  await env.DB.prepare(`UPDATE trips SET ${assignments.join(', ')} WHERE id = ?`)
    .bind(...values, id)
    .run();

  const updated = await findTrip(env, id);
  if (updated === null) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }
  return json({ trip: updated });
}

/**
 * `POST /api/trips` adds a trip by hand, for a drive the phone missed. It is
 * marked `manual` for both distance and trigger so the tax record shows the
 * mileage was entered rather than measured, and it lands in the review queue.
 */
export async function handleCreateTrip(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = createTripSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Trip failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const trip = parsed.data;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO trips (
      id, vehicle_name, started_at, ended_at,
      start_lat, start_lng, end_lat, end_lng,
      start_address, end_address, distance_miles, encoded_polyline,
      category, purpose_note, review_status, distance_source, trigger_source,
      captured_at, reviewed_at, gap_dismissed_reason, gap_dismissed_prev_trip_id
    ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, 'unreviewed', 'manual', 'manual', ?, NULL, NULL, NULL)`,
  )
    .bind(
      id,
      trip.vehicle_name,
      new Date(trip.started_at).toISOString(),
      new Date(trip.ended_at).toISOString(),
      trip.start_address ?? null,
      trip.end_address ?? null,
      trip.distance_miles,
      trip.category ?? 'unassigned',
      trip.purpose_note ?? null,
      new Date().toISOString(),
    )
    .run();

  const created = await findTrip(env, id);
  return json({ trip: created }, { status: 201 });
}

/** `DELETE /api/trips/:id` removes a trip that should not be in the log at all. */
export async function handleDeleteTrip(env: Env, rawId: string): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }
  const result = await env.DB.prepare('DELETE FROM trips WHERE id = ?').bind(id).run();
  if ((result.meta.changes ?? 0) === 0) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }
  return json({ id, deleted: true });
}

function buildUpdateAssignments(patch: PatchTripInput): {
  assignments: string[];
  values: (string | number | null)[];
} {
  const assignments: string[] = [];
  const values: (string | number | null)[] = [];

  if (patch.distance_miles !== undefined) {
    // A corrected distance is no longer what the GPS measured.
    assignments.push('distance_miles = ?');
    values.push(patch.distance_miles);
    assignments.push("distance_source = 'manual'");
  }

  if (patch.category !== undefined) {
    assignments.push('category = ?');
    values.push(patch.category);
  }
  if (patch.purpose_note !== undefined) {
    assignments.push('purpose_note = ?');
    values.push(patch.purpose_note);
  }
  if (patch.start_address !== undefined) {
    assignments.push('start_address = ?');
    values.push(patch.start_address);
  }
  if (patch.end_address !== undefined) {
    assignments.push('end_address = ?');
    values.push(patch.end_address);
  }
  if (patch.review_status !== undefined) {
    assignments.push('review_status = ?');
    values.push(patch.review_status);
    assignments.push('reviewed_at = ?');
    values.push(patch.review_status === 'reviewed' ? new Date().toISOString() : null);
  }

  return { assignments, values };
}

async function findTrip(env: Env, id: string): Promise<TripRow | null> {
  const trip = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first<TripRow>();
  return trip ?? null;
}
