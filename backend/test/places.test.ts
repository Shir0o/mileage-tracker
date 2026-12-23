import { env, SELF } from 'cloudflare:test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import {
  BASE_URL,
  createAccessKey,
  expectApiError,
  getTripRow,
  seedTrip,
  signAccessJwt,
  TEST_TEAM_DOMAIN,
  type TestAccessKey,
} from './helpers';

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

async function api(path: string, init: RequestInit = {}, email?: string): Promise<Response> {
  const overrides = email === undefined ? {} : { email };
  return SELF.fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey, overrides),
      'Content-Type': 'application/json',
    },
  });
}

function post(body: unknown, email?: string): Promise<Response> {
  return api('/api/places', { method: 'POST', body: JSON.stringify(body) }, email);
}

let addressNumber = 1000;

/** Places can't share an address, so each Home-like place gets its own house number. */
async function create(body: Record<string, unknown>, email?: string): Promise<Record<string, unknown>> {
  const unique = body.address === HOME.address ? { ...body, address: `${addressNumber++} Alder Ave, Seattle, WA` } : body;
  const response = await post(unique, email);
  expect(response.status).toBe(201);
  return (await response.json()) as Record<string, unknown>;
}

const HOME = { name: 'Home', lat: 47.6062, lng: -122.3321, address: '1420 Alder Ave, Seattle, WA' };

describe('places auth', () => {
  it('requires Cloudflare Access', async () => {
    await expectApiError(await SELF.fetch(`${BASE_URL}/api/places`), 401, 'unauthorized');
    await expectApiError(await SELF.fetch(`${BASE_URL}/api/places/x`, { method: 'DELETE' }), 401, 'unauthorized');
  });

  it('rejects the wrong methods', async () => {
    await expectApiError(await api('/api/places', { method: 'PUT' }), 405, 'method_not_allowed');
    await expectApiError(await api('/api/places/x'), 405, 'method_not_allowed');
  });
});

describe('POST /api/places', () => {
  it('creates a place with defaults', async () => {
    const place = await create(HOME);
    expect(place).toMatchObject({
      ...HOME,
      address: expect.stringMatching(/^\d+ Alder Ave, Seattle, WA$/),
      radius_m: 150,
      suggested_category: null,
      extra_pins: [],
    });
    expect(place.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(typeof place.created_at).toBe('string');
    expect(place.updated_at).toBe(place.created_at);
  });

  it('keeps radius and suggested category', async () => {
    const place = await create({ name: 'Clinic', lat: 1, lng: 2, radius_m: 300, suggested_category: 'business' });
    expect(place).toMatchObject({ radius_m: 300, suggested_category: 'business', address: null });
  });

  it('validates input', async () => {
    for (const bad of [
      { ...HOME, name: '' },
      { ...HOME, name: 'x'.repeat(81) },
      { ...HOME, lat: 91 },
      { ...HOME, lng: -181 },
      { ...HOME, radius_m: 49 },
      { ...HOME, radius_m: 1001 },
      { ...HOME, radius_m: 100.5 },
      { ...HOME, suggested_category: 'unassigned' },
      { ...HOME, extra: true },
      { name: 'No coords' },
    ]) {
      const error = await expectApiError(await post(bad), 400, 'validation_error');
      expect(error.details).toMatchObject({ issues: expect.any(Array) });
    }
    await expectApiError(await api('/api/places', { method: 'POST', body: '{nope' }), 400, 'invalid_json');
  });
});

describe('GET /api/places', () => {
  it('lists the caller places ordered by name and hides other tenants', async () => {
    const other = 'places-other@example.com';
    await create({ ...HOME, name: 'Zed Depot' });
    await create({ ...HOME, name: 'alpha Office' });
    await create({ ...HOME, name: 'Private elsewhere' }, other);

    const mine = (await (await api('/api/places')).json()) as { places: { name: string }[] };
    const names = mine.places.map((place) => place.name);
    expect(names).not.toContain('Private elsewhere');
    expect(names.indexOf('alpha Office')).toBeLessThan(names.indexOf('Zed Depot'));

    const theirs = (await (await api('/api/places', {}, other)).json()) as { places: { name: string }[] };
    expect(theirs.places.map((place) => place.name)).toEqual(['Private elsewhere']);
  });
});

describe('PATCH /api/places/:id', () => {
  it('updates fields and clears the category hint', async () => {
    const place = await create({ ...HOME, suggested_category: 'personal' });
    const response = await api(`/api/places/${place.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Home base', radius_m: 200, suggested_category: null }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: place.id,
      name: 'Home base',
      radius_m: 200,
      suggested_category: null,
      lat: HOME.lat,
    });
  });

  it('moves a place when lat and lng come together', async () => {
    const place = await create(HOME);
    const response = await api(`/api/places/${place.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ lat: 47.61, lng: -122.34 }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: place.id, lat: 47.61, lng: -122.34, name: 'Home' });
  });

  it('validates and 404s', async () => {
    const place = await create(HOME);
    const patch = (id: string, body: unknown, email?: string) =>
      api(`/api/places/${id}`, { method: 'PATCH', body: JSON.stringify(body) }, email);
    await expectApiError(await patch(place.id as string, {}), 400, 'validation_error');
    await expectApiError(await patch(place.id as string, { name: '' }), 400, 'validation_error');
    await expectApiError(await patch(place.id as string, { lat: 3 }), 400, 'validation_error');
    await expectApiError(await patch('missing', { name: 'x' }), 404, 'place_not_found');
    await expectApiError(
      await patch(place.id as string, { name: 'Stolen' }, 'places-intruder@example.com'),
      404,
      'place_not_found',
    );
    const list = (await (await api('/api/places')).json()) as { places: { id: string; name: string }[] };
    expect(list.places.find((entry) => entry.id === place.id)?.name).toBe('Home');
  });
});

describe('DELETE /api/places/:id', () => {
  it('deletes with 204 and then 404s', async () => {
    const place = await create(HOME);
    const del = (email?: string) => api(`/api/places/${place.id}`, { method: 'DELETE' }, email);
    await expectApiError(await del('places-intruder@example.com'), 404, 'place_not_found');
    const response = await del();
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    await expectApiError(await del(), 404, 'place_not_found');
  });
});

describe('one address, one place', () => {
  it('refuses a second place with the same address, however it is written', async () => {
    const campus = await create({ name: 'Campus', lat: 40, lng: -105, address: '77 North Example Blvd Springfield, CO 80301' });
    const error = await expectApiError(
      await post({ name: 'Campus 2', lat: 40.003, lng: -105, address: '77 N Example Boulevard, Springfield, CO 80301, USA' }),
      409,
      'duplicate_address',
    );
    expect(error.details).toEqual({ place_id: campus.id, place_name: 'Campus' });
    await create({ name: 'Next door', lat: 40.004, lng: -105, address: '79 N Example Blvd, Springfield, CO 80301' });
  });

  it('refuses to change an address to another place address', async () => {
    const first = await create({ name: 'First', lat: 41, lng: -105, address: '5 Sample Ln, Springfield, CO' });
    const second = await create({ name: 'Second', lat: 41.01, lng: -105, address: '6 Sample Ln, Springfield, CO' });
    const patch = (id: unknown, address: string) =>
      api(`/api/places/${id as string}`, { method: 'PATCH', body: JSON.stringify({ address }) });
    await expectApiError(await patch(second.id, '5 Sample Lane Springfield, CO'), 409, 'duplicate_address');
    expect((await patch(first.id, '5 Sample Lane, Springfield, CO')).status).toBe(200);
  });
});

describe('extra spots', () => {
  it('adds, lists and removes a spot, and removing the place removes its spots but no trips', async () => {
    const place = await create({ name: 'Lots', lat: 42, lng: -105, radius_m: 200, address: '8 Lot Rd, Springfield, CO' });
    const pins = `/api/places/${place.id as string}/pins`;

    const added = await api(pins, { method: 'POST', body: JSON.stringify({ lat: 42.004, lng: -105 }) });
    expect(added.status).toBe(201);
    const withPin = (await added.json()) as { extra_pins: { id: string; lat: number; radius_m: number }[] };
    expect(withPin.extra_pins).toMatchObject([{ lat: 42.004, radius_m: 200 }]);

    const listed = (await (await api('/api/places')).json()) as { places: { id: string; extra_pins: unknown[] }[] };
    expect(listed.places.find((entry) => entry.id === place.id)?.extra_pins).toHaveLength(1);

    await expectApiError(await api(pins, { method: 'POST', body: JSON.stringify({ lat: 99, lng: 0 }) }), 400, 'validation_error');
    await expectApiError(await api(pins, { method: 'GET' }), 405, 'method_not_allowed');
    await expectApiError(
      await api(pins, { method: 'POST', body: JSON.stringify({ lat: 1, lng: 1 }) }, 'places-intruder@example.com'),
      404,
      'place_not_found',
    );
    const pinId = withPin.extra_pins[0]!.id;
    await expectApiError(
      await api(`${pins}/${pinId}`, { method: 'DELETE' }, 'places-intruder@example.com'),
      404,
      'pin_not_found',
    );
    expect((await api(`${pins}/${pinId}`, { method: 'DELETE' })).status).toBe(204);
    await expectApiError(await api(`${pins}/${pinId}`, { method: 'DELETE' }), 404, 'pin_not_found');

    await api(pins, { method: 'POST', body: JSON.stringify({ lat: 42.005, lng: -105 }) });
    const trip = await seedTrip({ end_lat: 42.005, end_lng: -105, end_address: 'As driven' });
    expect((await api(`/api/places/${place.id as string}`, { method: 'DELETE' })).status).toBe(204);
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM place_pins WHERE place_id = ?')
      .bind(place.id as string)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
    expect(await getTripRow(trip.id)).toMatchObject({ end_address: 'As driven', end_lat: 42.005 });
  });
});
