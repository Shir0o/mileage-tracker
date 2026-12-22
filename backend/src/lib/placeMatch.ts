/**
 * Server-side saved-place matching, mirroring `pwa/src/places.ts`: a point
 * belongs to the nearest saved place whose radius covers it.
 */

import type { Env } from '../types';

const EARTH_RADIUS_M = 6_371_000;

export interface PlacePoint {
  lat: number;
  lng: number;
  radius_m: number;
  address: string | null;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance between two coordinates, in metres. */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The nearest place whose radius covers the point, or null. */
export function placeFor<T extends PlacePoint>(
  lat: number | null | undefined,
  lng: number | null | undefined,
  places: readonly T[],
): T | null {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  let best: T | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const place of places) {
    const distance = haversineMeters(lat, lng, place.lat, place.lng);
    if (distance <= place.radius_m && distance < bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best;
}

interface StopCoordinates {
  start_lat?: number | null;
  start_lng?: number | null;
  end_lat?: number | null;
  end_lng?: number | null;
  start_address?: string | null;
  end_address?: string | null;
}

/**
 * The start and end addresses a new trip should be stored with: a stop inside
 * a saved place that has an address takes that address; any other stop keeps
 * the address it came with. Only places with an address are read, and nothing
 * is read when the trip has no coordinates.
 */
export async function addressesFromPlaces(
  env: Env,
  tenantId: string,
  trip: StopCoordinates,
): Promise<{ start_address: string | null; end_address: string | null }> {
  const fallback = { start_address: trip.start_address ?? null, end_address: trip.end_address ?? null };
  const hasStart = typeof trip.start_lat === 'number' && typeof trip.start_lng === 'number';
  const hasEnd = typeof trip.end_lat === 'number' && typeof trip.end_lng === 'number';
  if (!hasStart && !hasEnd) return fallback;

  const result = await env.DB.prepare(
    `SELECT lat, lng, radius_m, address FROM places
      WHERE owner_id = ? AND address IS NOT NULL AND trim(address) <> ''`,
  )
    .bind(tenantId)
    .all<PlacePoint>();
  const places = result.results ?? [];
  if (places.length === 0) return fallback;

  const start = placeFor(trip.start_lat, trip.start_lng, places);
  const end = placeFor(trip.end_lat, trip.end_lng, places);
  return {
    start_address: start?.address ?? fallback.start_address,
    end_address: end?.address ?? fallback.end_address,
  };
}
