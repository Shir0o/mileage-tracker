/**
 * Outing grouping: several drives that are really one trip out (home → client
 * → supplier → home). Pure functions over the loaded drives, so the rules are
 * testable without React.
 *
 * A drive continues the previous drive's outing when it starts on the same
 * local day, within MAX_OUTING_GAP_MS of the previous end, and within
 * MAX_OUTING_JUMP_METERS of where the previous drive ended (when both known).
 * Arriving home ends an outing: if the previous drive ended inside a home
 * anchor, the next drive starts a new one. A drive that leaves home and returns
 * with no stop therefore stays alone. Home is a saved place named "Home", or is
 * inferred from where the days start and end (see homeAnchors).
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

/** A circle that counts as home. */
export interface HomeAnchor {
  lat: number;
  lng: number;
  radius_m: number;
}

/** Default radius when home is inferred, not saved. */
export const INFERRED_HOME_RADIUS_METERS = 150;

interface HomePoint {
  lat: number;
  lng: number;
  day: string;
}

/**
 * Where "home" is. Saved places whose name is "Home" (trimmed, case-insensitive) win; when there are
 * none, infer one from the drives: cluster the start point of each local day's first drive and the end
 * point of each day's last drive (points within INFERRED_HOME_RADIUS_METERS of each other join a
 * cluster), and take the biggest cluster if it has at least 2 points and covers at least 2 distinct days.
 * Use the cluster's mean as centre and INFERRED_HOME_RADIUS_METERS as radius. Otherwise return [].
 */
export function homeAnchors(
  places: readonly {
    name: string;
    lat: number;
    lng: number;
    radius_m: number;
    extra_pins?: readonly { lat: number; lng: number; radius_m: number }[];
  }[],
  trips: readonly OutingTrip[],
): HomeAnchor[] {
  const saved = places
    .filter((place) => place.name.trim().toLowerCase() === 'home')
    .flatMap((place) => [
      { lat: place.lat, lng: place.lng, radius_m: place.radius_m },
      ...(place.extra_pins ?? []).map((pin) => ({ lat: pin.lat, lng: pin.lng, radius_m: pin.radius_m })),
    ]);
  if (saved.length > 0) {
    return saved;
  }

  const byDay = new Map<string, OutingTrip[]>();
  for (const trip of trips) {
    const key = dayKey(trip.started_at);
    const list = byDay.get(key);
    if (list) {
      list.push(trip);
    } else {
      byDay.set(key, [trip]);
    }
  }
  const points: HomePoint[] = [];
  for (const [day, list] of byDay) {
    list.sort((a, b) => toMillis(a.started_at) - toMillis(b.started_at));
    const first = list[0];
    const last = list[list.length - 1];
    if (isNumber(first.start_lat) && isNumber(first.start_lng)) {
      points.push({ lat: first.start_lat, lng: first.start_lng, day });
    }
    if (isNumber(last.end_lat) && isNumber(last.end_lng)) {
      points.push({ lat: last.end_lat, lng: last.end_lng, day });
    }
  }

  const clusters: { lat: number; lng: number; members: HomePoint[] }[] = [];
  for (const point of points) {
    const cluster = clusters.find(
      (c) => distanceMeters(c.lat, c.lng, point.lat, point.lng) <= INFERRED_HOME_RADIUS_METERS,
    );
    if (cluster) {
      cluster.members.push(point);
      cluster.lat = cluster.members.reduce((sum, m) => sum + m.lat, 0) / cluster.members.length;
      cluster.lng = cluster.members.reduce((sum, m) => sum + m.lng, 0) / cluster.members.length;
    } else {
      clusters.push({ lat: point.lat, lng: point.lng, members: [point] });
    }
  }
  let best: (typeof clusters)[number] | undefined;
  for (const cluster of clusters) {
    if (best === undefined || cluster.members.length > best.members.length) {
      best = cluster;
    }
  }
  if (best === undefined || best.members.length < 2 || new Set(best.members.map((m) => m.day)).size < 2) {
    return [];
  }
  return [{ lat: best.lat, lng: best.lng, radius_m: INFERRED_HOME_RADIUS_METERS }];
}

/** Whether `next` continues the outing that `previous` was the latest drive of. */
export function continuesOuting(
  previous: OutingTrip,
  next: OutingTrip,
  homes: readonly HomeAnchor[] = [],
): boolean {
  if (dayKey(previous.started_at) !== dayKey(next.started_at)) {
    return false;
  }
  const gap = toMillis(next.started_at) - toMillis(endOf(previous));
  if (!Number.isFinite(gap) || gap > MAX_OUTING_GAP_MS) {
    return false;
  }
  const { end_lat, end_lng } = previous;
  if (
    isNumber(end_lat) &&
    isNumber(end_lng) &&
    homes.some((home) => distanceMeters(end_lat, end_lng, home.lat, home.lng) <= home.radius_m)
  ) {
    return false;
  }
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
export function groupOutings<T extends OutingTrip>(
  trips: readonly T[],
  homes: readonly HomeAnchor[] = [],
): Map<string, Outing<T>> {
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
    if (last !== undefined && !continuesOuting(last, trip, homes)) {
      flush();
    }
    run.push(trip);
  }
  flush();
  return lookup;
}
