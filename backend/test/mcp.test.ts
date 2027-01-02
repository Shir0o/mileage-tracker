import { env, SELF } from 'cloudflare:test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import { ACTIVITY_TIME_SQL } from '../src/tempo/activityTime';
import { wallTimeToUtcIso } from '../src/tempo/zonedTime';
import { OWNER_TENANT_ID } from '../src/types';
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
  await env.DB.exec('DELETE FROM tempo_records');
  await env.DB.exec('DELETE FROM tempo_sync');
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
      'summarize_activity_time',
      'create_trip',
      'update_trip',
      'delete_trip',
    ]);
    expect(
      list.tools
        .filter((tool) =>
          ['list_trips', 'list_places', 'summarize_mileage', 'summarize_activity_time'].includes(tool.name),
        )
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

const TEMPO_ZONE = 'America/Los_Angeles';

async function seedTempoRecord(record: {
  activity: string;
  started_at: string;
  ended_at: string;
  comment?: string | null;
  categories?: string | null;
  owner_id?: string;
}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO tempo_records (owner_id, activity, started_at, ended_at, comment, categories)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      record.owner_id ?? OWNER_TENANT_ID,
      record.activity,
      record.started_at,
      record.ended_at,
      record.comment ?? null,
      record.categories ?? null,
    )
    .run();
}

async function seedTempoStatus(
  recordCount: number,
  options: { syncedAt?: string; lastError?: string | null } = {},
): Promise<void> {
  const syncedAt = options.syncedAt ?? '2027-01-12T08:00:00.000Z';
  await env.DB.prepare(
    `INSERT INTO tempo_sync (owner_id, synced_at, record_count, latest_ended_at, last_error, last_attempt_at)
     VALUES (?, ?, ?, NULL, ?, ?)
     ON CONFLICT (owner_id) DO UPDATE SET
       synced_at = excluded.synced_at,
       record_count = excluded.record_count,
       last_error = excluded.last_error,
       last_attempt_at = excluded.last_attempt_at`,
  )
    .bind(OWNER_TENANT_ID, syncedAt, recordCount, options.lastError ?? null, syncedAt)
    .run();
}

/** Converts a local wall-clock time in the Tempo zone to a UTC ISO instant. */
function localTime(wallTime: string): string {
  const iso = wallTimeToUtcIso(wallTime, TEMPO_ZONE);
  expect(iso).not.toBeNull();
  return iso as string;
}

interface ActivityTimeResult {
  isError?: boolean;
  content: { text: string }[];
  structuredContent?: {
    time_zone: string;
    synced_at: string | null;
    last_error: string | null;
    periods: {
      period: string;
      activities: {
        activity: string;
        minutes: number;
        records: number;
        first_start?: string;
        last_end?: string;
      }[];
    }[];
  };
}

async function callActivityTime(token: string, args: Record<string, unknown>): Promise<ActivityTimeResult> {
  return (
    await rpc(token, 'tools/call', { name: 'summarize_activity_time', arguments: args })
  ).result as ActivityTimeResult;
}

describe('summarize_activity_time', () => {
  it('counts a record crossing local midnight on each day', async () => {
    await seedTempoRecord({
      activity: 'Sleep',
      started_at: localTime('2027-01-10 23:30:00'),
      ended_at: localTime('2027-01-11 00:30:00'),
    });
    await seedTempoStatus(1);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-10', to: '2027-01-11' });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.time_zone).toBe(TEMPO_ZONE);
    expect(result.structuredContent?.synced_at).toBe('2027-01-12T08:00:00.000Z');
    expect(result.structuredContent?.last_error).toBeNull();
    expect(result.structuredContent?.periods).toEqual([
      {
        period: '2027-01-10',
        activities: [
          { activity: 'Sleep', minutes: 30, records: 1, first_start: '23:30', last_end: '00:00' },
        ],
      },
      {
        period: '2027-01-11',
        activities: [
          { activity: 'Sleep', minutes: 30, records: 1, first_start: '00:00', last_end: '00:30' },
        ],
      },
    ]);
  });

  it('uses local days in the Tempo time zone, not UTC days', async () => {
    // 17:00 on 31 March in Los Angeles is already 1 April in UTC.
    await seedTempoRecord({
      activity: 'Work',
      started_at: localTime('2027-03-31 17:00:00'),
      ended_at: localTime('2027-03-31 18:00:00'),
    });
    await seedTempoStatus(1);
    const token = await connect();

    const march = await callActivityTime(token, { from: '2027-03-31', to: '2027-03-31' });
    expect(march.structuredContent?.periods).toEqual([
      {
        period: '2027-03-31',
        activities: [
          { activity: 'Work', minutes: 60, records: 1, first_start: '17:00', last_end: '18:00' },
        ],
      },
    ]);

    const april = await callActivityTime(token, { from: '2027-04-01', to: '2027-04-01' });
    expect(april.structuredContent?.periods).toEqual([]);
  });

  it('handles the 23-hour and 25-hour days when the clocks change', async () => {
    await seedTempoRecord({
      activity: 'Sleep',
      started_at: localTime('2027-03-14 00:00:00'),
      ended_at: localTime('2027-03-15 00:00:00'),
    });
    await seedTempoRecord({
      activity: 'Sleep',
      started_at: localTime('2027-11-07 00:00:00'),
      ended_at: localTime('2027-11-08 00:00:00'),
    });
    await seedTempoStatus(2);
    const token = await connect();

    const spring = await callActivityTime(token, { from: '2027-03-14', to: '2027-03-14' });
    expect(spring.structuredContent?.periods[0]?.activities[0]).toMatchObject({ minutes: 1380, records: 1 });

    const fall = await callActivityTime(token, { from: '2027-11-07', to: '2027-11-07' });
    expect(fall.structuredContent?.periods[0]?.activities[0]).toMatchObject({ minutes: 1500, records: 1 });
  });

  it('adds milliseconds before rounding once at the end', async () => {
    for (const start of ['09:00:00', '10:00:00', '11:00:00']) {
      const end = start.replace('00:00', '20:40');
      await seedTempoRecord({
        activity: 'Work',
        started_at: localTime(`2027-01-12 ${start}`),
        ended_at: localTime(`2027-01-12 ${end}`),
      });
    }
    await seedTempoStatus(3);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-12', to: '2027-01-12' });

    expect(result.structuredContent?.periods[0]?.activities).toEqual([
      { activity: 'Work', minutes: 62, records: 3, first_start: '09:00', last_end: '11:20' },
    ]);
  });

  it('groups weeks starting on Monday, with Sunday in the week before', async () => {
    await seedTempoRecord({
      activity: 'Work',
      started_at: localTime('2027-01-03 10:00:00'), // Sunday
      ended_at: localTime('2027-01-03 10:30:00'),
    });
    await seedTempoRecord({
      activity: 'Work',
      started_at: localTime('2027-01-04 10:00:00'), // Monday
      ended_at: localTime('2027-01-04 11:00:00'),
    });
    await seedTempoStatus(2);
    const token = await connect();

    const weeks = await callActivityTime(token, {
      from: '2026-12-28',
      to: '2027-01-10',
      group_by: 'week',
    });
    expect(weeks.structuredContent?.periods).toEqual([
      { period: '2026-12-28', activities: [{ activity: 'Work', minutes: 30, records: 1 }] },
      { period: '2027-01-04', activities: [{ activity: 'Work', minutes: 60, records: 1 }] },
    ]);

    const total = await callActivityTime(token, {
      from: '2026-12-28',
      to: '2027-01-10',
      group_by: 'total',
    });
    expect(total.structuredContent?.periods).toEqual([
      { period: 'total', activities: [{ activity: 'Work', minutes: 90, records: 2 }] },
    ]);
  });

  it('filters activities ignoring case and ignores unknown names', async () => {
    await seedTempoRecord({
      activity: 'Commute',
      started_at: localTime('2027-01-13 08:00:00'),
      ended_at: localTime('2027-01-13 08:30:00'),
    });
    await seedTempoRecord({
      activity: 'Reading',
      started_at: localTime('2027-01-13 21:00:00'),
      ended_at: localTime('2027-01-13 21:45:00'),
    });
    await seedTempoStatus(2);
    const token = await connect();

    const filtered = await callActivityTime(token, {
      from: '2027-01-13',
      to: '2027-01-13',
      activities: ['cOmMuTe'],
    });
    expect(filtered.structuredContent?.periods).toEqual([
      {
        period: '2027-01-13',
        activities: [
          { activity: 'Commute', minutes: 30, records: 1, first_start: '08:00', last_end: '08:30' },
        ],
      },
    ]);

    const unknown = await callActivityTime(token, {
      from: '2027-01-13',
      to: '2027-01-13',
      activities: ['Nothing Here'],
    });
    expect(unknown.isError).toBeUndefined();
    expect(unknown.structuredContent?.periods).toEqual([]);
  });

  it('reports first_start and last_end in local time per day', async () => {
    for (const [activity, start, end] of [
      ['A', '07:15:00', '08:00:00'],
      ['B', '18:30:00', '22:45:00'],
      ['A', '12:00:00', '12:30:00'],
    ] as const) {
      await seedTempoRecord({
        activity,
        started_at: localTime(`2027-01-15 ${start}`),
        ended_at: localTime(`2027-01-15 ${end}`),
      });
    }
    await seedTempoStatus(3);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-15', to: '2027-01-15' });
    const activities = result.structuredContent?.periods[0]?.activities ?? [];
    expect(activities.find((entry) => entry.activity === 'A')).toEqual({
      activity: 'A',
      minutes: 75,
      records: 2,
      first_start: '07:15',
      last_end: '12:30',
    });
    expect(activities.find((entry) => entry.activity === 'B')).toEqual({
      activity: 'B',
      minutes: 255,
      records: 1,
      first_start: '18:30',
      last_end: '22:45',
    });
  });

  it('never returns comments or categories', async () => {
    await seedTempoRecord({
      activity: 'Health',
      started_at: localTime('2027-01-16 09:00:00'),
      ended_at: localTime('2027-01-16 09:30:00'),
      comment: 'Dentist appointment for Sam',
      categories: 'Medical,Private',
    });
    await seedTempoStatus(1);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-16', to: '2027-01-16' });
    const raw = JSON.stringify(result);

    expect(result.isError).toBeUndefined();
    expect(raw).not.toContain('Dentist');
    expect(raw).not.toContain('Medical');
    expect(raw).not.toContain('Private');
    expect(raw).not.toContain('comment');
    expect(raw).not.toContain('categories');
  });

  it('never counts records from another owner_id', async () => {
    await seedTempoRecord({
      activity: 'Commute',
      started_at: localTime('2027-01-17 08:00:00'),
      ended_at: localTime('2027-01-17 08:30:00'),
    });
    await seedTempoRecord({
      activity: 'Commute',
      started_at: localTime('2027-01-17 09:00:00'),
      ended_at: localTime('2027-01-17 11:00:00'),
      owner_id: 'user:someone-else',
    });
    await seedTempoStatus(1);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-17', to: '2027-01-17' });

    expect(result.structuredContent?.periods).toEqual([
      {
        period: '2027-01-17',
        activities: [
          { activity: 'Commute', minutes: 30, records: 1, first_start: '08:00', last_end: '08:30' },
        ],
      },
    ]);
  });

  it('rejects bad ranges, malformed dates and spans over 400 days', async () => {
    await seedTempoStatus(1);
    const token = await connect();

    const reversed = await callActivityTime(token, { from: '2027-01-10', to: '2027-01-09' });
    expect(reversed.isError).toBe(true);

    const impossible = await callActivityTime(token, { from: '2027-02-30', to: '2027-03-01' });
    expect(impossible.isError).toBe(true);

    const malformed = await callActivityTime(token, { from: 'not-a-date', to: '2027-03-01' });
    expect(malformed.isError).toBe(true);

    const tooLong = await callActivityTime(token, { from: '2027-01-01', to: '2028-02-05' });
    expect(tooLong.isError).toBe(true);

    const atLimit = await callActivityTime(token, { from: '2027-01-01', to: '2028-02-04' });
    expect(atLimit.isError).toBeUndefined();
  });

  it('returns a tool error when the Tempo sync has no records yet', async () => {
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-01', to: '2027-01-02' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Tempo sync has no records yet');
  });

  it('clips records at the range edges', async () => {
    await seedTempoRecord({
      activity: 'Sleep',
      started_at: localTime('2027-01-09 23:00:00'),
      ended_at: localTime('2027-01-12 01:00:00'),
    });
    await seedTempoStatus(1);
    const token = await connect();

    const result = await callActivityTime(token, { from: '2027-01-10', to: '2027-01-11' });

    expect(result.structuredContent?.periods).toEqual([
      expect.objectContaining({
        period: '2027-01-10',
        activities: [expect.objectContaining({ activity: 'Sleep', minutes: 1440, records: 1 })],
      }),
      expect.objectContaining({
        period: '2027-01-11',
        activities: [expect.objectContaining({ activity: 'Sleep', minutes: 1440, records: 1 })],
      }),
    ]);
  });

  it('uses the tempo records owner/started index with no table scan', async () => {
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${ACTIVITY_TIME_SQL}`)
      .bind(OWNER_TENANT_ID, '2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z')
      .all<{ detail: string }>();
    const details = (plan.results ?? []).map((row) => row.detail);

    expect(details.join('\n')).toMatch(
      /idx_tempo_records_owner_started_at|sqlite_autoindex_tempo_records_1|PRIMARY KEY/,
    );
    expect(details.some((detail) => detail.includes('SCAN tempo_records'))).toBe(false);
  });
});
