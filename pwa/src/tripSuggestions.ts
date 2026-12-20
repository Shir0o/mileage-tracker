import type { Place, Trip, TripCategory } from './api';
import { labelFor } from './places';

/** How many past drives the Add trip suggestions show at once. */
export const MAX_TRIP_SUGGESTIONS = 5;

export interface TripPrefill {
  date: string;
  start_time: string;
  end_time: string;
  miles: string;
  start_address: string;
  end_address: string;
  category: TripCategory;
  purpose_note: string;
  vehicle_name: string;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokens(value: string): string[] {
  const normalized = normalize(value);
  return normalized === '' ? [] : normalized.split(' ');
}

/** Classic Levenshtein distance for short address/note words. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return previous[b.length];
}

function tokenScore(queryToken: string, targetToken: string): number {
  if (queryToken === targetToken) return 1;
  if (targetToken.startsWith(queryToken)) return 0.9;
  if (targetToken.includes(queryToken)) return 0.75;
  const longest = Math.max(queryToken.length, targetToken.length);
  if (longest === 0) return 0;
  const similarity = 1 - editDistance(queryToken, targetToken) / longest;
  return similarity >= 0.7 ? similarity * 0.8 : 0;
}

function fieldScore(queryTokens: string[], text: string): number {
  const targetTokens = tokens(text);
  if (queryTokens.length === 0 || targetTokens.length === 0) return 0;
  let total = 0;
  for (const queryToken of queryTokens) {
    let best = 0;
    for (const targetToken of targetTokens) {
      best = Math.max(best, tokenScore(queryToken, targetToken));
    }
    if (best === 0) return 0;
    total += best;
  }
  return total / queryTokens.length;
}

function localDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function stopNames(trip: Trip, places: readonly Place[]): [string, string] {
  return [
    labelFor(trip, 'start', places).name ?? '',
    labelFor(trip, 'end', places).name ?? '',
  ];
}

function searchableText(trip: Trip, places: readonly Place[]): string {
  const start = new Date(trip.started_at);
  const end = new Date(trip.ended_at);
  return [
    ...stopNames(trip, places),
    trip.start_address ?? '',
    trip.end_address ?? '',
    trip.purpose_note ?? '',
    trip.vehicle_name,
    trip.category,
    localDate(start),
    localTime(start),
    localDate(end),
    localTime(end),
  ].join(' ');
}

function scoreTrip(trip: Trip, query: string, places: readonly Place[]): number {
  const queryTokens = tokens(query);
  if (queryTokens.length === 0) return 0;
  const [startName, endName] = stopNames(trip, places);
  const fields = [
    startName,
    endName,
    trip.start_address ?? '',
    trip.end_address ?? '',
    trip.purpose_note ?? '',
    trip.vehicle_name,
    trip.category,
    searchableText(trip, places),
  ];
  return Math.max(...fields.map((field) => fieldScore(queryTokens, field)));
}

/**
 * Past drives matching [query] across stop place name (via [places]),
 * address, note, vehicle, category and local date/time. With no query,
 * recent drives are offered. Results are capped at [limit]
 * (MAX_TRIP_SUGGESTIONS by default).
 */
export function suggestTrips(
  trips: ReadonlyArray<Trip>,
  query: string,
  places: readonly Place[] = [],
  limit = MAX_TRIP_SUGGESTIONS,
): Trip[] {
  const max = Math.max(0, Math.min(limit, MAX_TRIP_SUGGESTIONS));
  if (max === 0) return [];
  const byNewest = (a: Trip, b: Trip) => Date.parse(b.started_at) - Date.parse(a.started_at);
  if (query.trim() === '') {
    return [...trips].sort(byNewest).slice(0, max);
  }
  return trips
    .map((trip) => ({ trip, score: scoreTrip(trip, query, places) }))
    .filter((entry) => entry.score >= 0.45)
    .sort((a, b) => b.score - a.score || byNewest(a.trip, b.trip))
    .slice(0, max)
    .map((entry) => entry.trip);
}

/** Values to fill the Add trip form from a past drive (same local date/time). */
export function prefillFromTrip(trip: Trip): TripPrefill {
  return {
    date: localDate(trip.started_at),
    start_time: localTime(trip.started_at),
    end_time: localTime(trip.ended_at),
    miles: String(trip.distance_miles),
    start_address: trip.start_address ?? '',
    end_address: trip.end_address ?? '',
    category: trip.category,
    purpose_note: trip.purpose_note ?? '',
    vehicle_name: trip.vehicle_name,
  };
}

/** Short readable label for a suggestion, using the trip's local date/time. */
export function suggestionLabel(trip: Trip): string {
  return `${localDate(trip.started_at)} · ${localTime(trip.started_at)}`;
}
