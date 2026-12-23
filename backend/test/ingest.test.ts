import { env, SELF } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  BASE_URL,
  buildIngestPayload,
  expectApiError,
  getTripRow,
  putIngestTrip,
  TEST_INGEST_TOKEN,
} from './helpers';

const TRIP_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(async () => {
  await env.DB.exec('DELETE FROM trips');
});

describe('PUT /api/ingest/trips/:id authentication', () => {
  it('rejects a request without a bearer token', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}`, { method: 'PUT' });
    await expectApiError(response, 401, 'unauthorized');
    expect(response.headers.get('WWW-Authenticate')).toBe('Bearer');
    expect(await getTripRow(TRIP_ID)).toBeNull();
  });

  it('rejects an incorrect bearer token', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer not-the-token' },
    });
    await expectApiError(response, 401, 'unauthorized');
    expect(await getTripRow(TRIP_ID)).toBeNull();
  });

  it('rejects malformed Authorization headers', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}`, {
      method: 'PUT',
      headers: { Authorization: 'Basic abc123' },
    });
    await expectApiError(response, 401, 'unauthorized');
  });

  it('accepts the configured ingest token', async () => {
    const response = await putIngestTrip(TRIP_ID, buildIngestPayload(), { token: TEST_INGEST_TOKEN });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: TRIP_ID, inserted: true });
  });
});

describe('PUT /api/ingest/trips/:id validation', () => {
  it('rejects invalid JSON bodies', async () => {
    const response = await putIngestTrip(TRIP_ID, null, { rawBody: '{not json' });
    await expectApiError(response, 400, 'invalid_json');
  });

  it('reports missing and invalid fields with issue paths', async () => {
    const payload = buildIngestPayload();
    delete payload.vehicle_name;
    payload.start_lat = 120;

    const response = await putIngestTrip(TRIP_ID, payload);
    const error = await expectApiError(response, 400, 'validation_error');

    const issues = (error.details as { issues: Array<{ path: string }> }).issues;
    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['vehicle_name', 'start_lat']),
    );
  });

  it('rejects unknown categories', async () => {
    const response = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({ category: 'tax-deductible' }),
    );
    await expectApiError(response, 400, 'validation_error');
  });

  it('rejects unknown distance and trigger sources', async () => {
    await expectApiError(
      await putIngestTrip(TRIP_ID, buildIngestPayload({ distance_source: 'odometer' })),
      400,
      'validation_error',
    );
    await expectApiError(
      await putIngestTrip(TRIP_ID, buildIngestPayload({ trigger_source: 'gps_drift' })),
      400,
      'validation_error',
    );
  });

  it('rejects trips that end before they start', async () => {
    const response = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({ ended_at: '2026-03-01T14:59:00.000Z' }),
    );
    const error = await expectApiError(response, 400, 'validation_error');

    const issues = (error.details as { issues: Array<{ path: string; message: string }> }).issues;
    expect(issues.some((issue) => issue.path === 'ended_at')).toBe(true);
  });

  it('rejects non-ISO timestamps', async () => {
    const response = await putIngestTrip(TRIP_ID, buildIngestPayload({ started_at: 'March 1' }));
    await expectApiError(response, 400, 'validation_error');
  });

  it('rejects oversized trip ids', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${'a'.repeat(129)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TEST_INGEST_TOKEN}` },
    });
    await expectApiError(response, 400, 'invalid_id');
  });
});

describe('PUT /api/ingest/trips/:id persistence', () => {
  it('stores a new trip as unreviewed with canonical UTC timestamps', async () => {
    const response = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({
        started_at: '2026-03-01T10:00:00-05:00',
        ended_at: '2026-03-01T10:30:00-05:00',
        captured_at: '2026-03-01T10:31:00-05:00',
      }),
    );
    expect(response.status).toBe(200);

    const row = await getTripRow(TRIP_ID);
    expect(row).not.toBeNull();
    expect(row).toMatchObject({
      id: TRIP_ID,
      vehicle_name: 'Rivian R1S',
      started_at: '2026-03-01T15:00:00.000Z',
      ended_at: '2026-03-01T15:30:00.000Z',
      captured_at: '2026-03-01T15:31:00.000Z',
      start_lat: 47.6062,
      start_lng: -122.3321,
      distance_miles: 12.4,
      category: 'unassigned',
      review_status: 'unreviewed',
      distance_source: 'gps_measured',
      trigger_source: 'cdm_bt',
      reviewed_at: null,
      purpose_note: null,
      gap_dismissed_reason: null,
      gap_dismissed_prev_trip_id: null,
    });
  });

  it('accepts optional addresses, a polyline, and an explicit category', async () => {
    await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({
        start_address: null,
        end_address: '500 Pine St, Seattle, WA',
        encoded_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
        category: 'business',
      }),
    );

    const row = await getTripRow(TRIP_ID);
    expect(row).toMatchObject({
      start_address: null,
      end_address: '500 Pine St, Seattle, WA',
      encoded_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
      category: 'business',
    });
  });

  it('stores a saved place address for a stop inside the place', async () => {
    await env.DB.exec('DELETE FROM places');
    const now = '2026-03-01T00:00:00.000Z';
    await env.DB.prepare(
      `INSERT INTO places (id, owner_id, name, lat, lng, radius_m, address, created_at, updated_at)
       VALUES ('home', 'owner', 'Home', 47.6063, -122.3322, 150, '1420 Alder Ave', ?, ?),
              ('far', 'owner', 'Far', 47.7, -122.4, 150, 'Somewhere else', ?, ?),
              ('unaddressed', 'owner', 'Pine', 47.6205, -122.3493, 150, NULL, ?, ?),
              ('other', 'someone-else', 'Theirs', 47.6062, -122.3321, 150, 'Not yours', ?, ?)`,
    )
      .bind(now, now, now, now, now, now, now, now)
      .run();

    await putIngestTrip(TRIP_ID, buildIngestPayload());

    expect(await getTripRow(TRIP_ID)).toMatchObject({
      start_address: '1420 Alder Ave',
      end_address: '2 Pine St, Seattle, WA',
    });
    await env.DB.exec('DELETE FROM places');
  });

  it('stores the place address for a stop inside one of its extra spots', async () => {
    await env.DB.exec('DELETE FROM place_pins');
    await env.DB.exec('DELETE FROM places');
    const now = '2026-03-01T00:00:00.000Z';
    await env.DB.prepare(
      `INSERT INTO places (id, owner_id, name, lat, lng, radius_m, address, created_at, updated_at)
       VALUES ('campus', 'owner', 'Campus', 47.7, -122.4, 150, '9 Campus Way, Seattle, WA', ?, ?)`,
    )
      .bind(now, now)
      .run();
    await env.DB.prepare(
      `INSERT INTO place_pins (id, owner_id, place_id, lat, lng, radius_m, created_at)
       VALUES ('lot', 'owner', 'campus', 47.6205, -122.3493, 150, ?)`,
    )
      .bind(now)
      .run();

    await putIngestTrip(TRIP_ID, buildIngestPayload());

    expect((await getTripRow(TRIP_ID))?.end_address).toBe('9 Campus Way, Seattle, WA');
    await env.DB.exec('DELETE FROM place_pins');
    await env.DB.exec('DELETE FROM places');
  });

  it('keeps imported addresses and existing rows when places change', async () => {
    await env.DB.exec('DELETE FROM places');
    await putIngestTrip(TRIP_ID, buildIngestPayload());
    const now = '2026-03-01T00:00:00.000Z';
    await env.DB.prepare(
      `INSERT INTO places (id, owner_id, name, lat, lng, radius_m, address, created_at, updated_at)
       VALUES ('home', 'owner', 'Home', 47.6062, -122.3321, 150, '1420 Alder Ave', ?, ?)`,
    )
      .bind(now, now)
      .run();

    await putIngestTrip(TRIP_ID, buildIngestPayload());
    expect((await getTripRow(TRIP_ID))?.start_address).toBe('1 Main St, Seattle, WA');

    const importedId = '22222222-2222-4222-8222-222222222222';
    await putIngestTrip(
      importedId,
      buildIngestPayload({ distance_source: 'imported', trigger_source: 'imported', start_address: 'Typed' }),
    );
    expect((await getTripRow(importedId))?.start_address).toBe('Typed');
    await env.DB.exec('DELETE FROM places');
  });

  it('ignores review fields supplied by the phone', async () => {
    await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({
        review_status: 'reviewed',
        reviewed_at: '2026-03-02T00:00:00.000Z',
        purpose_note: 'Client visit',
        gap_dismissed_reason: 'drift',
      }),
    );

    const row = await getTripRow(TRIP_ID);
    expect(row).toMatchObject({
      review_status: 'unreviewed',
      reviewed_at: null,
      purpose_note: null,
      gap_dismissed_reason: null,
    });
  });

  it('accepts an imported trip without coordinates and keeps its purpose note', async () => {
    const response = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({
        start_lat: null,
        start_lng: null,
        end_lat: undefined,
        end_lng: undefined,
        purpose_note: 'Client visit',
        category: 'business',
        distance_source: 'imported',
        trigger_source: 'imported',
      }),
    );
    expect(await response.json()).toEqual({ id: TRIP_ID, inserted: true });

    const row = await getTripRow(TRIP_ID);
    expect(row).toMatchObject({
      start_lat: null,
      end_lng: null,
      purpose_note: 'Client visit',
      category: 'business',
      review_status: 'unreviewed',
      distance_source: 'imported',
    });
  });

  it('requires coordinates for gps_measured trips', async () => {
    const response = await putIngestTrip(TRIP_ID, buildIngestPayload({ start_lat: null }));
    const error = await expectApiError(response, 400, 'validation_error');
    expect(JSON.stringify(error.details)).toContain('start_lat');
  });

  it('is non-destructive across retries', async () => {
    const first = await putIngestTrip(TRIP_ID, buildIngestPayload());
    expect(await first.json()).toEqual({ id: TRIP_ID, inserted: true });

    const retry = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({
        distance_miles: 99.9,
        start_address: 'Somewhere else entirely',
        ended_at: '2026-03-01T16:00:00.000Z',
      }),
    );
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ id: TRIP_ID, inserted: false });

    const row = await getTripRow(TRIP_ID);
    expect(row?.distance_miles).toBe(12.4);
    expect(row?.start_address).toBe('1 Main St, Seattle, WA');
    expect(row?.ended_at).toBe('2026-03-01T15:30:00.000Z');
  });

  it('never overwrites a reviewed trip', async () => {
    await putIngestTrip(TRIP_ID, buildIngestPayload());
    await env.DB.prepare(
      `UPDATE trips
       SET review_status = 'reviewed', reviewed_at = ?, category = 'business', purpose_note = ?
       WHERE id = ?`,
    )
      .bind('2026-03-02T12:00:00.000Z', 'Client visit', TRIP_ID)
      .run();

    const retry = await putIngestTrip(
      TRIP_ID,
      buildIngestPayload({ distance_miles: 99.9, category: 'personal' }),
    );
    expect(await retry.json()).toEqual({ id: TRIP_ID, inserted: false });

    const row = await getTripRow(TRIP_ID);
    expect(row).toMatchObject({
      review_status: 'reviewed',
      reviewed_at: '2026-03-02T12:00:00.000Z',
      category: 'business',
      purpose_note: 'Client visit',
      distance_miles: 12.4,
    });
  });

  it('rejects non-PUT methods', async () => {
    const response = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${TEST_INGEST_TOKEN}` },
    });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('PUT');
  });
});

describe('PUT /api/ingest/trips/:id/route', () => {
  const ROUTE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
  const putRoute = (body: unknown, token: string = TEST_INGEST_TOKEN) =>
    SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}/route`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  it('requires the ingest token and PUT', async () => {
    await expectApiError(await putRoute({ encoded_polyline: ROUTE }, 'nope'), 401, 'unauthorized');
    const get = await SELF.fetch(`${BASE_URL}/api/ingest/trips/${TRIP_ID}/route`);
    expect(get.status).toBe(405);
  });

  it('fills a missing route and changes nothing else, even on a reviewed trip', async () => {
    await putIngestTrip(TRIP_ID, buildIngestPayload());
    await env.DB.prepare(
      `UPDATE trips SET review_status = 'reviewed', category = 'business', distance_miles = 4.2,
              purpose_note = 'kept', reviewed_at = '2026-03-02T00:00:00.000Z' WHERE id = ?`,
    )
      .bind(TRIP_ID)
      .run();
    const before = await getTripRow(TRIP_ID);

    const response = await putRoute({ encoded_polyline: ROUTE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: TRIP_ID, route: 'added' });
    expect(await getTripRow(TRIP_ID)).toEqual({ ...before, encoded_polyline: ROUTE });
  });

  it('never replaces a route that is already there', async () => {
    await putIngestTrip(TRIP_ID, buildIngestPayload({ encoded_polyline: ROUTE }));
    const response = await putRoute({ encoded_polyline: '_p~iF~ps|U' });
    expect(await response.json()).toEqual({ id: TRIP_ID, route: 'exists' });
    expect(await getTripRow(TRIP_ID)).toMatchObject({ encoded_polyline: ROUTE });
  });

  it('does not bring back a deleted trip', async () => {
    const response = await putRoute({ encoded_polyline: ROUTE });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: TRIP_ID, route: 'no_trip' });
    expect(await getTripRow(TRIP_ID)).toBeNull();
  });

  it('rejects anything that is not an encoded polyline or carries other fields', async () => {
    await putIngestTrip(TRIP_ID, buildIngestPayload());
    await expectApiError(await putRoute({ encoded_polyline: '' }), 400, 'validation_error');
    await expectApiError(await putRoute({ encoded_polyline: 'not a route' }), 400, 'validation_error');
    await expectApiError(
      await putRoute({ encoded_polyline: ROUTE, distance_miles: 1 }),
      400,
      'validation_error',
    );
    expect(await getTripRow(TRIP_ID)).toMatchObject({ encoded_polyline: null });
  });
});
