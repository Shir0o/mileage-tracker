/**
 * Reads a Google Maps Timeline export and pulls out its place visits.
 *
 * Three shapes are understood:
 * - **device**: Android's on-device export (Settings › Location › Timeline ›
 *   Export Timeline data), `{ semanticSegments: [...] }`. Visits carry a Google
 *   place id and the place's own coordinates as `"33.74°, -117.86°"`, but no
 *   address or name.
 * - **ios**: the iOS app's export, a top-level array of segments with
 *   `"geo:33.74,-117.86"` locations and `placeID`.
 * - **takeout**: the older Takeout "Semantic Location History" monthly files,
 *   `{ timelineObjects: [...] }`, whose visits also carry an address and name.
 *
 * The file is read in the browser only; nothing here sends it anywhere.
 */

export type TimelineFormat = 'device' | 'ios' | 'takeout';

export interface TimelineVisit {
  /** UTC ISO instant the visit began. */
  started_at: string;
  /** UTC ISO instant the visit ended. */
  ended_at: string;
  /** The place's coordinates (Google's pin for the place, not a phone fix). */
  lat: number;
  lng: number;
  /** Google place id, when the export names one. */
  place_id: string | null;
  /** Place name (Takeout files only). */
  name: string | null;
  /** Street address (Takeout files only). */
  address: string | null;
  /**
   * What Timeline thinks the place is to you, as the export spells it
   * ("HOME", "INFERRED_WORK", "TYPE_HOME", "Unknown"…), when it says.
   */
  semantic_type?: string | null;
}

export interface ParsedTimeline {
  format: TimelineFormat;
  /** Oldest first. */
  visits: TimelineVisit[];
}

export class TimelineFormatError extends Error {
  constructor(message = "This file doesn't look like a Google Timeline export.") {
    super(message);
    this.name = 'TimelineFormatError';
  }
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function validCoords(lat: number, lng: number): { lat: number; lng: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  if (lat === 0 && lng === 0) {
    return null;
  }
  return { lat, lng };
}

/** `"33.7455°, -117.8677°"`, `"geo:33.7455,-117.8677"` or `"33.7455,-117.8677"`. */
export function parseLatLng(value: unknown): { lat: number; lng: number } | null {
  const text = str(value);
  if (text === null) {
    return null;
  }
  const match = /^(?:geo:)?\s*(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)°?\s*$/.exec(text);
  if (match === null) {
    return null;
  }
  return validCoords(Number(match[1]), Number(match[2]));
}

function e7(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }
  return validCoords(lat / 1e7, lng / 1e7);
}

function instant(value: unknown): string | null {
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const text = str(value);
  if (text === null) {
    return null;
  }
  const date = new Date(/^\d+$/.test(text) ? Number(text) : text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function visit(
  startRaw: unknown,
  endRaw: unknown,
  coords: { lat: number; lng: number } | null,
  placeId: unknown,
  name: unknown = null,
  address: unknown = null,
  semanticType: unknown = null,
): TimelineVisit | null {
  const started = instant(startRaw);
  const ended = instant(endRaw);
  if (coords === null || started === null || ended === null || ended < started) {
    return null;
  }
  return {
    started_at: started,
    ended_at: ended,
    lat: coords.lat,
    lng: coords.lng,
    place_id: str(placeId),
    name: str(name),
    address: str(address),
    semantic_type: str(semanticType),
  };
}

/**
 * Nested visits describe the same stay at coarser levels (a store, then its
 * mall, then the city). Only the most specific level is a destination.
 */
function isTopLevel(hierarchyLevel: unknown): boolean {
  return hierarchyLevel === undefined || hierarchyLevel === null || Number(hierarchyLevel) === 0;
}

function fromDevice(segments: unknown[]): TimelineVisit[] {
  const visits: TimelineVisit[] = [];
  for (const segment of segments) {
    if (!isObject(segment) || !isObject(segment.visit)) {
      continue;
    }
    const raw = segment.visit;
    const candidate = isObject(raw.topCandidate) ? raw.topCandidate : null;
    if (candidate === null || !isTopLevel(raw.hierarchyLevel)) {
      continue;
    }
    const location = isObject(candidate.placeLocation) ? candidate.placeLocation.latLng : candidate.placeLocation;
    const parsed = visit(
      segment.startTime,
      segment.endTime,
      parseLatLng(location),
      candidate.placeId,
      null,
      null,
      candidate.semanticType,
    );
    if (parsed !== null) {
      visits.push(parsed);
    }
  }
  return visits;
}

function fromIos(segments: unknown[]): TimelineVisit[] {
  const visits: TimelineVisit[] = [];
  for (const segment of segments) {
    if (!isObject(segment) || !isObject(segment.visit)) {
      continue;
    }
    const raw = segment.visit;
    const candidate = isObject(raw.topCandidate) ? raw.topCandidate : null;
    if (candidate === null || !isTopLevel(raw.hierarchyLevel)) {
      continue;
    }
    const parsed = visit(
      segment.startTime,
      segment.endTime,
      parseLatLng(candidate.placeLocation),
      candidate.placeID ?? candidate.placeId,
      null,
      null,
      candidate.semanticType,
    );
    if (parsed !== null) {
      visits.push(parsed);
    }
  }
  return visits;
}

function fromTakeout(objects: unknown[]): TimelineVisit[] {
  const visits: TimelineVisit[] = [];
  for (const object of objects) {
    if (!isObject(object) || !isObject(object.placeVisit)) {
      continue;
    }
    const raw = object.placeVisit;
    const location = isObject(raw.location) ? raw.location : null;
    const duration = isObject(raw.duration) ? raw.duration : null;
    if (location === null || duration === null) {
      continue;
    }
    const parsed = visit(
      duration.startTimestamp ?? duration.startTimestampMs,
      duration.endTimestamp ?? duration.endTimestampMs,
      e7(location.latitudeE7, location.longitudeE7),
      location.placeId,
      location.name,
      location.address,
      location.semanticType,
    );
    if (parsed !== null) {
      visits.push(parsed);
    }
  }
  return visits;
}

/** Throws `TimelineFormatError` when the JSON is none of the known shapes. */
export function parseTimeline(json: unknown): ParsedTimeline {
  let format: TimelineFormat;
  let visits: TimelineVisit[];
  if (isObject(json) && Array.isArray(json.semanticSegments)) {
    format = 'device';
    visits = fromDevice(json.semanticSegments);
  } else if (isObject(json) && Array.isArray(json.timelineObjects)) {
    format = 'takeout';
    visits = fromTakeout(json.timelineObjects);
  } else if (Array.isArray(json) && json.some((item) => isObject(item) && ('visit' in item || 'activity' in item))) {
    format = 'ios';
    visits = fromIos(json);
  } else {
    throw new TimelineFormatError();
  }
  visits.sort((a, b) => a.started_at.localeCompare(b.started_at));
  return { format, visits };
}

/** Parses the text of an exported file. */
export function parseTimelineText(text: string): ParsedTimeline {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new TimelineFormatError("This file isn't valid JSON. Pick the Timeline file you exported.");
  }
  return parseTimeline(json);
}

/**
 * "Home" or "Work" when Timeline has marked the place as yours, whichever
 * export spelling it uses; null for anything else.
 */
export function semanticLabel(type: string | null | undefined): 'Home' | 'Work' | null {
  const normalized = (type ?? '').trim().toUpperCase().replace(/^TYPE_/, '').replace(/^INFERRED_/, '');
  if (normalized === 'HOME') return 'Home';
  if (normalized === 'WORK') return 'Work';
  return null;
}

/**
 * A Google Maps link to the visit's place, so it can be checked by eye. Uses
 * the documented Maps URLs format; the place id makes Maps open the exact place.
 */
export function timelineMapsUrl(visit: Pick<TimelineVisit, 'lat' | 'lng' | 'place_id'>): string {
  const params = new URLSearchParams({ api: '1', query: `${visit.lat},${visit.lng}` });
  if (visit.place_id !== null) {
    params.set('query_place_id', visit.place_id);
  }
  return `https://www.google.com/maps/search/?${params.toString()}`;
}
