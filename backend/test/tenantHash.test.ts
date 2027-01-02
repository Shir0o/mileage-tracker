import { env, SELF } from 'cloudflare:test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { authenticateAccess, resetAccessJwksCache } from '../src/auth';
import type { Env } from '../src/types';
import {
  BASE_URL,
  createAccessKey,
  getTripRow,
  seedTrip,
  signAccessJwt,
  TEST_TEAM_DOMAIN,
  TEST_OWNER_EMAIL,
  type TestAccessKey,
} from './helpers';

const JWKS_ORIGIN = `https://${TEST_TEAM_DOMAIN}`;
const OTHER_EMAIL = 'other-driver@example.com';

// Worked examples: HMAC-SHA-256(key='test-tenant-hash-key', msg=OTHER_EMAIL)
// and the legacy unsalted SHA-256(OTHER_EMAIL), computed independently.
const EXPECTED_OTHER_TENANT_ID =
  'user:88637e3e3c8dd636eb29f97a609bd1b42896b0d95e54cfb62ce91a9aee722666';
const LEGACY_OTHER_TENANT_ID =
  'user:f95884acffb96342c771bb64b189aac1ab7ae8023368eb56704cf47e4c706a85';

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
    if (request.method === 'GET' && request.url === `${JWKS_ORIGIN}/cdn-cgi/access/certs`) {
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
  await env.DB.exec('DELETE FROM places');
  await env.DB.exec('DELETE FROM place_pins');
  await env.DB.exec('DELETE FROM dismissed_spots');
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

function ensureJwksMock(): void {
  if (!jwksMockRegistered) {
    jwksReplies.push({
      status: 200,
      body: JSON.stringify({ keys: [signingKey.jwk] }),
      remaining: 1,
    });
    jwksMockRegistered = true;
  }
}

async function tokenFor(email: string): Promise<string> {
  ensureJwksMock();
  return signAccessJwt(signingKey, { email });
}

async function headersFor(email: string): Promise<Record<string, string>> {
  return { 'Cf-Access-Jwt-Assertion': await tokenFor(email) };
}

describe('keyed tenant IDs', () => {
  it('derives a non-owner tenant id with keyed HMAC-SHA-256', async () => {
    const headers = await headersFor(OTHER_EMAIL);
    const response = await SELF.fetch(`${BASE_URL}/api/trips`, { headers });
    expect(response.status).toBe(200);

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
    const body = (await created.json()) as { trip: { owner_id: string } };
    expect(body.trip.owner_id).toBe(EXPECTED_OTHER_TENANT_ID);
    expect(body.trip.owner_id).not.toBe(LEGACY_OTHER_TENANT_ID);
  });

  it('normalizes the email before keyed derivation', async () => {
    const headers = await headersFor('  Other-Driver@Example.COM ');
    const response = await SELF.fetch(`${BASE_URL}/api/trips`, { headers });
    expect(response.status).toBe(200);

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
    const body = (await created.json()) as { trip: { owner_id: string } };
    expect(body.trip.owner_id).toBe(EXPECTED_OTHER_TENANT_ID);
  });

  it('keeps legacy SHA-256 tenant rows accessible and migrates them to the HMAC id', async () => {
    await seedTrip({ id: 'legacy-other-trip', owner_id: LEGACY_OTHER_TENANT_ID });
    const now = '2026-01-01T00:00:00.000Z';
    await env.DB.prepare(
      `INSERT INTO places (id, owner_id, name, lat, lng, radius_m, address, suggested_category, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind('legacy-place', LEGACY_OTHER_TENANT_ID, 'Legacy Place', 47.6, -122.3, 150, null, null, now, now)
      .run();

    const headers = await headersFor(OTHER_EMAIL);
    const first = await SELF.fetch(`${BASE_URL}/api/trips`, { headers });
    expect(first.status).toBe(200);
    const listed = (await first.json()) as { trips: Array<{ id: string; owner_id: string }> };
    expect(listed.trips.map((trip) => trip.id)).toEqual(['legacy-other-trip']);
    expect(listed.trips[0]?.owner_id).toBe(EXPECTED_OTHER_TENANT_ID);
    expect((await getTripRow('legacy-other-trip'))?.owner_id).toBe(EXPECTED_OTHER_TENANT_ID);

    const place = await env.DB.prepare('SELECT owner_id FROM places WHERE id = ?')
      .bind('legacy-place')
      .first<{ owner_id: string }>();
    expect(place?.owner_id).toBe(EXPECTED_OTHER_TENANT_ID);

    const second = await SELF.fetch(`${BASE_URL}/api/trips`, { headers });
    expect(second.status).toBe(200);
    const stillThere = (await second.json()) as { trips: Array<{ id: string }> };
    expect(stillThere.trips.map((trip) => trip.id)).toEqual(['legacy-other-trip']);
  });

  it('fails closed for non-owner requests when TENANT_HASH_KEY is unset', async () => {
    ensureJwksMock();
    const token = await signAccessJwt(signingKey, { email: OTHER_EMAIL });
    const result = await authenticateAccess(
      new Request(`${BASE_URL}/api/trips`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      { ...env, TENANT_HASH_KEY: undefined } as unknown as Env,
    );
    expect(result).toBeInstanceOf(Response);
    const response = result as Response;
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('server_misconfigured');
  });

  it('fails closed for non-owner requests when TENANT_HASH_KEY is blank', async () => {
    ensureJwksMock();
    const token = await signAccessJwt(signingKey, { email: OTHER_EMAIL });
    const result = await authenticateAccess(
      new Request(`${BASE_URL}/api/trips`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      { ...env, TENANT_HASH_KEY: '   ' } as unknown as Env,
    );
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(503);
  });

  it('keeps the owner tenant working without TENANT_HASH_KEY', async () => {
    ensureJwksMock();
    const token = await signAccessJwt(signingKey, { email: TEST_OWNER_EMAIL });
    const result = await authenticateAccess(
      new Request(`${BASE_URL}/api/trips`, { headers: { 'Cf-Access-Jwt-Assertion': token } }),
      { ...env, TENANT_HASH_KEY: undefined } as unknown as Env,
    );
    expect(result).not.toBeInstanceOf(Response);
    expect((result as { tenantId: string; isOwner: boolean })).toMatchObject({
      tenantId: 'owner',
      isOwner: true,
    });
  });
});
