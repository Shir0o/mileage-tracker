/**
 * Matches drives to the suggested places the server finds in your own drives
 * (`GET /api/places/suggestions`).
 */

import type { Place, PlaceSuggestion, Trip } from './api';
import { haversineMeters, placeFor, type TripStop } from './places';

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
 * A comparable form of an address, as the server builds it: lower case, no
 * punctuation, common street words shortened, street line and town only.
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

/**
 * The suggested place one end of a drive is at, or null: none when a saved
 * place already covers it. A drive with a GPS point matches by distance; one
 * without matches a suggestion whose address reads the same.
 */
export function suggestionForStop(
  trip: Trip,
  stop: TripStop,
  suggestions: readonly PlaceSuggestion[],
  places: readonly Place[],
  addressOverride?: string,
): PlaceSuggestion | null {
  const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
  const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
  const hasPoint = typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng);
  if (hasPoint && placeFor(lat, lng, places) !== null) {
    return null;
  }
  if (hasPoint) {
    let best: PlaceSuggestion | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const suggestion of suggestions) {
      const distance = haversineMeters(lat, lng, suggestion.lat, suggestion.lng);
      if (distance <= suggestion.radius_m && distance < bestDistance) {
        best = suggestion;
        bestDistance = distance;
      }
    }
    return best;
  }
  const key = addressKey(addressOverride ?? (stop === 'start' ? trip.start_address : trip.end_address));
  if (key === '') {
    return null;
  }
  return (
    suggestions.find(
      (suggestion) =>
        addressKey(suggestion.address) === key || suggestion.other_addresses.some((text) => addressKey(text) === key),
    ) ?? null
  );
}

/** A Google Maps link to the spot, to check it by eye. */
export function spotMapsUrl(spot: Pick<PlaceSuggestion, 'lat' | 'lng'>): string {
  const params = new URLSearchParams({ api: '1', query: `${spot.lat},${spot.lng}` });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

/** "Dec 18" this year, "Dec 18, 2025" before. */
export function shortDay(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}
