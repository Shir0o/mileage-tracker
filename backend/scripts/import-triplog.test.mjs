import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import {
  mapCategory,
  parseArgs,
  parseCsv,
  parseDateTime,
  resolveColumns,
  resolveRedirect,
  rowToTrip,
  upload,
  validateBaseUrl,
} from './import-triplog.mjs';

const SAMPLE = [
  'TripLog Export,,,,,,,,',
  'Date,Start Time,End Time,Vehicle,Category,Purpose,Start Location,End Location,Distance',
  '11/24/2026,8:15 AM,8:45 AM,Blue Subaru,Business,Client visit,"Home, Seattle","Acme ""HQ""",12.4 mi',
  '11/25/2026,11:50 PM,12:10 AM,,Personal,,Gym,Home,3.0',
  'bad date,,,,,,,,5',
].join('\r\n');

test('parses quoted CSV fields and skips a title row', () => {
  const rows = parseCsv(SAMPLE);
  const { headerIndex, columns } = resolveColumns(rows);
  assert.equal(headerIndex, 1);
  assert.equal(rows[2][7], 'Acme "HQ"');
  assert.equal(columns.start_address, 6);
  assert.equal(columns.distance, 8);
});

test('turns rows into imported ingest payloads with stable ids', () => {
  const rows = parseCsv(SAMPLE);
  const { columns } = resolveColumns(rows);
  const first = rowToTrip(rows[2], columns, { vehicle: 'Fallback' });
  assert.equal(first.payload.started_at, new Date(2026, 10, 24, 8, 15).toISOString());
  assert.equal(first.payload.ended_at, new Date(2026, 10, 24, 8, 45).toISOString());
  assert.equal(first.payload.distance_miles, 12.4);
  assert.equal(first.payload.category, 'business');
  assert.equal(first.payload.purpose_note, 'Client visit');
  assert.equal(first.payload.start_address, 'Home, Seattle');
  assert.equal(first.payload.start_lat, null);
  assert.equal(first.payload.trigger_source, 'imported');
  assert.match(first.id, /^triplog-[0-9a-f]{24}$/);
  assert.equal(rowToTrip(rows[2], columns, { vehicle: 'Fallback' }).id, first.id);

  const overnight = rowToTrip(rows[3], columns, { vehicle: 'Fallback' });
  assert.equal(overnight.payload.vehicle_name, 'Fallback');
  assert.equal(overnight.payload.ended_at, new Date(2026, 10, 26, 0, 10).toISOString());

  assert.ok('skip' in rowToTrip(rows[4], columns, {}));
});

test('falls back to odometer readings and converts kilometres', () => {
  const rows = parseCsv('Date,Start Odometer,End Odometer\n2026-03-01,1000,1010\n');
  const { columns } = resolveColumns(rows);
  assert.equal(rowToTrip(rows[1], columns, {}).payload.distance_miles, 10);
  assert.equal(rowToTrip(rows[1], columns, { km: true }).payload.distance_miles, 6.21);
});

test('reads common date and time shapes', () => {
  assert.equal(parseDateTime('2026-03-01', '14:05').getHours(), 14);
  assert.equal(parseDateTime('3/1/26 12:30 AM').getHours(), 0);
  assert.equal(parseDateTime('2026-03-01T10:00:00Z').toISOString(), '2026-03-01T10:00:00.000Z');
  assert.equal(parseDateTime('2/30/2026'), null);
});

test('maps TripLog categories', () => {
  assert.equal(mapCategory('Business'), 'business');
  assert.equal(mapCategory('Commute'), 'commuting');
  assert.equal(mapCategory('Personal'), 'personal');
  assert.equal(mapCategory(''), 'unassigned');
});

test('parses --map overrides', () => {
  const options = parseArgs(['file.csv', '--map', 'distance=Total Miles', '--to', '2026-06-30']);
  assert.deepEqual(options.map, { distance: 'Total Miles' });
  assert.equal(options.to, '2026-06-30');
  assert.throws(() => parseArgs(['--map', 'nope=X']));
});

test('accepts only https remote base URLs and loopback http', () => {
  assert.equal(validateBaseUrl('https://mileage.example.workers.dev'), 'https://mileage.example.workers.dev/');
  assert.equal(validateBaseUrl('https://mileage.example.workers.dev/'), 'https://mileage.example.workers.dev/');
  assert.equal(validateBaseUrl('http://localhost:8787'), 'http://localhost:8787/');
  assert.equal(validateBaseUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787/');
  assert.equal(validateBaseUrl('http://[::1]:8787'), 'http://[::1]:8787/');

  assert.throws(() => validateBaseUrl('http://mileage.example.workers.dev'), /https/i);
  assert.throws(() => validateBaseUrl('file:///tmp/mileage'), /https/i);
  assert.throws(() => validateBaseUrl('ftp://example.com'), /https/i);
  assert.throws(() => validateBaseUrl('not a url'), /URL/i);
  assert.throws(() => validateBaseUrl(''), /URL/i);
});

test('blocks redirects that leave https or downgrade to cleartext', () => {
  assert.equal(
    resolveRedirect('https://a.example/api/ingest/trips/x', 'https://b.example/api/ingest/trips/x'),
    'https://b.example/api/ingest/trips/x',
  );
  assert.equal(
    resolveRedirect('http://localhost:8787/api/ingest/trips/x', 'http://localhost:8788/api/ingest/trips/x'),
    'http://localhost:8788/api/ingest/trips/x',
  );

  assert.throws(() => resolveRedirect('https://a.example/x', 'http://a.example/x'), /insecure/i);
  assert.throws(() => resolveRedirect('https://a.example/x', 'http://localhost:8787/x'), /insecure/i);
  assert.throws(() => resolveRedirect('https://a.example/x', 'file:///tmp/x'), /insecure/i);
  assert.throws(() => resolveRedirect('http://localhost:8787/x', 'http://a.example/x'), /insecure/i);
});

test('upload never follows a redirect to a cleartext remote host', async () => {
  let requests = 0;
  const server = createServer((request, response) => {
    requests += 1;
    response.writeHead(307, { Location: 'http://example.com/steal' });
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await assert.rejects(
      upload(`http://127.0.0.1:${port}`, 'secret-token', 'trip-1', { distance_miles: 1 }),
      /insecure/i,
    );
    assert.equal(requests, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('upload keeps a base path prefix when the base URL has one', async () => {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push(request.url);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ inserted: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await upload(`http://127.0.0.1:${port}/sub`, 'secret-token', 'trip-1', { distance_miles: 1 });
    assert.deepEqual(seen, ['/sub/api/ingest/trips/trip-1']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('upload follows an allowed same-policy redirect and sends the token', async () => {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization, method: request.method });
    if (request.url === '/api/ingest/trips/trip-1') {
      response.writeHead(307, { Location: '/moved/api/ingest/trips/trip-1' });
      response.end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ inserted: true }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const result = await upload(`http://127.0.0.1:${port}`, 'secret-token', 'trip-1', { distance_miles: 1 });
    assert.deepEqual(result, { inserted: true });
    assert.equal(seen.length, 2);
    assert.equal(seen[1].url, '/moved/api/ingest/trips/trip-1');
    assert.equal(seen[1].method, 'PUT');
    assert.equal(seen[1].authorization, 'Bearer secret-token');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
