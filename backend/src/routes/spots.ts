/**
 * Suggested places from the owner's own drives (see `lib/spotSuggestions.ts`).
 *
 *   GET  /api/places/suggestions           Spots to save, busiest first (Access)
 *   POST /api/places/suggestions/dismiss   Never suggest this spot again (Access)
 *   GET  /api/ingest/review-summary        Counts for the phone's daily reminder (bearer)
 */

import { z } from 'zod';
import { apiError, json, readJsonBody } from '../lib/http';
import { loadPins, spotsOf, type PlacePoint } from '../lib/placeMatch';
import { formatZodIssues } from '../lib/schemas';
import { suggestSpots, type DismissedSpot, type TripStops } from '../lib/spotSuggestions';
import { OWNER_TENANT_ID, type Env } from '../types';

/** Most drives read to find spots; years of driving. */
const MAX_TRIPS = 20_000;
/** Most dismissed spots kept per owner. */
const MAX_DISMISSED = 1_000;

const dismissSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .strict();

async function loadSuggestions(env: Env, tenantId: string) {
  const [trips, places, pins, dismissed] = await Promise.all([
    env.DB.prepare(
      `SELECT id, started_at, ended_at, start_lat, start_lng, end_lat, end_lng,
              start_address, end_address, review_status
         FROM trips WHERE owner_id = ? ORDER BY started_at DESC LIMIT ?`,
    )
      .bind(tenantId, MAX_TRIPS)
      .all<TripStops>(),
    env.DB.prepare('SELECT id, name, lat, lng, radius_m, address FROM places WHERE owner_id = ?')
      .bind(tenantId)
      .all<PlacePoint & { id: string; name: string }>(),
    loadPins(env, tenantId),
    env.DB.prepare('SELECT lat, lng FROM dismissed_spots WHERE owner_id = ?')
      .bind(tenantId)
      .all<DismissedSpot>(),
  ]);
  return {
    trips: trips.results ?? [],
    suggestions: suggestSpots(
      trips.results ?? [],
      spotsOf(places.results ?? [], pins),
      dismissed.results ?? [],
    ),
  };
}

export async function handleListPlaceSuggestions(env: Env, tenantId: string): Promise<Response> {
  const { suggestions } = await loadSuggestions(env, tenantId);
  return json({ suggestions });
}

export async function handleDismissPlaceSuggestion(request: Request, env: Env, tenantId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  const parsed = dismissSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Invalid spot', { issues: formatZodIssues(parsed.error) });
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM dismissed_spots WHERE owner_id = ?')
    .bind(tenantId)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_DISMISSED) {
    return apiError(409, 'limit_reached', `At most ${MAX_DISMISSED} dismissed spots`);
  }
  await env.DB.prepare('INSERT INTO dismissed_spots (id, owner_id, lat, lng, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), tenantId, parsed.data.lat, parsed.data.lng, new Date().toISOString())
    .run();
  return new Response(null, { status: 204 });
}

/**
 * What the phone's daily reminder says: drives waiting for review, and how
 * many of them end at a spot that could be saved as a place.
 */
export async function handleReviewSummary(env: Env): Promise<Response> {
  const { trips, suggestions } = await loadSuggestions(env, OWNER_TENANT_ID);
  const unreviewed = trips.filter((trip) => trip.review_status !== 'reviewed').length;
  const atSpots = suggestions.reduce((sum, spot) => sum + spot.unreviewed_count, 0);
  return json({
    unreviewed,
    unreviewed_at_unsaved_spots: Math.min(unreviewed, atSpots),
    unsaved_spots: suggestions.filter((spot) => spot.unreviewed_count > 0).length,
  });
}
