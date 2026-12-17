import { env, SELF } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { requireAccessAuth, resetAccessJwksCache } from '../src/auth';
import type { Env } from '../src/types';
import {
  BASE_URL,
  baseTrip,
  createAccessKey,
  expectApiError,
  getTripRow,
  seedTrip,
  TRIP_COLUMNS,
  signAccessJwt,
  TEST_OWNER_EMAIL,
  TEST_TEAM_DOMAIN,
  type TestAccessKey,
} from './helpers';

const JWKS_ORIGIN = `https://${TEST_TEAM_DOMAIN}`;

let signingKey: TestAccessKey;
let jwksMockRegistered = false;

interface JwksReply {
  status: number;
  body: string;
  remaining: number;
}

const jwksReplies: JwksReply[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (
      request.method === 'GET' &&
      request.url === `${JWKS_ORIGIN}/cdn-cgi/access/certs`
    ) {
      const reply = jwksReplies.find((entry) => entry.remaining > 0);
      if (reply) {
        reply.remaining -= 1;
        return new Response(reply.body, {
          status: reply.status,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    throw new Error(`Unexpected outbound request: ${request.method} ${request.url}`);
  };
  signingKey = await createAccessKey();
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM trips');
  resetAccessJwksCache();
  jwksMockRegistered = false;
});

afterEach(() => {
  const pending = jwksReplies.reduce((total, entry) => total + entry.remaining, 0);
  jwksReplies.length = 0;
  if (pending > 0) {
    throw new Error(`${pending} mocked JWKS response(s) were not requested`);
  }
});

function replyJwks(status: number, body: string, times = 1): void {
  jwksReplies.push({ status, body, remaining: times });
}

function mockJwks(jwk: JsonWebKey, times = 1): void {
  replyJwks(200, JSON.stringify({ keys: [jwk] }), times);
}

async function accessHeaders(): Promise<Record<string, string>> {
  if (!jwksMockRegistered) {
    mockJwks(signingKey.jwk);
    jwksMockRegistered = true;
  }
  return { 'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey) };
}

async function getTrips(query = '', headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch(`${BASE_URL}/api/trips${query}`, { headers });
}

async function patchTrip(
  id: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return SELF.fetch(`${BASE_URL}/api/trips/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function getCsv(query: string, headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch(`${BASE_URL}/api/export.csv${query}`, { headers });
}

describe('Cloudflare Access JWT verification', () => {
  it('rejects requests without a Cf-Access-Jwt-Assertion header', async () => {
    await expectApiError(await getTrips(), 401, 'unauthorized');
  });

  it('accepts a valid RS256 JWT signed by the published JWKS key', async () => {
    const response = await getTrips('', await accessHeaders());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ trips: [], next_cursor: null });
  });

  it('caches the JWKS across requests', async () => {
    const headers = await accessHeaders();
    const first = await getTrips('', headers);
    const second = await getTrips('', headers);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
  });

  it('rejects an expired token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signAccessJwt(signingKey, { exp: now - 3_600 });
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects a token that is not valid yet', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signAccessJwt(signingKey, { nbf: now + 3_600 });
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects a token issued for another audience', async () => {
    const token = await signAccessJwt(signingKey, { aud: ['someone-elses-app'] });
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects a token issued by another team domain', async () => {
    const token = await signAccessJwt(signingKey, { iss: 'https://other-team.cloudflareaccess.com' });
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects a token with a tampered signature', async () => {
    mockJwks(signingKey.jwk);
    jwksMockRegistered = true;

    const attackerKey = await createAccessKey(signingKey.jwk.kid);
    const token = await signAccessJwt(attackerKey);
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects a token with an unknown key id', async () => {
    mockJwks(signingKey.jwk);
    jwksMockRegistered = true;

    const rogueKey = await createAccessKey('unknown-key-id');
    const token = await signAccessJwt(rogueKey);
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('rejects unsupported signing algorithms', async () => {
    const token = await signAccessJwt(signingKey, {}, { alg: 'HS256' });
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 401, 'unauthorized');
  });

  it('reports a 503 when Cloudflare Access signing keys cannot be fetched', async () => {
    replyJwks(500, 'upstream down');
    jwksMockRegistered = true;

    const token = await signAccessJwt(signingKey);
    await expectApiError(await getTrips('', { 'Cf-Access-Jwt-Assertion': token }), 503, 'unauthorized');
  });

  it('allows requests when the explicit local dev bypass is enabled', async () => {
    const bypassEnv = { ...env, ALLOW_DEV_AUTH_BYPASS: 'true' } as unknown as Env;
    const result = await requireAccessAuth(new Request(`${BASE_URL}/api/trips`), bypassEnv);
    expect(result).toBeNull();
  });
});

describe('owner identity (OWNER_EMAIL)', () => {
  async function checkOwner(
    payloadOverrides: Record<string, unknown>,
    envOverrides: Partial<Env> = {},
  ): Promise<Response | null> {
    if (!jwksMockRegistered) {
      mockJwks(signingKey.jwk);
      jwksMockRegistered = true;
    }
    const token = await signAccessJwt(signingKey, payloadOverrides);
    const ownerEnv = { ...env, ...envOverrides } as unknown as Env;
    return requireAccessAuth(
      new Request(`${BASE_URL}/api/trips`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      ownerEnv,
    );
  }

  it('allows the configured owner', async () => {
    const response = await getTrips('', await accessHeaders());
    expect(response.status).toBe(200);
  });

  it('matches the owner email regardless of case and surrounding spaces', async () => {
    const result = await checkOwner(
      { email: TEST_OWNER_EMAIL.toUpperCase() },
      { OWNER_EMAIL: `  ${TEST_OWNER_EMAIL}  ` },
    );
    expect(result).toBeNull();
  });

  it('keeps the owner-only check for MCP consent', async () => {
    mockJwks(signingKey.jwk);
    jwksMockRegistered = true;

    const token = await signAccessJwt(signingKey, { email: 'someone-else@example.com' });
    const result = await requireAccessAuth(
      new Request(`${BASE_URL}/api/trips`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      env as unknown as Env,
    );
    expect(result).not.toBeNull();
    await expectApiError(result as Response, 403, 'forbidden');
  });

  it('refuses a valid Access JWT that carries no email with 403', async () => {
    const result = await checkOwner({ email: undefined });
    expect(result).not.toBeNull();
    await expectApiError(result as Response, 403, 'forbidden');
  });

  it('fails closed with 403 when OWNER_EMAIL is not set', async () => {
    const result = await checkOwner({}, { OWNER_EMAIL: undefined });
    expect(result).not.toBeNull();
    await expectApiError(result as Response, 403, 'forbidden');
  });

  it('fails closed with 403 when OWNER_EMAIL is blank', async () => {
    const result = await checkOwner({}, { OWNER_EMAIL: '   ' });
    expect(result).not.toBeNull();
    await expectApiError(result as Response, 403, 'forbidden');
  });
});

describe('multi-user isolation', () => {
  async function otherHeaders(): Promise<Record<string, string>> {
    if (!jwksMockRegistered) {
      mockJwks(signingKey.jwk);
      jwksMockRegistered = true;
    }
    return {
      'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey, {
        email: 'other-driver@example.com',
      }),
    };
  }

  it('allows another signed-in identity to read its own empty list', async () => {
    await seedTrip({ id: 'owner-trip' });
    const response = await getTrips('', await otherHeaders());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ trips: [], next_cursor: null });
  });

  it('does not let another identity patch or delete the owner trip', async () => {
    await seedTrip({ id: 'owner-trip' });
    const headers = await otherHeaders();

    const patched = await patchTrip('owner-trip', { category: 'business' }, headers);
    await expectApiError(patched, 404, 'trip_not_found');

    const deleted = await SELF.fetch(`${BASE_URL}/api/trips/owner-trip`, {
      method: 'DELETE',
      headers,
    });
    await expectApiError(deleted, 404, 'trip_not_found');
    expect((await getTripRow('owner-trip'))?.owner_id).toBe('owner');
  });

  it('keeps trips created by another identity out of the owner list', async () => {
    const headers = await otherHeaders();
    const created = await SELF.fetch(`${BASE_URL}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        vehicle_name: 'Other car',
        started_at: '2026-04-01T10:00:00.000Z',
        ended_at: '2026-04-01T10:20:00.000Z',
        distance_miles: 5,
      }),
    });
    expect(created.status).toBe(201);

    const ownerList = (await (await getTrips('', await accessHeaders())).json()) as {
      trips: Array<{ owner_id: string }>;
    };
    expect(ownerList.trips).toEqual([]);

    const otherList = (await (await getTrips('', headers)).json()) as {
      trips: Array<{ owner_id: string }>;
    };
    expect(otherList.trips).toHaveLength(1);
    expect(otherList.trips[0]?.owner_id).not.toBe('owner');
  });
});

describe('GET /api/trips', () => {
  it('returns trips newest-first', async () => {
    await seedTrip({ id: 'trip-a', started_at: '2026-03-01T10:00:00.000Z' });
    await seedTrip({ id: 'trip-b', started_at: '2026-03-02T10:00:00.000Z' });
    await seedTrip({ id: 'trip-c', started_at: '2026-03-01T18:00:00.000Z' });

    const response = await getTrips('', await accessHeaders());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { trips: Array<{ id: string }>; next_cursor: string | null };
    expect(body.trips.map((trip) => trip.id)).toEqual(['trip-b', 'trip-c', 'trip-a']);
    expect(body.next_cursor).toBeNull();
  });

  it('paginates with a stable cursor until the list is exhausted', async () => {
    for (let index = 1; index <= 5; index += 1) {
      await seedTrip({
        id: `trip-${index}`,
        started_at: `2026-03-0${index}T10:00:00.000Z`,
      });
    }

    const headers = await accessHeaders();
    const first = (await (await getTrips('?limit=2', headers)).json()) as {
      trips: Array<{ id: string }>;
      next_cursor: string | null;
    };
    expect(first.trips.map((trip) => trip.id)).toEqual(['trip-5', 'trip-4']);
    expect(first.next_cursor).not.toBeNull();

    const second = (await (
      await getTrips(`?limit=2&cursor=${encodeURIComponent(first.next_cursor ?? '')}`, headers)
    ).json()) as { trips: Array<{ id: string }>; next_cursor: string | null };
    expect(second.trips.map((trip) => trip.id)).toEqual(['trip-3', 'trip-2']);
    expect(second.next_cursor).not.toBeNull();

    const third = (await (
      await getTrips(`?limit=2&cursor=${encodeURIComponent(second.next_cursor ?? '')}`, headers)
    ).json()) as { trips: Array<{ id: string }>; next_cursor: string | null };
    expect(third.trips.map((trip) => trip.id)).toEqual(['trip-1']);
    expect(third.next_cursor).toBeNull();
  });

  it('breaks ties on identical started_at values by id descending', async () => {
    const startedAt = '2026-04-01T12:00:00.000Z';
    await seedTrip({ id: 'trip-a', started_at: startedAt });
    await seedTrip({ id: 'trip-b', started_at: startedAt });
    await seedTrip({ id: 'trip-c', started_at: startedAt });

    const headers = await accessHeaders();
    const first = (await (await getTrips('?limit=1', headers)).json()) as {
      trips: Array<{ id: string }>;
      next_cursor: string | null;
    };
    const second = (await (
      await getTrips(`?limit=1&cursor=${encodeURIComponent(first.next_cursor ?? '')}`, headers)
    ).json()) as { trips: Array<{ id: string }>; next_cursor: string | null };

    expect(first.trips.map((trip) => trip.id)).toEqual(['trip-c']);
    expect(second.trips.map((trip) => trip.id)).toEqual(['trip-b']);
  });

  it('filters by review_status', async () => {
    await seedTrip({ id: 'trip-unreviewed', started_at: '2026-03-01T10:00:00.000Z' });
    await seedTrip({
      id: 'trip-reviewed',
      started_at: '2026-03-02T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'business',
      reviewed_at: '2026-03-02T12:00:00.000Z',
    });

    const response = await getTrips('?review_status=unreviewed', await accessHeaders());
    const body = (await response.json()) as { trips: Array<{ id: string }> };
    expect(body.trips.map((trip) => trip.id)).toEqual(['trip-unreviewed']);
  });

  it('filters by vehicle_name and category', async () => {
    await seedTrip({ id: 'trip-1', vehicle_name: 'Rivian', category: 'business' });
    await seedTrip({ id: 'trip-2', vehicle_name: 'Rivian', category: 'personal' });
    await seedTrip({ id: 'trip-3', vehicle_name: 'Truck', category: 'business' });

    const headers = await accessHeaders();
    const byVehicle = (await (await getTrips('?vehicle_name=Rivian', headers)).json()) as {
      trips: Array<{ id: string }>;
    };
    expect(byVehicle.trips.map((trip) => trip.id).sort()).toEqual(['trip-1', 'trip-2']);

    const byCategory = (await (await getTrips('?category=business', headers)).json()) as {
      trips: Array<{ id: string }>;
    };
    expect(byCategory.trips.map((trip) => trip.id).sort()).toEqual(['trip-1', 'trip-3']);
  });

  it('applies inclusive date-only ranges', async () => {
    await seedTrip({ id: 'trip-before', started_at: '2026-02-28T23:59:59.000Z' });
    await seedTrip({ id: 'trip-start', started_at: '2026-03-01T00:00:00.000Z' });
    await seedTrip({ id: 'trip-late', started_at: '2026-03-31T23:30:00.000Z' });
    await seedTrip({ id: 'trip-after', started_at: '2026-04-01T00:00:00.000Z' });

    const response = await getTrips('?from=2026-03-01&to=2026-03-31', await accessHeaders());
    const body = (await response.json()) as { trips: Array<{ id: string }> };
    expect(body.trips.map((trip) => trip.id).sort()).toEqual(['trip-late', 'trip-start']);
  });

  it('combines filters', async () => {
    await seedTrip({
      id: 'trip-match',
      vehicle_name: 'Rivian',
      category: 'business',
      started_at: '2026-03-05T10:00:00.000Z',
    });
    await seedTrip({
      id: 'trip-wrong-vehicle',
      vehicle_name: 'Truck',
      category: 'business',
      started_at: '2026-03-05T11:00:00.000Z',
    });
    await seedTrip({
      id: 'trip-wrong-category',
      vehicle_name: 'Rivian',
      category: 'personal',
      started_at: '2026-03-05T12:00:00.000Z',
    });

    const response = await getTrips(
      '?vehicle_name=Rivian&category=business&review_status=unreviewed&from=2026-03-01&to=2026-03-31',
      await accessHeaders(),
    );
    const body = (await response.json()) as { trips: Array<{ id: string }> };
    expect(body.trips.map((trip) => trip.id)).toEqual(['trip-match']);
  });

  it('validates query parameters', async () => {
    const headers = await accessHeaders();
    await expectApiError(await getTrips('?limit=0', headers), 400, 'validation_error');
    await expectApiError(await getTrips('?limit=201', headers), 400, 'validation_error');
    await expectApiError(await getTrips('?limit=abc', headers), 400, 'validation_error');
    await expectApiError(await getTrips('?from=not-a-date', headers), 400, 'validation_error');
    await expectApiError(await getTrips('?review_status=pending', headers), 400, 'validation_error');
    await expectApiError(await getTrips('?cursor=%%%', headers), 400, 'invalid_cursor');
  });

  it('rejects unsupported methods', async () => {
    const headers = await accessHeaders();
    const response = await SELF.fetch(`${BASE_URL}/api/trips`, { method: 'PUT', headers });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, POST');
  });
});

describe('PATCH /api/trips/:id', () => {
  it('records a manual review update', async () => {
    await seedTrip({ id: 'trip-1' });

    const before = Date.now();
    const response = await patchTrip(
      'trip-1',
      {
        category: 'business',
        purpose_note: 'Client site visit',
        start_address: 'Office, Seattle, WA',
        end_address: 'Client HQ, Bellevue, WA',
        review_status: 'reviewed',
      },
      await accessHeaders(),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      trip: {
        category: string;
        purpose_note: string;
        start_address: string;
        end_address: string;
        review_status: string;
        reviewed_at: string | null;
      };
    };
    expect(body.trip).toMatchObject({
      category: 'business',
      purpose_note: 'Client site visit',
      start_address: 'Office, Seattle, WA',
      end_address: 'Client HQ, Bellevue, WA',
      review_status: 'reviewed',
    });
    expect(body.trip.reviewed_at).not.toBeNull();
    const reviewedAt = Date.parse(body.trip.reviewed_at ?? '');
    expect(reviewedAt).toBeGreaterThanOrEqual(before - 1_000);
    expect(reviewedAt).toBeLessThanOrEqual(Date.now() + 1_000);

    const row = await getTripRow('trip-1');
    expect(row?.review_status).toBe('reviewed');
    expect(row?.purpose_note).toBe('Client site visit');
  });

  it('clears reviewed_at when a trip is returned to the queue', async () => {
    await seedTrip({
      id: 'trip-1',
      review_status: 'reviewed',
      category: 'business',
      reviewed_at: '2026-03-02T12:00:00.000Z',
    });

    const response = await patchTrip(
      'trip-1',
      { review_status: 'unreviewed' },
      await accessHeaders(),
    );
    expect(response.status).toBe(200);
    expect(await getTripRow('trip-1')).toMatchObject({
      review_status: 'unreviewed',
      reviewed_at: null,
    });
  });

  it('supports partial updates without touching review state', async () => {
    await seedTrip({ id: 'trip-1', purpose_note: 'original note' });

    const response = await patchTrip('trip-1', { category: 'commuting' }, await accessHeaders());
    expect(response.status).toBe(200);

    const row = await getTripRow('trip-1');
    expect(row).toMatchObject({
      category: 'commuting',
      purpose_note: 'original note',
      review_status: 'unreviewed',
      reviewed_at: null,
    });
  });

  it('can clear nullable fields', async () => {
    await seedTrip({ id: 'trip-1', purpose_note: 'note', start_address: 'Somewhere' });

    const response = await patchTrip(
      'trip-1',
      { purpose_note: null, start_address: null },
      await accessHeaders(),
    );
    expect(response.status).toBe(200);
    expect(await getTripRow('trip-1')).toMatchObject({
      purpose_note: null,
      start_address: null,
    });
  });

  it('returns 404 for an unknown trip', async () => {
    await expectApiError(
      await patchTrip('missing-trip', { category: 'business' }, await accessHeaders()),
      404,
      'trip_not_found',
    );
  });

  it('rejects empty and invalid updates', async () => {
    await seedTrip({ id: 'trip-1' });
    const headers = await accessHeaders();

    await expectApiError(await patchTrip('trip-1', {}, headers), 400, 'empty_patch');
    await expectApiError(await patchTrip('trip-1', { category: 'vacation' }, headers), 400, 'validation_error');
    await expectApiError(await patchTrip('trip-1', { purpose_note: { text: 'x' } }, headers), 400, 'validation_error');
    await expectApiError(await patchTrip('trip-1', { unexpected: true }, headers), 400, 'validation_error');
  });

  it('requires Cloudflare Access authentication', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await SELF.fetch(`${BASE_URL}/api/trips/trip-1`, { method: 'PATCH' });
    await expectApiError(response, 401, 'unauthorized');
  });

  it('rejects unsupported methods on a single trip', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await SELF.fetch(`${BASE_URL}/api/trips/trip-1`, {
      method: 'GET',
      headers: await accessHeaders(),
    });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('PATCH, DELETE');
  });
});

describe('POST /api/trips', () => {
  const manualTrip = {
    vehicle_name: 'Rivian R1S',
    started_at: '2026-04-02T08:00:00-07:00',
    ended_at: '2026-04-02T08:40:00-07:00',
    distance_miles: 23.5,
    start_address: 'Home',
    end_address: 'Client office',
    category: 'business',
    purpose_note: 'Site visit',
  };

  async function postTrip(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return SELF.fetch(`${BASE_URL}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  it('requires Cloudflare Access', async () => {
    await expectApiError(await postTrip(manualTrip), 401, 'unauthorized');
  });

  it('adds a manual trip to the review queue', async () => {
    const response = await postTrip(manualTrip, await accessHeaders());
    expect(response.status).toBe(201);
    const { trip } = (await response.json()) as { trip: Record<string, unknown> };
    expect(trip).toMatchObject({
      vehicle_name: 'Rivian R1S',
      started_at: '2026-04-02T15:00:00.000Z',
      ended_at: '2026-04-02T15:40:00.000Z',
      distance_miles: 23.5,
      start_lat: null,
      end_lat: null,
      category: 'business',
      purpose_note: 'Site visit',
      review_status: 'unreviewed',
      distance_source: 'manual',
      trigger_source: 'manual',
    });
    expect(await getTripRow(trip.id as string)).not.toBeNull();
  });

  it('validates the trip', async () => {
    const headers = await accessHeaders();
    const ended = await postTrip({ ...manualTrip, ended_at: '2026-04-02T07:00:00-07:00' }, headers);
    await expectApiError(ended, 400, 'validation_error');
    const negative = await postTrip({ ...manualTrip, distance_miles: -1 }, await accessHeaders());
    await expectApiError(negative, 400, 'validation_error');
  });
});

describe('DELETE /api/trips/:id', () => {
  it('requires Cloudflare Access', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await SELF.fetch(`${BASE_URL}/api/trips/trip-1`, { method: 'DELETE' });
    await expectApiError(response, 401, 'unauthorized');
    expect(await getTripRow('trip-1')).not.toBeNull();
  });

  it('removes the trip', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await SELF.fetch(`${BASE_URL}/api/trips/trip-1`, {
      method: 'DELETE',
      headers: await accessHeaders(),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'trip-1', deleted: true });
    expect(await getTripRow('trip-1')).toBeNull();
  });

  it('returns 404 for an unknown trip', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/trips/missing`, {
      method: 'DELETE',
      headers: await accessHeaders(),
    });
    await expectApiError(response, 404, 'trip_not_found');
  });
});

describe('PATCH /api/trips/:id distance', () => {
  it('corrects the distance and marks it manual', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await patchTrip('trip-1', { distance_miles: 8.2 }, await accessHeaders());
    expect(response.status).toBe(200);
    expect(await getTripRow('trip-1')).toMatchObject({ distance_miles: 8.2, distance_source: 'manual' });
  });
});

describe('PATCH /api/trips/batch', () => {
  async function patchBatch(
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return SELF.fetch(`${BASE_URL}/api/trips/batch`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  /** Seeds in one D1 batch; 200 single inserts are slow enough to hit the test timeout. */
  async function seedMany(count: number): Promise<string[]> {
    const rows = Array.from({ length: count }, (_, index) =>
      baseTrip({
        id: `batch-trip-${String(index).padStart(3, '0')}`,
        started_at: `2026-03-01T15:${String(index % 60).padStart(2, '0')}:00.000Z`,
      }),
    );
    const insert = `INSERT INTO trips (${TRIP_COLUMNS.join(', ')}) VALUES (${TRIP_COLUMNS.map(() => '?').join(', ')})`;
    await env.DB.batch(rows.map((row) => env.DB.prepare(insert).bind(...TRIP_COLUMNS.map((column) => row[column]))));
    return rows.map((row) => row.id);
  }

  interface BatchBody {
    updated: { id: string; category: string; purpose_note: string | null; review_status: string; reviewed_at: string | null }[];
    previous: { id: string; category: string; purpose_note: string | null; review_status: string; reviewed_at: string | null }[];
  }

  it('requires Cloudflare Access authentication', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await patchBatch({ ids: ['trip-1'], fields: { category: 'business' } });
    await expectApiError(response, 401, 'unauthorized');
    expect(await getTripRow('trip-1')).toMatchObject({ category: 'unassigned' });
  });

  it('is not shadowed by the single-trip route and rejects other methods', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await SELF.fetch(`${BASE_URL}/api/trips/batch`, {
      method: 'POST',
      headers: await accessHeaders(),
    });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('PATCH');
  });

  it('applies category, note and review status to every id and reports the previous state', async () => {
    await seedTrip({ id: 'trip-1', started_at: '2026-03-01T10:00:00.000Z' });
    await seedTrip({
      id: 'trip-2',
      started_at: '2026-03-02T10:00:00.000Z',
      category: 'personal',
      purpose_note: 'old note',
      review_status: 'reviewed',
      reviewed_at: '2026-03-05T09:00:00.000Z',
    });
    await seedTrip({ id: 'untouched', started_at: '2026-03-03T10:00:00.000Z' });

    const before = Date.now();
    const response = await patchBatch(
      {
        ids: ['trip-1', 'trip-2'],
        fields: { category: 'business', purpose_note: '  Site visit  ', review_status: 'reviewed' },
      },
      await accessHeaders(),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as BatchBody;
    expect(body.updated.map((trip) => trip.id)).toEqual(['trip-2', 'trip-1']);
    for (const trip of body.updated) {
      expect(trip).toMatchObject({ category: 'business', purpose_note: 'Site visit', review_status: 'reviewed' });
    }
    // A newly reviewed trip is stamped; one that was already reviewed keeps its stamp.
    const first = body.updated.find((trip) => trip.id === 'trip-1');
    expect(Date.parse(first?.reviewed_at ?? '')).toBeGreaterThanOrEqual(before);
    expect(body.updated.find((trip) => trip.id === 'trip-2')?.reviewed_at).toBe('2026-03-05T09:00:00.000Z');

    expect(body.previous).toEqual(
      expect.arrayContaining([
        {
          id: 'trip-1',
          category: 'unassigned',
          purpose_note: null,
          review_status: 'unreviewed',
          reviewed_at: null,
        },
        {
          id: 'trip-2',
          category: 'personal',
          purpose_note: 'old note',
          review_status: 'reviewed',
          reviewed_at: '2026-03-05T09:00:00.000Z',
        },
      ]),
    );
    expect(body.previous).toHaveLength(2);
    expect(await getTripRow('untouched')).toMatchObject({ category: 'unassigned', review_status: 'unreviewed' });
  });

  it('marks trips unreviewed and clears reviewed_at, and can clear a note', async () => {
    await seedTrip({
      id: 'trip-1',
      purpose_note: 'to clear',
      review_status: 'reviewed',
      reviewed_at: '2026-03-05T09:00:00.000Z',
    });
    const response = await patchBatch(
      { ids: ['trip-1'], fields: { review_status: 'unreviewed', purpose_note: '' } },
      await accessHeaders(),
    );
    expect(response.status).toBe(200);
    expect(await getTripRow('trip-1')).toMatchObject({
      review_status: 'unreviewed',
      reviewed_at: null,
      purpose_note: null,
    });
  });

  it('restoring the previous payload puts every field back exactly', async () => {
    await seedTrip({ id: 'trip-1', started_at: '2026-03-01T10:00:00.000Z' });
    await seedTrip({
      id: 'trip-2',
      started_at: '2026-03-02T10:00:00.000Z',
      category: 'personal',
      purpose_note: 'old note',
      review_status: 'reviewed',
      reviewed_at: '2026-03-05T09:00:00.000Z',
    });
    const before1 = await getTripRow('trip-1');
    const before2 = await getTripRow('trip-2');
    const headers = await accessHeaders();

    const applied = await patchBatch(
      { ids: ['trip-1', 'trip-2'], fields: { category: 'business', purpose_note: 'x', review_status: 'unreviewed' } },
      headers,
    );
    const { previous } = (await applied.json()) as BatchBody;
    expect(await getTripRow('trip-2')).toMatchObject({ category: 'business', reviewed_at: null });

    const undone = await patchBatch({ restore: previous }, headers);
    expect(undone.status).toBe(200);
    const undoneBody = (await undone.json()) as BatchBody;
    expect(undoneBody.updated).toHaveLength(2);
    expect(await getTripRow('trip-1')).toEqual(before1);
    expect(await getTripRow('trip-2')).toEqual(before2);
  });

  it('accepts exactly 200 ids and rejects 201 without writing anything', async () => {
    const ids = await seedMany(200);
    const headers = await accessHeaders();

    const ok = await patchBatch({ ids, fields: { category: 'business' } }, headers);
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as BatchBody;
    expect(okBody.updated).toHaveLength(200);
    expect(okBody.previous).toHaveLength(200);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM trips WHERE category = 'business'").first<{ n: number }>();
    expect(count?.n).toBe(200);

    const tooMany = await patchBatch({ ids: [...ids, 'one-more'], fields: { category: 'personal' } }, headers);
    await expectApiError(tooMany, 400, 'validation_error');
    const stillBusiness = await env.DB.prepare("SELECT COUNT(*) AS n FROM trips WHERE category = 'business'").first<{ n: number }>();
    expect(stillBusiness?.n).toBe(200);
  });

  it('fails the whole batch with the missing ids when any trip does not exist', async () => {
    await seedTrip({ id: 'trip-1' });
    const response = await patchBatch(
      { ids: ['trip-1', 'ghost-1', 'ghost-2'], fields: { category: 'business' } },
      await accessHeaders(),
    );
    const error = await expectApiError(response, 404, 'trip_not_found');
    expect(error.details).toEqual({ missing_ids: ['ghost-1', 'ghost-2'] });
    expect(await getTripRow('trip-1')).toMatchObject({ category: 'unassigned' });
  });

  it('validates the body', async () => {
    await seedTrip({ id: 'trip-1' });
    const headers = await accessHeaders();
    const fields = { category: 'business' };

    await expectApiError(await patchBatch({ ids: [], fields }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ fields }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'] }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'], fields: {} }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'], fields: { category: 'vacation' } }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'], fields: { start_address: 'x' } }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'], fields: { distance_miles: 1 } }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: [''], fields }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['x'.repeat(129)], fields }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1', 'trip-1'], fields }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: ['trip-1'], fields, extra: 1 }, headers), 400, 'validation_error');
    await expectApiError(await patchBatch({ ids: 'trip-1', fields }, headers), 400, 'validation_error');
    await expectApiError(
      await patchBatch(
        { restore: [{ id: 'trip-1', category: 'business', purpose_note: null, review_status: 'unreviewed', reviewed_at: '2026-03-05T09:00:00.000Z' }] },
        headers,
      ),
      400,
      'validation_error',
    );
    const notJson = await SELF.fetch(`${BASE_URL}/api/trips/batch`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{nope',
    });
    await expectApiError(notJson, 400, 'invalid_json');
    expect(await getTripRow('trip-1')).toMatchObject({ category: 'unassigned' });
  });
});

describe('GET /api/export.csv', () => {
  it('requires a year or a from/to range', async () => {
    await expectApiError(await getCsv('', await accessHeaders()), 400, 'validation_error');
    await expectApiError(await getCsv('?year=26', await accessHeaders()), 400, 'validation_error');
    await expectApiError(await getCsv('?from=2026-01-01', await accessHeaders()), 400, 'validation_error');
  });

  it('exports only reviewed trips in the requested tax year', async () => {
    await seedTrip({
      id: 'trip-2025',
      started_at: '2025-06-15T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'business',
      reviewed_at: '2025-06-16T09:00:00.000Z',
    });
    await seedTrip({
      id: 'trip-2026',
      started_at: '2026-06-15T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'commuting',
      reviewed_at: '2026-06-16T09:00:00.000Z',
    });
    await seedTrip({
      id: 'trip-unreviewed',
      started_at: '2025-07-15T10:00:00.000Z',
      category: 'business',
    });

    const response = await getCsv('?year=2025', await accessHeaders());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="mileage-2025.csv"');
    expect(response.headers.get('X-Trip-Count')).toBe('1');

    const rows = parseCsv(await response.text());
    expect(rows[0]).toEqual([
      'trip_id',
      'started_at',
      'ended_at',
      'vehicle_name',
      'start_address',
      'end_address',
      'distance_miles',
      'category',
      'purpose_note',
      'distance_source',
      'reviewed_at',
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[1]?.[0]).toBe('trip-2025');
    expect(rows[1]?.[7]).toBe('business');
  });

  it('applies an inclusive from/to range and sorts oldest-first', async () => {
    await seedTrip({
      id: 'trip-late',
      started_at: '2026-03-31T23:30:00.000Z',
      review_status: 'reviewed',
    });
    await seedTrip({
      id: 'trip-early',
      started_at: '2026-03-01T00:00:00.000Z',
      review_status: 'reviewed',
    });
    await seedTrip({
      id: 'trip-outside',
      started_at: '2026-04-01T00:00:00.000Z',
      review_status: 'reviewed',
    });

    const response = await getCsv('?from=2026-03-01&to=2026-03-31', await accessHeaders());
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="mileage-2026-03-01_2026-03-31.csv"',
    );

    const rows = parseCsv(await response.text());
    expect(rows.slice(1).map((row) => row[0])).toEqual(['trip-early', 'trip-late']);
  });

  it('escapes commas, quotes, and newlines per RFC 4180', async () => {
    await seedTrip({
      id: 'trip-1',
      started_at: '2026-05-01T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'business',
      vehicle_name: 'Rivian, "Adventure" Edition',
      start_address: '100 Main St, Seattle, WA',
      end_address: '200 Pine St\nBellevue, WA',
      purpose_note: 'Client visit, "downtown"\nreturn trip',
      reviewed_at: '2026-05-01T12:00:00.000Z',
    });

    const response = await getCsv('?year=2026', await accessHeaders());
    const csv = await response.text();
    expect(csv).toContain('"Rivian, ""Adventure"" Edition"');
    expect(csv).toContain('"200 Pine St\nBellevue, WA"');
    expect(csv).toContain('"Client visit, ""downtown""\nreturn trip"');

    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveLength(11);
    expect(rows[1]?.[3]).toBe('Rivian, "Adventure" Edition');
    expect(rows[1]?.[6]).toBe('12.4');
    expect(rows[1]?.[8]).toBe('Client visit, "downtown"\nreturn trip');
  });

  it('rejects inverted ranges', async () => {
    await expectApiError(
      await getCsv('?from=2026-04-01&to=2026-03-01', await accessHeaders()),
      400,
      'validation_error',
    );
  });

  it('requires Cloudflare Access authentication', async () => {
    await expectApiError(await getCsv('?year=2026'), 401, 'unauthorized');
  });
});

describe('GET /api/export/summary', () => {
  it('tallies each year by review status and category on the export boundaries', async () => {
    await seedTrip({
      id: 'b-1',
      started_at: '2026-02-01T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'business',
      distance_miles: 10.1,
      reviewed_at: '2026-02-02T10:00:00.000Z',
    });
    await seedTrip({
      id: 'b-2',
      started_at: '2026-12-31T23:59:00.000Z',
      review_status: 'reviewed',
      category: 'business',
      distance_miles: 0.2,
      reviewed_at: '2027-01-01T10:00:00.000Z',
    });
    await seedTrip({
      id: 'p-1',
      started_at: '2026-03-01T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'personal',
      distance_miles: 4,
      reviewed_at: '2026-03-02T10:00:00.000Z',
    });
    await seedTrip({
      id: 'u-1',
      started_at: '2026-04-01T10:00:00.000Z',
      category: 'commuting',
      distance_miles: 7.5,
    });
    await seedTrip({
      id: 'old',
      started_at: '2024-04-01T10:00:00.000Z',
      review_status: 'reviewed',
      category: 'commuting',
      distance_miles: 3,
      reviewed_at: '2024-04-02T10:00:00.000Z',
    });

    const response = await SELF.fetch(`${BASE_URL}/api/export/summary`, {
      headers: await accessHeaders(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      years: {
        year: number;
        reviewed: {
          trips: number;
          miles: number;
          by_category: Record<string, { trips: number; miles: number }>;
        };
        unreviewed: { trips: number; miles: number };
      }[];
    };

    expect(body.years.map((entry) => entry.year)).toEqual([2026, 2024]);
    const [current] = body.years;
    expect(current?.reviewed.trips).toBe(3);
    expect(current?.reviewed.miles).toBe(14.3);
    expect(current?.reviewed.by_category.business).toEqual({ trips: 2, miles: 10.3 });
    expect(current?.reviewed.by_category.personal).toEqual({ trips: 1, miles: 4 });
    expect(current?.reviewed.by_category.commuting).toEqual({ trips: 0, miles: 0 });
    expect(current?.unreviewed).toEqual({ trips: 1, miles: 7.5 });

    const csv = await getCsv('?year=2026', await accessHeaders());
    expect(csv.headers.get('X-Trip-Count')).toBe(String(current?.reviewed.trips));
  });

  it('returns no years for an empty ledger', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/export/summary`, {
      headers: await accessHeaders(),
    });
    expect(await response.json()).toEqual({ years: [] });
  });

  it('requires Cloudflare Access authentication', async () => {
    await expectApiError(await SELF.fetch(`${BASE_URL}/api/export/summary`), 401, 'unauthorized');
  });
});

/** Minimal RFC 4180 parser used to assert against quoted fields. */
function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (inQuotes) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"') {
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\r' && input[index + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      index += 1;
    } else {
      field += character;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}
