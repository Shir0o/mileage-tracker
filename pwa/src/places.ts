import { placeSpots, type Place, type Trip } from './api';

const EARTH_RADIUS_M = 6_371_000;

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

/** The saved place nearest the point among those with a spot whose radius covers it, or null. */
export function placeFor(
  lat: number | null | undefined,
  lng: number | null | undefined,
  places: readonly Place[],
): Place | null {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  let best: Place | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const place of places) {
    for (const spot of placeSpots(place)) {
      const distance = haversineMeters(lat, lng, spot.lat, spot.lng);
      if (distance <= spot.radius_m && distance < bestDistance) {
        best = place;
        bestDistance = distance;
      }
    }
  }
  return best;
}

export type TripStop = 'start' | 'end';

export interface StopLabel {
  /** The place name when one matches, else the street address; null when neither is known. */
  name: string | null;
  /** The street address shown muted under a place name; null when there is no place or no address. */
  address: string | null;
  /** The matching saved place, if any. */
  place: Place | null;
}

type StopFields = Pick<
  Trip,
  'start_lat' | 'start_lng' | 'end_lat' | 'end_lng' | 'start_address' | 'end_address'
>;

/**
 * How to label one end of a drive. [addressOverride] is the address as edited
 * on screen, which wins over the stored one.
 */
export function labelFor(
  trip: StopFields,
  stop: TripStop,
  places: readonly Place[],
  addressOverride?: string,
): StopLabel {
  const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
  const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
  const stored = stop === 'start' ? trip.start_address : trip.end_address;
  const address = (addressOverride ?? stored ?? '').trim();
  const place = placeFor(lat, lng, places);
  if (place === null) {
    return { name: address === '' ? null : address, address: null, place: null };
  }
  return {
    name: place.name,
    address: address === '' || address === place.name ? null : address,
    place,
  };
}

/** "CA 92703", "WA", "92703", "92703-1234": a state and/or ZIP part of an address. */
const STATE_OR_ZIP = /^(?:[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?|\d{5}(?:-\d{4})?)$/;
const COUNTRIES = new Set(['usa', 'us', 'u.s.', 'u.s.a.', 'united states', 'united states of america']);

export interface ShortAddress {
  /** The street line: everything up to the first comma. */
  name: string;
  /** The town, when the address names one; null otherwise. */
  detail: string | null;
}

/**
 * Splits a geocoded address into a short name and a town:
 * "815 N Bristol St, Santa Ana, CA 92703, USA" → "815 N Bristol St" and "Santa Ana".
 * The state, ZIP and country are dropped. Returns null for a blank address.
 */
export function shortAddress(address: string | null | undefined): ShortAddress | null {
  const parts = (address ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) {
    return null;
  }
  const [name, second] = parts;
  const detail =
    second === undefined || STATE_OR_ZIP.test(second) || COUNTRIES.has(second.toLowerCase()) ? null : second;
  return { name, detail };
}
