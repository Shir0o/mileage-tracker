import { env, SELF } from 'cloudflare:test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import { addressWords, sameAddress } from '../src/lib/address';
import { spotsOf } from '../src/lib/placeMatch';
import { addressKey, suggestSpots, type TripStops } from '../src/lib/spotSuggestions';
import {
  BASE_URL,
  createAccessKey,
  expectApiError,
  seedTrip,
  signAccessJwt,
  TEST_INGEST_TOKEN,
  TEST_TEAM_DOMAIN,
  type TestAccessKey,
} from './helpers';

const HOME = { lat: 47.6062, lng: -122.3321 };
const CLINIC = { lat: 47.6205, lng: -122.3493 };
/** About 40 m from the clinic: the same spot. */
const CLINIC_LOT = { lat: 47.62085, lng: -122.3493 };

function trip(id: string, day: number, end: { lat: number; lng: number } | null, extra: Partial<TripStops> = {}): TripStops {
  const date = `2026-03-${String(day).padStart(2, '0')}`;
  return {
    id,
    started_at: `${date}T15:00:00.000Z`,
    ended_at: `${date}T15:30:00.000Z`,
    start_lat: HOME.lat,
    start_lng: HOME.lng,
    end_lat: end?.lat ?? null,
    end_lng: end?.lng ?? null,
    start_address: '1 Main St, Seattle, WA',
    end_address: '2 Pine Street, Seattle, WA',
    review_status: 'reviewed',
    ...extra,
  };
}

describe('suggestSpots', () => {
  it('groups nearby stops, counts drives, and ranks the busiest first', () => {
    const trips = [
      trip('a', 1, CLINIC),
      trip('b', 2, CLINIC_LOT, { review_status: 'unreviewed' }),
      trip('c', 3, CLINIC, { end_address: '2 Pine St, Seattle, WA' }),
    ];
    const suggestions = suggestSpots(trips, [], []);
    // Home is the start of all three, so it comes first; the clinic has three too.
    expect(suggestions.map((spot) => spot.drive_count)).toEqual([3, 3]);
    const clinic = suggestions.find((spot) => Math.abs(spot.lat - CLINIC.lat) < 0.001)!;
    expect(clinic.unreviewed_count).toBe(1);
    expect(clinic.last_at).toBe('2026-03-03T15:30:00.000Z');
    expect(clinic.address).toBe('2 Pine Street, Seattle, WA');
    expect(clinic.other_addresses).toEqual(['2 Pine St, Seattle, WA']);
  });

  it('lets an address-only stop join the spot whose drives use that address', () => {
    const trips = [
      trip('a', 1, CLINIC),
      trip('b', 2, CLINIC),
      trip('imported', 3, null, { start_lat: null, start_lng: null, start_address: null }),
    ];
    const clinic = suggestSpots(trips, [], []).find((spot) => Math.abs(spot.lat - CLINIC.lat) < 0.001);
    expect(clinic?.drive_count).toBe(3);
  });

  it('leaves out spots a saved place covers, dismissed spots and quiet spots', () => {
    const trips = [trip('a', 1, CLINIC), trip('b', 2, CLINIC), trip('c', 3, CLINIC)];
    const home = { ...HOME, radius_m: 150, address: null };
    expect(suggestSpots(trips, [home], [CLINIC_LOT])).toEqual([]);
    expect(suggestSpots(trips.slice(0, 2), [], [])).toEqual([]);
  });

  it('treats any spot of a saved place as covered', () => {
    const trips = [trip('a', 1, CLINIC), trip('b', 2, CLINIC), trip('c', 3, CLINIC)];
    const place = { id: 'p', name: 'Far', lat: 47.7, lng: -122.4, radius_m: 150, address: null };
    const spots = spotsOf([place], [{ place_id: 'p', lat: CLINIC.lat, lng: CLINIC.lng, radius_m: 150 }]);
    expect(suggestSpots(trips, spots, [HOME]).length).toBe(0);
    expect(suggestSpots(trips, spotsOf([place], []), [HOME]).length).toBe(1);
  });

  it('names the saved place with the same address so the spot can join it', () => {
    const trips = [trip('a', 1, CLINIC), trip('b', 2, CLINIC), trip('c', 3, CLINIC)];
    const place = { id: 'p', name: 'Clinic', lat: 47.7, lng: -122.4, radius_m: 150, address: '2 Pine St Seattle, WA 98101' };
    const [clinic] = suggestSpots(trips, spotsOf([place], []), [HOME]);
    expect(clinic).toMatchObject({ place_id: 'p', place_name: 'Clinic' });
    const [plain] = suggestSpots(trips, [], [HOME]);
    expect(plain).toMatchObject({ place_id: null, place_name: null });
  });

  it('compares whole addresses loosely', () => {
    expect(addressWords('1 Elm Street, Springfield, CO 80301, USA')).toEqual(['1', 'elm', 'st', 'springfield', 'co', '80301']);
    expect(sameAddress('1 Elm St Springfield, CO 80301', '1 ELM STREET, Springfield, CO 80301, United States')).toBe(true);
    expect(sameAddress('1 Elm St, Springfield', '1 Elm St, Springfield, CO 80301')).toBe(true);
    expect(sameAddress('1 Elm St, Springfield', '10 Elm St, Springfield')).toBe(false);
    expect(sameAddress('Elm Park', 'Elm Park Springfield')).toBe(false);
    expect(sameAddress(null, '1 Elm St')).toBe(false);
  });

  it('compares addresses by street line and town', () => {
    expect(addressKey('12 North Elm Street, Springfield, CO 80301')).toBe(addressKey('12 N Elm St, Springfield'));
  });
});

const realFetch = globalThis.fetch;
let signingKey: TestAccessKey;

beforeAll(async () => {
  signingKey = await createAccessKey();
  resetAccessJwksCache();
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === `https://${TEST_TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return Response.json({ keys: [signingKey.jwk] });
    }
    return realFetch(input, init);
  };
});

afterAll(() => {
  globalThis.fetch = realFetch;
  resetAccessJwksCache();
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM trips; DELETE FROM places; DELETE FROM dismissed_spots;');
});

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return SELF.fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { 'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey), 'Content-Type': 'application/json' },
  });
}

async function seedClinicDrives(unreviewed = 1) {
  for (let day = 1; day <= 3; day += 1) {
    await seedTrip({
      id: `trip-${day}`,
      started_at: `2026-03-0${day}T15:00:00.000Z`,
      ended_at: `2026-03-0${day}T15:30:00.000Z`,
      review_status: day <= unreviewed ? 'unreviewed' : 'reviewed',
    });
  }
}

describe('GET /api/places/suggestions', () => {
  it('requires Cloudflare Access', async () => {
    await expectApiError(await SELF.fetch(`${BASE_URL}/api/places/suggestions`), 401, 'unauthorized');
  });

  it('suggests spots and drops one after it is dismissed', async () => {
    await seedClinicDrives();
    const first = (await (await api('/api/places/suggestions')).json()) as { suggestions: Array<{ lat: number; lng: number }> };
    expect(first.suggestions).toHaveLength(2);

    const dismissed = await api('/api/places/suggestions/dismiss', {
      method: 'POST',
      body: JSON.stringify({ lat: first.suggestions[0]!.lat, lng: first.suggestions[0]!.lng }),
    });
    expect(dismissed.status).toBe(204);
    const after = (await (await api('/api/places/suggestions')).json()) as { suggestions: unknown[] };
    expect(after.suggestions).toHaveLength(1);
  });

  it('rejects a bad spot', async () => {
    await expectApiError(
      await api('/api/places/suggestions/dismiss', { method: 'POST', body: JSON.stringify({ lat: 200, lng: 0 }) }),
      400,
      'validation_error',
    );
  });
});

describe('GET /api/ingest/review-summary', () => {
  it('needs the ingest token', async () => {
    await expectApiError(await SELF.fetch(`${BASE_URL}/api/ingest/review-summary`), 401, 'unauthorized');
  });

  it('counts drives waiting for review and those at unsaved spots', async () => {
    await seedClinicDrives(2);
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/review-summary`, {
      headers: { Authorization: `Bearer ${TEST_INGEST_TOKEN}` },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ unreviewed: 2, unreviewed_at_unsaved_spots: 2, unsaved_spots: 2 });
  });
});
