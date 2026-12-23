/**
 * Street addresses for Timeline places, from OpenStreetMap's Nominatim.
 *
 * Android's Timeline export names a place only by Google place id and
 * coordinates; turning those into an address needs a geocoder, and the free,
 * keyless one is Nominatim. Its usage policy allows at most one request a
 * second, so lookups run one at a time with a pause between them, and only
 * when the owner asks for them.
 */

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
/** Nominatim asks for no more than one request per second. */
export const LOOKUP_INTERVAL_MS = 1_100;
/** Most places looked up per tap, to stay a light user of the service. */
export const MAX_LOOKUPS_PER_RUN = 150;

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  city?: string;
  town?: string;
  village?: string;
  hamlet?: string;
  suburb?: string;
  postcode?: string;
  'ISO3166-2-lvl4'?: string;
  state?: string;
  amenity?: string;
  shop?: string;
  tourism?: string;
  leisure?: string;
  office?: string;
  building?: string;
}

interface NominatimResult {
  display_name?: string;
  name?: string;
  address?: NominatimAddress;
}

/**
 * "815 North Bristol Street, Santa Ana, CA 92703": street, town, state and
 * ZIP, in the shape the phone's addresses use. Falls back to Nominatim's own
 * display name when the parts are missing; null when there is nothing.
 */
export function formatNominatim(result: NominatimResult): string | null {
  const address = result.address ?? {};
  const road = address.road ?? address.pedestrian;
  const street = road === undefined ? null : [address.house_number, road].filter(Boolean).join(' ');
  const town = address.city ?? address.town ?? address.village ?? address.hamlet ?? address.suburb;
  const isoState = address['ISO3166-2-lvl4'];
  const state = isoState?.startsWith('US-') ? isoState.slice(3) : address.state;
  const stateZip = [state, address.postcode].filter(Boolean).join(' ');
  if (street !== null && town !== undefined) {
    return [street, town, stateZip].filter((part) => part !== '').join(', ');
  }
  const display = result.display_name?.trim();
  return display === undefined || display === '' ? null : display;
}

/**
 * The place's own name, when OpenStreetMap has one ("Harbor Market", "Springfield
 * Public Library"); null for a plain street address.
 */
export function nominatimName(result: NominatimResult): string | null {
  const address = result.address ?? {};
  const candidates = [
    result.name,
    address.amenity,
    address.shop,
    address.tourism,
    address.leisure,
    address.office,
  ];
  for (const candidate of candidates) {
    const name = candidate?.trim();
    // A result on a road names the road; a house number alone is no name either.
    if (name === undefined || name === '' || name === address.road || name === address.pedestrian || /^\d+[a-z]?$/i.test(name)) {
      continue;
    }
    return name;
  }
  return null;
}

export interface GeocodedPlace {
  address: string | null;
  name: string | null;
}

/** The address and, when OpenStreetMap knows one, the name at a point. */
export async function reverseGeocodePlace(
  lat: number,
  lng: number,
  fetcher: typeof fetch = fetch,
): Promise<GeocodedPlace> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: String(lat),
    lon: String(lng),
    zoom: '18',
    addressdetails: '1',
  });
  const response = await fetcher(`${ENDPOINT}?${params.toString()}`, {
    headers: { Accept: 'application/json', 'Accept-Language': 'en' },
    credentials: 'omit',
    referrerPolicy: 'strict-origin',
  });
  if (!response.ok) {
    throw new Error(`Address lookup failed (${response.status})`);
  }
  const result = (await response.json()) as NominatimResult;
  return { address: formatNominatim(result), name: nominatimName(result) };
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  return (await reverseGeocodePlace(lat, lng, fetcher)).address;
}

const sleep = (msDelay: number) => new Promise<void>((resolve) => setTimeout(resolve, msDelay));

/**
 * Looks up each point in turn, pausing between requests, and reports every
 * answer as it arrives. Stops early when `signal` aborts or after
 * `MAX_LOOKUPS_PER_RUN`. Failed lookups are skipped and counted.
 */
export async function lookUpAll<T extends { lat: number; lng: number }>(
  points: readonly T[],
  onResult: (point: T, address: string | null, name: string | null) => void,
  options: { signal?: AbortSignal; fetcher?: typeof fetch; intervalMs?: number } = {},
): Promise<{ done: number; failed: number }> {
  const interval = options.intervalMs ?? LOOKUP_INTERVAL_MS;
  let done = 0;
  let failed = 0;
  for (const point of points.slice(0, MAX_LOOKUPS_PER_RUN)) {
    if (options.signal?.aborted) {
      break;
    }
    if (done + failed > 0) {
      await sleep(interval);
      if (options.signal?.aborted) {
        break;
      }
    }
    try {
      const found = await reverseGeocodePlace(point.lat, point.lng, options.fetcher);
      onResult(point, found.address, found.name);
      done += 1;
    } catch {
      failed += 1;
    }
  }
  return { done, failed };
}
