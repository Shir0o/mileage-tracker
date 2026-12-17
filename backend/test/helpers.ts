import { env, SELF } from 'cloudflare:test';
import { expect } from 'vitest';

import type { TripRow } from '../src/types';

export const BASE_URL = 'https://mileage.test';
export const TEST_INGEST_TOKEN = 'test-ingest-token';
export const TEST_TEAM_DOMAIN = 'mileage-test.cloudflareaccess.com';
export const TEST_ACCESS_AUDIENCE = 'test-access-audience';
/** Matches the `OWNER_EMAIL` binding in vitest.config.ts. */
export const TEST_OWNER_EMAIL = 'driver@example.com';

/** The full set of trip columns, in insertion order. */
export const TRIP_COLUMNS = [
  'id',
  'vehicle_name',
  'started_at',
  'ended_at',
  'start_lat',
  'start_lng',
  'end_lat',
  'end_lng',
  'start_address',
  'end_address',
  'distance_miles',
  'encoded_polyline',
  'category',
  'purpose_note',
  'review_status',
  'distance_source',
  'trigger_source',
  'captured_at',
  'reviewed_at',
  'gap_dismissed_reason',
  'gap_dismissed_prev_trip_id',
  'owner_id',
] as const;

export function baseTrip(overrides: Partial<TripRow> = {}): TripRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    vehicle_name: 'Rivian R1S',
    started_at: '2026-03-01T15:00:00.000Z',
    ended_at: '2026-03-01T15:30:00.000Z',
    start_lat: 47.6062,
    start_lng: -122.3321,
    end_lat: 47.6205,
    end_lng: -122.3493,
    start_address: '1 Main St, Seattle, WA',
    end_address: '2 Pine St, Seattle, WA',
    distance_miles: 12.4,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-03-01T15:31:00.000Z',
    reviewed_at: null,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    owner_id: 'owner',
    ...overrides,
  };
}

export function buildIngestPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    vehicle_name: 'Rivian R1S',
    started_at: '2026-03-01T15:00:00.000Z',
    ended_at: '2026-03-01T15:30:00.000Z',
    start_lat: 47.6062,
    start_lng: -122.3321,
    end_lat: 47.6205,
    end_lng: -122.3493,
    start_address: '1 Main St, Seattle, WA',
    end_address: '2 Pine St, Seattle, WA',
    distance_miles: 12.4,
    encoded_polyline: null,
    category: 'unassigned',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-03-01T15:31:00.000Z',
    ...overrides,
  };
}

export async function seedTrip(overrides: Partial<TripRow> = {}): Promise<TripRow> {
  const trip = baseTrip(overrides);
  const values = TRIP_COLUMNS.map((column) => trip[column]);
  await env.DB.prepare(
    `INSERT INTO trips (${TRIP_COLUMNS.join(', ')}) VALUES (${TRIP_COLUMNS.map(() => '?').join(', ')})`,
  )
    .bind(...values)
    .run();
  return trip;
}

export async function getTripRow(id: string): Promise<TripRow | null> {
  const row = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first<TripRow>();
  return row ?? null;
}

export async function putIngestTrip(
  id: string,
  payload: unknown,
  options: { token?: string | null; rawBody?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = options.token === undefined ? TEST_INGEST_TOKEN : options.token;
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  const init: RequestInit = {
    method: 'PUT',
    headers,
    body: options.rawBody ?? JSON.stringify(payload),
  };
  return SELF.fetch(`${BASE_URL}/api/ingest/trips/${id}`, init);
}

export async function readError(response: Response): Promise<{
  code: string;
  message: string;
  details?: unknown;
}> {
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  return body.error;
}

export async function expectApiError(
  response: Response,
  status: number,
  code: string,
): Promise<{ code: string; message: string; details?: unknown }> {
  expect(response.status).toBe(status);
  const error = await readError(response);
  expect(error.code).toBe(code);
  return error;
}

/** Signs Cloudflare Access JWTs with an in-memory RSA key for tests. */
export interface TestAccessKey {
  privateKey: CryptoKey;
  jwk: JsonWebKey & { kid: string; alg: 'RS256'; use: 'sig' };
}

export async function createAccessKey(kid = 'test-key-1'): Promise<TestAccessKey> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const exported = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  return {
    privateKey: keyPair.privateKey,
    jwk: { ...exported, kid, alg: 'RS256', use: 'sig' },
  };
}

export async function signAccessJwt(
  key: TestAccessKey,
  payloadOverrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: key.jwk.kid, typ: 'JWT', ...headerOverrides };
  const payload = {
    aud: [TEST_ACCESS_AUDIENCE],
    iss: `https://${TEST_TEAM_DOMAIN}`,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 3600,
    sub: 'test-user',
    email: TEST_OWNER_EMAIL,
    ...payloadOverrides,
  };

  const encodedHeader = base64UrlEncode(new TextEncoder().encode(JSON.stringify(header)));
  const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key.privateKey,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );

  return `${encodedHeader}.${encodedPayload}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
