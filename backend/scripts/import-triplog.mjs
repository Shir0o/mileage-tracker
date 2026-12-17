#!/usr/bin/env node
/**
 * One-off import of a TripLog CSV export into the mileage tracker.
 *
 * Each row is sent to the same non-destructive endpoint the phone uses,
 * `PUT /api/ingest/trips/:id`, marked `imported`. Ids are derived from the
 * row's contents, so running the script twice never creates duplicates, and
 * a trip already in the log is never overwritten. Imported trips land in the
 * review queue as unreviewed, with TripLog's category and purpose prefilled.
 *
 * Usage (dry run first; nothing is sent without --commit):
 *
 *   node scripts/import-triplog.mjs triplog.csv
 *   MILEAGE_INGEST_TOKEN=... node scripts/import-triplog.mjs triplog.csv \
 *     --url https://mileage-tracker.<subdomain>.workers.dev --commit
 *
 * The base URL must be https://. Plain http:// is accepted only for a local
 * loopback host (localhost, 127.0.0.1, [::1]) for development, and redirects
 * that leave https or downgrade to cleartext are refused.
 *
 * Options:
 *   --url <base>          Worker base URL (or MILEAGE_URL); must be https://
 *   --commit              Actually upload. Without it, only parse and report.
 *   --from YYYY-MM-DD     Skip trips that start before this date
 *   --to YYYY-MM-DD       Skip trips that start after this date (e.g. the day
 *                         the phone app took over, to avoid double-counting)
 *   --vehicle <name>      Vehicle name for rows that have none (default "TripLog")
 *   --km                  Distances in the file are kilometres
 *   --map field=Header    Use this CSV column for a field, when the automatic
 *                         match is wrong. Fields: date, start_time, end_date,
 *                         end_time, start, end, distance, vehicle, category,
 *                         purpose, notes, start_address, end_address,
 *                         start_odometer, end_odometer, start_lat, start_lng,
 *                         end_lat, end_lng
 *
 * Times without a zone are read in this computer's time zone; set TZ to
 * override (e.g. TZ=America/Los_Angeles).
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Column names TripLog (and similar apps) use for each field, normalised. */
const ALIASES = {
  start: ['startdatetime', 'starttimestamp', 'startedat', 'started', 'departure', 'departuredatetime'],
  end: ['enddatetime', 'endtimestamp', 'endedat', 'ended', 'arrival', 'arrivaldatetime'],
  date: ['date', 'tripdate', 'startdate', 'day'],
  start_time: ['starttime', 'departuretime', 'timestart', 'time'],
  end_date: ['enddate', 'arrivaldate'],
  end_time: ['endtime', 'arrivaltime', 'timeend', 'stoptime'],
  distance: ['distance', 'miles', 'mileage', 'distancemi', 'distancemiles', 'tripdistance', 'businessmiles', 'distancekm', 'km'],
  vehicle: ['vehicle', 'vehiclename', 'car', 'auto'],
  category: ['category', 'type', 'triptype', 'classification', 'purposetype'],
  purpose: ['purpose', 'purposenote', 'reason', 'description', 'client'],
  notes: ['notes', 'note', 'memo', 'comment', 'comments'],
  start_address: ['startlocation', 'startaddress', 'from', 'origin', 'start', 'startplace', 'startname', 'fromaddress'],
  end_address: ['endlocation', 'endaddress', 'to', 'destination', 'end', 'endplace', 'endname', 'stoplocation', 'toaddress'],
  start_odometer: ['startodometer', 'odometerstart', 'startodo', 'odostart'],
  end_odometer: ['endodometer', 'odometerend', 'endodo', 'odoend'],
  start_lat: ['startlat', 'startlatitude', 'fromlat', 'fromlatitude'],
  start_lng: ['startlng', 'startlon', 'startlong', 'startlongitude', 'fromlng', 'fromlon', 'fromlongitude'],
  end_lat: ['endlat', 'endlatitude', 'tolat', 'tolatitude'],
  end_lng: ['endlng', 'endlon', 'endlong', 'endlongitude', 'tolng', 'tolon', 'tolongitude'],
};

const normalizeHeader = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF or LF, BOM. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

/**
 * Finds the header row (TripLog can put a title or summary above it) and maps
 * each field to a column index.
 */
export function resolveColumns(rows, overrides = {}) {
  const headerIndex = rows.findIndex((cells) => {
    const names = new Set(cells.map(normalizeHeader));
    const hasDate = [...ALIASES.date, ...ALIASES.start].some((alias) => names.has(alias));
    const hasDistance = [...ALIASES.distance, ...ALIASES.end_odometer].some((alias) => names.has(alias));
    return hasDate && hasDistance;
  });
  const overrideNames = Object.values(overrides).map(normalizeHeader);
  const fallbackIndex =
    headerIndex >= 0 ? headerIndex : rows.findIndex((cells) => cells.some((cell) => overrideNames.includes(normalizeHeader(cell))));
  if (fallbackIndex < 0) {
    throw new Error(
      'Could not find the header row: expected a date column and a distance column. Use --map to name them.',
    );
  }
  const header = rows[fallbackIndex].map(normalizeHeader);
  const columns = {};
  const used = new Set();
  for (const [field, name] of Object.entries(overrides)) {
    const index = header.indexOf(normalizeHeader(name));
    if (index < 0) throw new Error(`--map ${field}=${name}: no column named "${name}"`);
    columns[field] = index;
    used.add(index);
  }
  for (const [field, aliases] of Object.entries(ALIASES)) {
    if (columns[field] !== undefined) continue;
    for (const alias of aliases) {
      const index = header.findIndex((name, position) => name === alias && !used.has(position));
      if (index >= 0) {
        columns[field] = index;
        used.add(index);
        break;
      }
    }
  }
  return { headerIndex: fallbackIndex, header: rows[fallbackIndex], columns };
}

const MONTH_FIRST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/;
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i;

/** Parses a date and an optional time into a Date, or null. */
export function parseDateTime(dateText, timeText = '') {
  const raw = `${dateText ?? ''}`.trim();
  if (raw === '') return null;

  // A full timestamp with a zone or a T separator: let Date handle it.
  if (/\d{4}-\d{2}-\d{2}T/.test(raw) || /(Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  // "11/24/2026 8:15 AM" or "2026-11-24 08:15" in one column.
  const [datePart, ...rest] = raw.split(/\s+/);
  const time = `${rest.join(' ')} ${timeText ?? ''}`.trim();

  let year;
  let month;
  let day;
  let match = ISO_DATE.exec(datePart);
  if (match) {
    [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = MONTH_FIRST.exec(datePart))) {
    [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year < 100) year += 2000;
  } else {
    const parsed = new Date(`${raw} ${timeText ?? ''}`.trim());
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (time !== '') {
    const timeMatch = TIME.exec(time);
    if (!timeMatch) return null;
    hours = Number(timeMatch[1]);
    minutes = Number(timeMatch[2]);
    seconds = Number(timeMatch[3] ?? 0);
    const meridiem = timeMatch[4]?.toLowerCase().replace(/\./g, '');
    if (meridiem === 'pm' && hours < 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  }
  const date = new Date(year, month - 1, day, hours, minutes, seconds);
  return Number.isNaN(date.getTime()) || date.getMonth() !== month - 1 ? null : date;
}

export function parseNumber(text) {
  const cleaned = `${text ?? ''}`.replace(/[^0-9.-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function mapCategory(text) {
  const value = `${text ?? ''}`.toLowerCase();
  if (/commut/.test(value)) return 'commuting';
  if (/business|work|client|job/.test(value)) return 'business';
  if (/personal|private|medical|charit|moving/.test(value)) return 'personal';
  return 'unassigned';
}

const KM_TO_MILES = 0.621371;

/** Turns one CSV row into an ingest payload, or a reason it was skipped. */
export function rowToTrip(cells, columns, options = {}) {
  const get = (field) => (columns[field] === undefined ? '' : `${cells[columns[field]] ?? ''}`.trim());

  const startedAt = get('start') !== '' ? parseDateTime(get('start')) : parseDateTime(get('date'), get('start_time'));
  if (startedAt === null) {
    return { skip: `no readable start date/time ("${get('start') || `${get('date')} ${get('start_time')}`.trim()}")` };
  }

  let endedAt = null;
  if (get('end') !== '') {
    endedAt = parseDateTime(get('end'));
  } else if (get('end_time') !== '') {
    endedAt = parseDateTime(get('end_date') || get('date'), get('end_time'));
  }
  if (endedAt === null) endedAt = startedAt;
  if (endedAt < startedAt) {
    // Past midnight without an end date.
    endedAt = new Date(endedAt.getTime() + 24 * 60 * 60 * 1000);
  }

  let distance = parseNumber(get('distance'));
  if (distance === null) {
    const startOdo = parseNumber(get('start_odometer'));
    const endOdo = parseNumber(get('end_odometer'));
    if (startOdo !== null && endOdo !== null && endOdo >= startOdo) distance = endOdo - startOdo;
  }
  if (distance === null || distance < 0) {
    return { skip: `no readable distance ("${get('distance')}")` };
  }
  if (options.km) distance *= KM_TO_MILES;
  distance = Math.round(distance * 100) / 100;

  const coordinate = (field, limit) => {
    const value = parseNumber(get(field));
    return value !== null && Math.abs(value) <= limit && value !== 0 ? value : null;
  };
  const purpose = [get('purpose'), get('notes')].filter((part) => part !== '').join(' — ');

  const payload = {
    vehicle_name: (get('vehicle') || options.vehicle || 'TripLog').slice(0, 120),
    started_at: startedAt.toISOString(),
    ended_at: endedAt.toISOString(),
    start_lat: coordinate('start_lat', 90),
    start_lng: coordinate('start_lng', 180),
    end_lat: coordinate('end_lat', 90),
    end_lng: coordinate('end_lng', 180),
    start_address: get('start_address').slice(0, 500) || null,
    end_address: get('end_address').slice(0, 500) || null,
    distance_miles: distance,
    category: mapCategory(get('category')),
    purpose_note: purpose.slice(0, 2000) || null,
    distance_source: 'imported',
    trigger_source: 'imported',
    captured_at: new Date().toISOString(),
  };

  // Stable id from what identifies the drive, so a re-run is a no-op.
  const fingerprint = [payload.started_at, payload.ended_at, payload.distance_miles, payload.vehicle_name, payload.start_address, payload.end_address].join('|');
  const id = `triplog-${createHash('sha256').update(fingerprint).digest('hex').slice(0, 24)}`;
  return { id, payload };
}

export function parseArgs(argv) {
  const options = { map: {}, km: false, commit: false, vehicle: 'TripLog' };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === '--commit') options.commit = true;
    else if (arg === '--km') options.km = true;
    else if (arg === '--url') options.url = value();
    else if (arg === '--from') options.from = value();
    else if (arg === '--to') options.to = value();
    else if (arg === '--vehicle') options.vehicle = value();
    else if (arg === '--map') {
      const [field, ...header] = value().split('=');
      if (!(field in ALIASES) || header.length === 0) throw new Error(`--map expects field=Header with a known field, got "${field}"`);
      options.map[field] = header.join('=');
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
    else positional.push(arg);
  }
  options.file = positional[0];
  return options;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_REDIRECTS = 5;

const isLoopback = (url) => url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);

/** An error worth surfacing without retrying (an insecure or unusable URL). */
const insecureUrl = (message) => Object.assign(new Error(message), { nonRetryable: true });

/**
 * Validates a Worker base URL: https:// for remote hosts, plain http:// only
 * for loopback hosts during local development.
 */
export function validateBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new Error('A Worker base URL is required (use --url or MILEAGE_URL).');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid base URL "${rawUrl}": expected an https:// URL.`);
  }
  if (parsed.protocol === 'https:' || isLoopback(parsed)) return parsed.href;
  throw insecureUrl(
    `Refusing to send data to insecure URL "${parsed.href}": use https:// (plain http is allowed only for localhost).`,
  );
}

/**
 * Resolves a redirect Location against the current URL and enforces the same
 * transport policy: https stays on https, and a loopback http URL may only
 * redirect to another loopback http URL.
 */
export function resolveRedirect(fromUrl, location) {
  const from = new URL(fromUrl);
  let target;
  try {
    target = new URL(location, from);
  } catch {
    throw insecureUrl(`Refusing redirect to invalid URL "${location}".`);
  }
  if (target.protocol === 'https:') return target.href;
  if (isLoopback(from) && isLoopback(target)) return target.href;
  throw insecureUrl(
    `Refusing redirect from "${from.href}" to insecure URL "${target.href}": use https:// (plain http is allowed only for localhost).`,
  );
}

export async function upload(baseUrl, token, id, payload) {
  const base = validateBaseUrl(baseUrl);
  const url = `${base.replace(/\/+$/, '')}/api/ingest/trips/${encodeURIComponent(id)}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      let currentUrl = url;
      let response;
      for (let redirects = 0; ; redirects += 1) {
        response = await fetch(currentUrl, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          redirect: 'manual',
        });
        if (response.status < 300 || response.status >= 400) break;
        const location = response.headers.get('location');
        if (!location) throw insecureUrl(`HTTP ${response.status} redirect had no Location.`);
        if (redirects >= MAX_REDIRECTS) throw insecureUrl('Too many redirects.');
        if (response.status !== 307 && response.status !== 308) {
          throw insecureUrl(`HTTP ${response.status} redirect is not safe to replay for the import request.`);
        }
        currentUrl = resolveRedirect(currentUrl, location);
      }
      const text = await response.text();
      if (response.ok) return JSON.parse(text);
      if (response.status < 500 || attempt >= 4) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
    } catch (error) {
      if (attempt >= 4 || /^HTTP 4/.test(error.message) || error.nonRetryable) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || options.file === undefined) {
    const source = await readFile(new URL(import.meta.url), 'utf8');
    console.log(source.split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, ''));
    process.exit(options.help ? 0 : 1);
  }

  const rows = parseCsv(await readFile(options.file, 'utf8'));
  const { headerIndex, header, columns } = resolveColumns(rows, options.map);

  console.log(`Header (row ${headerIndex + 1}): ${header.join(' | ')}`);
  console.log('Column mapping:');
  for (const field of Object.keys(ALIASES)) {
    if (columns[field] !== undefined) console.log(`  ${field.padEnd(15)} ← ${header[columns[field]]}`);
  }

  const fromBound = options.from ? new Date(`${options.from}T00:00:00`) : null;
  const toBound = options.to ? new Date(`${options.to}T23:59:59.999`) : null;
  const trips = [];
  const skipped = [];
  let outOfRange = 0;
  const seen = new Set();
  rows.slice(headerIndex + 1).forEach((cells, offset) => {
    const result = rowToTrip(cells, columns, options);
    const line = headerIndex + offset + 2;
    if ('skip' in result) {
      skipped.push(`row ${line}: ${result.skip}`);
      return;
    }
    const started = new Date(result.payload.started_at);
    if ((fromBound && started < fromBound) || (toBound && started > toBound)) {
      outOfRange += 1;
      return;
    }
    if (seen.has(result.id)) {
      skipped.push(`row ${line}: duplicate of an earlier row`);
      return;
    }
    seen.add(result.id);
    trips.push({ line, ...result });
  });

  const miles = trips.reduce((sum, trip) => sum + trip.payload.distance_miles, 0);
  const byCategory = {};
  for (const trip of trips) {
    byCategory[trip.payload.category] = (byCategory[trip.payload.category] ?? 0) + trip.payload.distance_miles;
  }
  console.log(`\n${trips.length} trips, ${miles.toFixed(1)} mi to import` + (outOfRange ? ` (${outOfRange} outside --from/--to)` : ''));
  for (const [category, total] of Object.entries(byCategory)) console.log(`  ${category.padEnd(11)} ${total.toFixed(1)} mi`);
  if (skipped.length > 0) {
    console.log(`\nSkipped ${skipped.length} row(s):`);
    for (const reason of skipped.slice(0, 20)) console.log(`  ${reason}`);
    if (skipped.length > 20) console.log(`  … and ${skipped.length - 20} more`);
  }
  console.log('\nFirst trips:');
  for (const trip of trips.slice(0, 5)) {
    const { started_at: started, distance_miles: distance, category } = trip.payload;
    console.log(`  ${started}  ${distance} mi  ${category}`);
  }

  if (!options.commit) {
    console.log('\nDry run: nothing was sent. Check the mapping above, then add --commit.');
    return;
  }

  const baseUrl = options.url ?? process.env.MILEAGE_URL;
  if (!baseUrl) throw new Error('Set --url or MILEAGE_URL to the Worker base URL.');
  validateBaseUrl(baseUrl);
  const token = process.env.MILEAGE_INGEST_TOKEN;
  if (!token) throw new Error('Set MILEAGE_INGEST_TOKEN to the ingest token.');

  let inserted = 0;
  let existing = 0;
  const failures = [];
  const queue = [...trips];
  const worker = async () => {
    for (let trip = queue.shift(); trip !== undefined; trip = queue.shift()) {
      try {
        const result = await upload(baseUrl, token, trip.id, trip.payload);
        if (result.inserted) inserted += 1;
        else existing += 1;
      } catch (error) {
        failures.push(`row ${trip.line}: ${error.message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  console.log(`\nImported ${inserted} new trip(s); ${existing} were already there.`);
  if (failures.length > 0) {
    console.log(`${failures.length} failed:`);
    for (const failure of failures) console.log(`  ${failure}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}
