import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapCategory, parseArgs, parseCsv, parseDateTime, resolveColumns, rowToTrip } from './import-triplog.mjs';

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
