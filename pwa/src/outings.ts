/**
 * Outing grouping: several drives that are really one trip out (home → client
 * → supplier → home). Pure functions over the loaded drives, so the rules are
 * testable without React.
 */

/** The longest wait between one drive's end and the next drive's start inside one outing. */
export const MAX_OUTING_GAP_MS = 4 * 60 * 60 * 1000;

/** The next drive must start this close to where the last one ended, when both are known. */
export const MAX_OUTING_JUMP_METERS = 300;

/** The fields grouping reads; any `Trip` satisfies it. */
export interface OutingTrip {
  id: string;
  started_at: string;
  ended_at: string | null;
  distance_miles: number;
  start_lat?: number | null;
  start_lng?: number | null;
  end_lat?: number | null;
  end_lng?: number | null;
}

export interface Outing<T extends OutingTrip = OutingTrip> {
  /** Drive ids, earliest first. */
  ids: string[];
  /** The drives themselves, earliest first. */
  trips: T[];
  totalMiles: number;
  /** When the first drive started (ISO). */
  firstStart: string;
  /** When the last drive ended, or started if it has no end (ISO). */
  lastEnd: string;
}

function toMillis(value: string): number {
  return new Date(value).getTime();
}

function endOf(trip: OutingTrip): string {
  return trip.ended_at ?? trip.started_at;
}

function dayKey(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Great-circle distance in meters. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function isNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Whether `next` continues the outing that `previous` was the latest drive of. */
export function continuesOuting(previous: OutingTrip, next: OutingTrip): boolean {
  if (dayKey(previous.started_at) !== dayKey(next.started_at)) {
    return false;
  }
  const gap = toMillis(next.started_at) - toMillis(endOf(previous));
  if (!Number.isFinite(gap) || gap > MAX_OUTING_GAP_MS) {
    return false;
  }
  const { end_lat, end_lng } = previous;
  const { start_lat, start_lng } = next;
  if (isNumber(end_lat) && isNumber(end_lng) && isNumber(start_lat) && isNumber(start_lng)) {
    return distanceMeters(end_lat, end_lng, start_lat, start_lng) <= MAX_OUTING_JUMP_METERS;
  }
  return true;
}

/**
 * Groups drives into outings and returns a lookup from drive id to its outing.
 * Drives that are alone are not outings and are absent from the map.
 */
export function groupOutings<T extends OutingTrip>(trips: readonly T[]): Map<string, Outing<T>> {
  const sorted = [...trips].sort((a, b) =>
    a.started_at === b.started_at ? a.id.localeCompare(b.id) : toMillis(a.started_at) - toMillis(b.started_at),
  );
  const lookup = new Map<string, Outing<T>>();
  let run: T[] = [];

  function flush() {
    if (run.length >= 2) {
      const outing: Outing<T> = {
        ids: run.map((trip) => trip.id),
        trips: run,
        totalMiles: run.reduce((sum, trip) => sum + trip.distance_miles, 0),
        firstStart: run[0].started_at,
        lastEnd: endOf(run[run.length - 1]),
      };
      for (const trip of run) {
        lookup.set(trip.id, outing);
      }
    }
    run = [];
  }

  for (const trip of sorted) {
    const last = run[run.length - 1];
    if (last !== undefined && !continuesOuting(last, trip)) {
      flush();
    }
    run.push(trip);
  }
  flush();
  return lookup;
}
