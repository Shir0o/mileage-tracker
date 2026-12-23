/**
 * Suggested places from the owner's own drives.
 *
 * Every drive's start and end with a GPS point is grouped with others within
 * `SPOT_RADIUS_M` of it. A stop with no GPS point (an imported or typed drive)
 * joins the spot whose drives use the same address. Spots with at least
 * `MIN_SPOT_DRIVES` distinct drives, that no saved place covers and that the
 * owner hasn't dismissed, are suggested, busiest first. Spots made only of
 * address-only stops are left out: a saved place needs a pin. A spot whose
 * address reads the same as a saved place's names that place, so the app can
 * offer to add the spot to it instead of saving a second place.
 */

import { sameAddress } from './address';
import { haversineMeters, placeFor, type PlacePoint } from './placeMatch';

/** The saved place a spot belongs to, when the caller knows it. */
export interface SavedPlaceRef {
  id: string;
  name: string;
  address: string | null;
}

/** A spot of a saved place: any spot covers the stops inside it. */
export type SavedSpot = PlacePoint & { place?: SavedPlaceRef };

/** Stops this close together are one spot. */
export const SPOT_RADIUS_M = 100;
/** A spot needs this many drives to be suggested. */
export const MIN_SPOT_DRIVES = 3;
/** Most suggestions returned. */
export const MAX_SUGGESTIONS = 100;

export interface TripStops {
  id: string;
  started_at: string;
  ended_at: string;
  start_lat: number | null;
  start_lng: number | null;
  end_lat: number | null;
  end_lng: number | null;
  start_address: string | null;
  end_address: string | null;
  review_status: string;
}

export interface DismissedSpot {
  lat: number;
  lng: number;
}

export interface SpotSuggestion {
  /** Stable enough to key a list: the centre rounded to about 10 m. */
  key: string;
  lat: number;
  lng: number;
  radius_m: number;
  /** Distinct drives that start or end here. */
  drive_count: number;
  /** Of those, drives still waiting for review. */
  unreviewed_count: number;
  /** When the latest of those drives started or ended here. */
  last_at: string;
  /** The address those drives use most, or null when none has one. */
  address: string | null;
  /** Other spellings of the address the drives used, most used first (up to 3). */
  other_addresses: string[];
  /** The saved place with the same address, if any: add this spot to it. */
  place_id: string | null;
  place_name: string | null;
}

const WORDS: Record<string, string> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  street: 'st',
  avenue: 'ave',
  boulevard: 'blvd',
  road: 'rd',
  drive: 'dr',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  parkway: 'pkwy',
  highway: 'hwy',
  circle: 'cir',
  terrace: 'ter',
};

/**
 * A comparable form of an address: lower case, no punctuation, common street
 * words shortened, and only the street line and town kept, so "12 North Elm
 * Street, Springfield, CO 80301" equals "12 N Elm St, Springfield".
 */
export function addressKey(address: string | null | undefined): string {
  return (address ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .slice(0, 2)
    .map((part) =>
      part
        .toLowerCase()
        .replace(/[.#]/g, '')
        .split(/\s+/)
        .map((word) => WORDS[word] ?? word)
        .join(' '),
    )
    .join(', ');
}

interface Stop {
  tripId: string;
  at: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  unreviewed: boolean;
}

interface Cluster {
  lat: number;
  lng: number;
  /** Coordinate stops counted into the running centre. */
  points: number;
  stops: Stop[];
}

function finite(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function stopsOf(trips: readonly TripStops[]): Stop[] {
  const stops: Stop[] = [];
  for (const trip of trips) {
    const unreviewed = trip.review_status !== 'reviewed';
    for (const [at, lat, lng, address] of [
      [trip.started_at, trip.start_lat, trip.start_lng, trip.start_address],
      [trip.ended_at, trip.end_lat, trip.end_lng, trip.end_address],
    ] as const) {
      const text = address?.trim() || null;
      const hasPoint = finite(lat) && finite(lng);
      if (!hasPoint && text === null) continue;
      stops.push({
        tripId: trip.id,
        at,
        lat: hasPoint ? lat : null,
        lng: hasPoint ? lng : null,
        address: text,
        unreviewed,
      });
    }
  }
  return stops;
}

function cluster(stops: readonly Stop[]): Cluster[] {
  const clusters: Cluster[] = [];
  for (const stop of stops) {
    if (stop.lat === null || stop.lng === null) continue;
    let best: Cluster | null = null;
    let bestDistance = SPOT_RADIUS_M;
    for (const candidate of clusters) {
      const distance = haversineMeters(stop.lat, stop.lng, candidate.lat, candidate.lng);
      if (distance <= bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (best === null) {
      clusters.push({ lat: stop.lat, lng: stop.lng, points: 1, stops: [stop] });
    } else {
      best.points += 1;
      best.lat += (stop.lat - best.lat) / best.points;
      best.lng += (stop.lng - best.lng) / best.points;
      best.stops.push(stop);
    }
  }
  return clusters;
}

/** Address spellings by use, most used first, one per comparable form. */
function addressesByUse(stops: readonly Stop[]): string[] {
  const byKey = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const stop of stops) {
    if (stop.address === null) continue;
    const key = addressKey(stop.address);
    const entry = byKey.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    entry.count += 1;
    entry.spellings.set(stop.address, (entry.spellings.get(stop.address) ?? 0) + 1);
    byKey.set(key, entry);
  }
  const ranked: string[] = [];
  const keys = [...byKey.values()].sort((a, b) => b.count - a.count);
  for (const entry of keys) {
    const spellings = [...entry.spellings.entries()].sort((a, b) => b[1] - a[1]).map(([text]) => text);
    ranked.push(...spellings);
  }
  return ranked;
}

/** Suggested places, busiest first. */
export function suggestSpots(
  trips: readonly TripStops[],
  places: readonly SavedSpot[],
  dismissed: readonly DismissedSpot[],
): SpotSuggestion[] {
  const saved = new Map<string, SavedPlaceRef>();
  for (const spot of places) {
    if (spot.place !== undefined && spot.place.address !== null) saved.set(spot.place.id, spot.place);
  }
  const stops = stopsOf(trips);
  const clusters = cluster(stops);

  // Address-only stops join the spot whose drives use that address most.
  const spotByAddress = new Map<string, { cluster: Cluster; uses: number }>();
  for (const item of clusters) {
    const uses = new Map<string, number>();
    for (const stop of item.stops) {
      if (stop.address !== null) {
        const key = addressKey(stop.address);
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of uses) {
      const current = spotByAddress.get(key);
      if (current === undefined || count > current.uses) {
        spotByAddress.set(key, { cluster: item, uses: count });
      }
    }
  }
  for (const stop of stops) {
    if (stop.lat !== null || stop.address === null) continue;
    spotByAddress.get(addressKey(stop.address))?.cluster.stops.push(stop);
  }

  const suggestions: SpotSuggestion[] = [];
  for (const item of clusters) {
    const tripIds = new Set(item.stops.map((stop) => stop.tripId));
    if (tripIds.size < MIN_SPOT_DRIVES) continue;
    if (placeFor(item.lat, item.lng, places) !== null) continue;
    if (dismissed.some((spot) => haversineMeters(item.lat, item.lng, spot.lat, spot.lng) <= SPOT_RADIUS_M)) continue;
    const unreviewed = new Set(item.stops.filter((stop) => stop.unreviewed).map((stop) => stop.tripId));
    let last = '';
    for (const stop of item.stops) {
      if (stop.at > last) last = stop.at;
    }
    const [address = null, ...others] = addressesByUse(item.stops);
    const sameAs =
      address === null ? undefined : [...saved.values()].find((place) => sameAddress(place.address, address));
    suggestions.push({
      key: `${item.lat.toFixed(4)},${item.lng.toFixed(4)}`,
      lat: Math.round(item.lat * 1e6) / 1e6,
      lng: Math.round(item.lng * 1e6) / 1e6,
      radius_m: SPOT_RADIUS_M,
      drive_count: tripIds.size,
      unreviewed_count: unreviewed.size,
      last_at: last,
      address,
      other_addresses: others.filter((text) => text !== address).slice(0, 3),
      place_id: sameAs?.id ?? null,
      place_name: sameAs?.name ?? null,
    });
  }
  return suggestions
    .sort((a, b) => b.drive_count - a.drive_count || b.last_at.localeCompare(a.last_at))
    .slice(0, MAX_SUGGESTIONS);
}
