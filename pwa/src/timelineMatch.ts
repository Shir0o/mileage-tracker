/**
 * Lines Timeline visits up with logged drives, to correct their addresses.
 *
 * The phone's start/end points are GPS fixes taken around when the car
 * started or stopped, so they can land on a neighbour's lot or the street.
 * Timeline's visit for the same stop is pinned to the place itself. A drive's
 * end matches the visit that began as it ended; its start matches the visit
 * that ended as it began. Nothing about the drive besides its addresses is
 * ever proposed for change.
 */

import type { Place, Trip } from './api';
import { haversineMeters, placeFor, type TripStop } from './places';
import type { TimelineVisit } from './timeline';

const MINUTE_MS = 60_000;

/**
 * How far apart in time a visit's edge and the drive's edge may be. The phone
 * notices a stop a few minutes late, and Timeline may close a visit a little
 * before the car moves, so the window leans that way.
 */
const WINDOW_WITH_COORDS = { beforeMin: 20, afterMin: 45 };
/** Drives with no GPS point (typed or imported) match on time alone, so tighter. */
const WINDOW_TIME_ONLY = { beforeMin: 10, afterMin: 20 };
/** A visit farther than this from the phone's point is a different stop. */
export const MAX_MATCH_DISTANCE_M = 2_000;
/** Within this, the phone's point was already at the place. */
export const CLOSE_ENOUGH_M = 75;

export interface StopMatch {
  trip: Trip;
  stop: TripStop;
  visit: TimelineVisit;
  /** Metres between the phone's point and the Timeline place; null when the drive has no point. */
  distance_m: number | null;
  /** Minutes between the drive's edge and the visit's edge. */
  gap_min: number;
}

function ms(iso: string): number {
  return Date.parse(iso);
}

function stopPoint(trip: Trip, stop: TripStop): { lat: number; lng: number } | null {
  const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
  const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : null;
}

/** Index of the first item whose key is at or after `target`. */
function lowerBound(sorted: readonly { key: number }[], target: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid].key < target) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

interface Edge {
  key: number;
  visit: TimelineVisit;
}

function matchStop(trip: Trip, stop: TripStop, edges: readonly Edge[]): StopMatch | null {
  const point = stopPoint(trip, stop);
  const window = point === null ? WINDOW_TIME_ONLY : WINDOW_WITH_COORDS;
  // A drive's end meets the start of the next visit; its start meets the end of the
  // last one. For an end, the visit may begin a little before the phone noticed the
  // stop; for a start, the visit may end a little after the car left.
  const edge = ms(stop === 'end' ? trip.ended_at : trip.started_at);
  const low = stop === 'end' ? edge - window.beforeMin * MINUTE_MS : edge - window.afterMin * MINUTE_MS;
  const high = stop === 'end' ? edge + window.afterMin * MINUTE_MS : edge + window.beforeMin * MINUTE_MS;
  let best: StopMatch | null = null;
  for (let index = lowerBound(edges, low); index < edges.length && edges[index].key <= high; index += 1) {
    const { key, visit } = edges[index];
    const distance = point === null ? null : haversineMeters(point.lat, point.lng, visit.lat, visit.lng);
    if (distance !== null && distance > MAX_MATCH_DISTANCE_M) {
      continue;
    }
    const gap = Math.abs(key - edge) / MINUTE_MS;
    if (best === null || gap < best.gap_min) {
      best = { trip, stop, visit, distance_m: distance, gap_min: gap };
    }
  }
  return best;
}

function edgesBy(visits: readonly TimelineVisit[], field: 'started_at' | 'ended_at'): Edge[] {
  return visits
    .map((visit) => ({ key: ms(visit[field]), visit }))
    .filter((edge) => Number.isFinite(edge.key))
    .sort((a, b) => a.key - b.key);
}

/** One start and one end match at most per drive. */
export function matchTimelineStops(trips: readonly Trip[], visits: readonly TimelineVisit[]): StopMatch[] {
  const starts = edgesBy(visits, 'started_at');
  const ends = edgesBy(visits, 'ended_at');
  const matches: StopMatch[] = [];
  for (const trip of trips) {
    const end = matchStop(trip, 'end', starts);
    const start = matchStop(trip, 'start', ends);
    if (start !== null) matches.push(start);
    if (end !== null) matches.push(end);
  }
  return matches;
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
  way: 'way',
};

/**
 * A comparable form of an address: lower case, no punctuation, common street
 * words shortened, and only the street line and town kept, so "815 North
 * Bristol Street, Santa Ana, CA 92703, USA" equals "815 N Bristol St, Santa Ana".
 */
export function addressKey(address: string | null | undefined): string {
  const parts = (address ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return parts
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

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  return addressKey(a) === addressKey(b);
}

/** Where a proposed address came from, shown beside it. */
export type AddressSource = 'timeline' | 'saved_place' | 'openstreetmap';

/**
 * The address the Timeline export itself settles for a visit, without any
 * lookup: Takeout files carry one, and a visit inside a saved place with an
 * address takes the place's. Otherwise null, and it needs a lookup.
 */
export function knownAddress(
  visit: TimelineVisit,
  places: readonly Place[],
): { address: string; source: AddressSource } | null {
  if (visit.address !== null) {
    return { address: visit.address, source: 'timeline' };
  }
  const place = placeFor(visit.lat, visit.lng, places);
  if (place !== null && place.address !== null && place.address.trim() !== '') {
    return { address: place.address.trim(), source: 'saved_place' };
  }
  return null;
}

/** One key per distinct place, so each is looked up once. */
export function visitLookupKey(visit: Pick<TimelineVisit, 'lat' | 'lng' | 'place_id'>): string {
  return visit.place_id ?? `${visit.lat.toFixed(5)},${visit.lng.toFixed(5)}`;
}

export interface AddressChange {
  /** `${trip id}:${stop}`. */
  key: string;
  trip: Trip;
  stop: TripStop;
  old_address: string | null;
  new_address: string;
  source: AddressSource;
  visit: TimelineVisit;
  distance_m: number | null;
  /** Preselected: the phone's point was off, or the drive had no address. */
  suggested: boolean;
}

/**
 * Turns matches into proposed changes, given the addresses resolved so far
 * (by `visitLookupKey`). Matches with no address yet, or whose address already
 * reads the same, are left out.
 */
export function proposeChanges(
  matches: readonly StopMatch[],
  places: readonly Place[],
  looked: ReadonlyMap<string, string>,
): AddressChange[] {
  const changes: AddressChange[] = [];
  for (const match of matches) {
    const known = knownAddress(match.visit, places);
    const lookedUp = looked.get(visitLookupKey(match.visit));
    const resolved =
      known ?? (lookedUp !== undefined ? { address: lookedUp, source: 'openstreetmap' as const } : null);
    if (resolved === null) {
      continue;
    }
    const old = match.stop === 'start' ? match.trip.start_address : match.trip.end_address;
    if (sameAddress(old, resolved.address)) {
      continue;
    }
    const blank = old === null || old.trim() === '';
    changes.push({
      key: `${match.trip.id}:${match.stop}`,
      trip: match.trip,
      stop: match.stop,
      old_address: blank ? null : old,
      new_address: resolved.address,
      source: resolved.source,
      visit: match.visit,
      distance_m: match.distance_m,
      suggested: blank || match.distance_m === null || match.distance_m > CLOSE_ENOUGH_M,
    });
  }
  // Newest drive first; a drive's start before its end.
  return changes.sort((a, b) =>
    a.trip.started_at === b.trip.started_at
      ? (a.stop === 'start' ? -1 : 1)
      : b.trip.started_at.localeCompare(a.trip.started_at),
  );
}

/** Visits that still need an address looked up, one per place. */
export function visitsNeedingLookup(
  matches: readonly StopMatch[],
  places: readonly Place[],
  looked: ReadonlyMap<string, string>,
): TimelineVisit[] {
  const seen = new Map<string, TimelineVisit>();
  for (const match of matches) {
    const key = visitLookupKey(match.visit);
    if (seen.has(key) || looked.has(key) || knownAddress(match.visit, places) !== null) {
      continue;
    }
    seen.set(key, match.visit);
  }
  return [...seen.values()];
}

/** The time span to load drives for: the export's range, padded an hour each way. */
export function timelineRange(visits: readonly TimelineVisit[]): { from: string; to: string } | null {
  if (visits.length === 0) {
    return null;
  }
  let from = visits[0].started_at;
  let to = visits[0].ended_at;
  for (const visit of visits) {
    if (visit.started_at < from) from = visit.started_at;
    if (visit.ended_at > to) to = visit.ended_at;
  }
  return {
    from: new Date(ms(from) - 60 * MINUTE_MS).toISOString(),
    to: new Date(ms(to) + 60 * MINUTE_MS).toISOString(),
  };
}
