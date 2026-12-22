import { env, SELF } from 'cloudflare:test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import {
  BASE_URL,
  base64UrlEncode,
  createAccessKey,
  getTripRow,
  seedTrip,
  signAccessJwt,
  TEST_TEAM_DOMAIN,
  type TestAccessKey,
} from './helpers';

const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
const realFetch = globalThis.fetch;
let signingKey: TestAccessKey;

beforeAll(async () => {
  signingKey = await createAccessKey();
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === `https://${TEST_TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return Response.json({ keys: [signingKey.jwk] });
    }
    throw new Error(`Unexpected outbound request: ${request.method} ${request.url}`);
  };
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM trips');
  resetAccessJwksCache();
});

async function accessHeader(): Promise<Record<string, string>> {
  return { 'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey) };
}

async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64UrlEncode(new Uint8Array(digest)) };
}

function cookiesFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

/** Runs the whole OAuth dance Claude performs and returns an access token. */
async function connect(): Promise<string> {
  const registration = await SELF.fetch(`${BASE_URL}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
    }),
  });
  expect(registration.status).toBe(201);
  const { client_id: clientId } = (await registration.json()) as { client_id: string };

  const { verifier, challenge } = await pkce();
  const authorizeUrl = new URL(`${BASE_URL}/authorize`);
  authorizeUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    state: 'state-123',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'mileage:read mileage:write',
    resource: `${BASE_URL}/mcp`,
  }).toString();

  const consentPage = await SELF.fetch(authorizeUrl, { headers: await accessHeader() });
  expect(consentPage.status).toBe(200);
  const html = await consentPage.text();
  expect(html).toContain('Allow Claude to read and change your mileage log?');
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  expect(handle).toBeDefined();

  const approval = await SELF.fetch(`${BASE_URL}/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...(await accessHeader()),
      Cookie: cookiesFrom(consentPage),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ handle: handle as string, decision: 'approve' }).toString(),
  });
  expect(approval.status).toBe(302);
  const location = new URL(approval.headers.get('Location') as string);
  expect(location.origin + location.pathname).toBe(REDIRECT_URI);
  expect(location.searchParams.get('state')).toBe('state-123');
  const code = location.searchParams.get('code') as string;

  const tokenResponse = await SELF.fetch(`${BASE_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${BASE_URL}/mcp`,
    }).toString(),
  });
  expect(tokenResponse.status).toBe(200);
  const { access_token: accessToken } = (await tokenResponse.json()) as { access_token: string };
  return accessToken;
}

async function rpc(token: string, method: string, params: Record<string, unknown> = {}, id = 1): Promise<Record<string, unknown>> {
  const response = await SELF.fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

describe('MCP discovery and auth', () => {
  it('rejects /mcp without a token and points at the resource metadata', async () => {
    const response = await SELF.fetch(`${BASE_URL}/mcp`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata');
  });

  it('publishes authorization server metadata', async () => {
    const response = await SELF.fetch(`${BASE_URL}/.well-known/oauth-authorization-server`);
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.authorization_endpoint).toBe(`${BASE_URL}/authorize`);
    expect(metadata.token_endpoint).toBe(`${BASE_URL}/token`);
    expect(metadata.registration_endpoint).toBe(`${BASE_URL}/register`);
  });

  it('keeps the consent page behind Cloudflare Access', async () => {
    const response = await SELF.fetch(`${BASE_URL}/authorize?response_type=code&client_id=x`);
    expect(response.status).toBe(401);
  });
});

describe('MCP tools', () => {
  it('connects through OAuth and answers mileage questions read-only', async () => {
    await seedTrip({
      id: 'b1',
      started_at: '2026-07-10T15:00:00.000Z',
      category: 'business',
      distance_miles: 20,
      review_status: 'reviewed',
      reviewed_at: '2026-07-11T00:00:00.000Z',
    });
    await seedTrip({ id: 'b2', started_at: '2026-08-02T15:00:00.000Z', category: 'business', distance_miles: 5.5 });
    await seedTrip({ id: 'p1', started_at: '2026-08-03T15:00:00.000Z', category: 'personal', distance_miles: 3 });
    await seedTrip({ id: 'old', started_at: '2025-12-31T15:00:00.000Z', category: 'business', distance_miles: 99 });

    const token = await connect();

    const init = await rpc(token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'mileage-tracker' },
      capabilities: { tools: {} },
    });

    const list = (await rpc(token, 'tools/list')).result as { tools: { name: string; annotations: Record<string, unknown> }[] };
    expect(list.tools.map((tool) => tool.name)).toEqual([
      'list_trips',
      'list_places',
      'create_place',
      'update_place',
      'summarize_mileage',
      'create_trip',
      'update_trip',
      'delete_trip',
    ]);
    expect(
      list.tools
        .filter((tool) => ['list_trips', 'list_places', 'summarize_mileage'].includes(tool.name))
        .every((tool) => tool.annotations.readOnlyHint === true),
    ).toBe(true);
    expect(list.tools.find((tool) => tool.name === 'delete_trip')?.annotations.destructiveHint).toBe(true);

    const q3 = (await rpc(token, 'tools/call', {
      name: 'summarize_mileage',
      arguments: { from: '2026-07-01', to: '2026-09-30' },
    })).result as { structuredContent: { groups: Record<string, unknown>[] } };
    expect(q3.structuredContent.groups).toEqual([
      expect.objectContaining({
        period: 'total',
        trips: 3,
        total_miles: 28.5,
        business_miles: 25.5,
        personal_miles: 3,
        unreviewed_trips: 2,
        unreviewed_miles: 8.5,
      }),
    ]);

    const reviewedByMonth = (await rpc(token, 'tools/call', {
      name: 'summarize_mileage',
      arguments: { year: 2026, group_by: 'month', reviewed_only: true },
    })).result as { structuredContent: { groups: Record<string, unknown>[] } };
    expect(reviewedByMonth.structuredContent.groups).toEqual([
      expect.objectContaining({ period: '2026-07', trips: 1, business_miles: 20 }),
      expect.objectContaining({ period: '2026-08', trips: 0, total_miles: 0, unreviewed_trips: 2 }),
    ]);

    const unreviewed = (await rpc(token, 'tools/call', {
      name: 'list_trips',
      arguments: { review_status: 'unreviewed', from: '2026-01-01' },
    })).result as { structuredContent: { trips: { id: string }[] } };
    expect(unreviewed.structuredContent.trips.map((trip) => trip.id)).toEqual(['p1', 'b2']);

    const bad = (await rpc(token, 'tools/call', { name: 'list_trips', arguments: { limit: 0 } })).result as {
      isError: boolean;
    };
    expect(bad.isError).toBe(true);

    const unknown = await rpc(token, 'tools/call', { name: 'rename_trip', arguments: {} });
    expect(unknown.error).toMatchObject({ code: -32602 });
  });

  it('creates, reviews and deletes trips through write tools', async () => {
    const token = await connect();

    const created = (await rpc(token, 'tools/call', {
      name: 'create_trip',
      arguments: {
        vehicle_name: 'Rivian R1S',
        started_at: '2026-10-02T15:00:00.000Z',
        ended_at: '2026-10-02T15:30:00.000Z',
        distance_miles: 14.5,
        category: 'business',
        purpose_note: 'Client visit',
      },
    })).result as { structuredContent: { trip: Record<string, unknown> } };
    const trip = created.structuredContent.trip;
    expect(trip).toMatchObject({
      vehicle_name: 'Rivian R1S',
      distance_miles: 14.5,
      category: 'business',
      purpose_note: 'Client visit',
      review_status: 'unreviewed',
      distance_source: 'manual',
      trigger_source: 'manual',
    });

    const updated = (await rpc(token, 'tools/call', {
      name: 'update_trip',
      arguments: { id: trip.id, review_status: 'reviewed', purpose_note: 'Confirmed' },
    })).result as { structuredContent: { trip: Record<string, unknown> } };
    expect(updated.structuredContent.trip).toMatchObject({
      review_status: 'reviewed',
      purpose_note: 'Confirmed',
    });
    expect(updated.structuredContent.trip.reviewed_at).not.toBeNull();

    const deleted = (await rpc(token, 'tools/call', {
      name: 'delete_trip',
      arguments: { id: trip.id },
    })).result as { structuredContent: { deleted: boolean } };
    expect(deleted.structuredContent.deleted).toBe(true);
    expect(await getTripRow(trip.id as string)).toBeNull();
  });

  it('creates and updates places, pinning one from a trip', async () => {
    await env.DB.exec('DELETE FROM places');
    await seedTrip({ id: 'home-run', end_lat: 33.77, end_lng: -117.87, end_address: '2024 N Broadway' });
    const token = await connect();
    const call = async (name: string, args: Record<string, unknown>) =>
      (await rpc(token, 'tools/call', { name, arguments: args })).result as {
        isError?: boolean;
        content: { text: string }[];
        structuredContent: Record<string, unknown>;
      };

    const home = await call('create_place', {
      name: 'Home',
      from_trip_id: 'home-run',
      from_stop: 'end',
      address: '2002 N Broadway',
    });
    expect(home.isError).toBeUndefined();
    expect(home.structuredContent).toMatchObject({
      name: 'Home',
      lat: 33.77,
      lng: -117.87,
      radius_m: 150,
      address: '2002 N Broadway',
    });

    const office = await call('create_place', {
      name: 'Office',
      lat: 33.8,
      lng: -117.9,
      radius_m: 200,
      suggested_category: 'business',
    });
    expect(office.structuredContent).toMatchObject({ name: 'Office', radius_m: 200, address: null });

    const moved = await call('update_place', {
      id: office.structuredContent.id,
      lat: 33.81,
      lng: -117.91,
      address: '1 Office Way',
      suggested_category: null,
    });
    expect(moved.structuredContent).toMatchObject({
      name: 'Office',
      lat: 33.81,
      lng: -117.91,
      address: '1 Office Way',
      suggested_category: null,
    });

    const both = await call('create_place', { name: 'X', lat: 1, lng: 2, from_trip_id: 'home-run', from_stop: 'end' });
    expect(both.isError).toBe(true);
    const half = await call('create_place', { name: 'X', lat: 1 });
    expect(half.isError).toBe(true);
    const noPin = await call('create_place', { name: 'X' });
    expect(noPin.isError).toBe(true);
    const missingTrip = await call('create_place', { name: 'X', from_trip_id: 'nope', from_stop: 'start' });
    expect(missingTrip.content[0]?.text).toContain('No trip with id nope');
    const emptyUpdate = await call('update_place', { id: office.structuredContent.id });
    expect(emptyUpdate.isError).toBe(true);
    const missingPlace = await call('update_place', { id: 'missing', name: 'Y' });
    expect(missingPlace.content[0]?.text).toContain('No place with id missing');

    const listed = await call('list_places', {});
    expect(listed.structuredContent.count).toBe(2);
  });

  it('acknowledges notifications with 202', async () => {
    const token = await connect();
    const response = await SELF.fetch(`${BASE_URL}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(response.status).toBe(202);
  });
});
