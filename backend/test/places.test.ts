import { SELF } from 'cloudflare:test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import {
  BASE_URL,
  createAccessKey,
  expectApiError,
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

async function create(body: Record<string, unknown>, email?: string): Promise<Record<string, unknown>> {
  const response = await post(body, email);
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
    expect(place).toMatchObject({ ...HOME, radius_m: 150, suggested_category: null });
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
