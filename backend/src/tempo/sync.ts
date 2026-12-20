/**
 * Tempo sync: downloads the owner's Tempo CSV from Google Drive and brings the
 * owner's `tempo_records` rows in line with it. The CSV is the whole log, so
 * each run compares it with the stored rows and writes only the difference:
 * new records are inserted, records whose comment or categories changed are
 * updated, and records no longer in the CSV are deleted. Unchanged records are
 * never rewritten, which keeps a sync to a handful of D1 row writes instead of
 * several per stored record (D1's free plan allows 100,000 a day).
 *
 * The Drive token belongs to the deployment owner (`OWNER_EMAIL`), so records
 * are only ever stored under the owner tenant. Other Access users see Tempo
 * as not configured.
 */

import { OWNER_TENANT_ID, type Env } from '../types';
import { parseTempoCsv, type TempoRecord } from './csv';
import { downloadTempoCsv, readGoogleCredentials } from './googleDrive';
import { isValidTimeZone } from './zonedTime';

export const DEFAULT_TEMPO_TIME_ZONE = 'America/Los_Angeles';
/** Keeps each bound JSON parameter well under D1's 2 MB value limit. */
const INSERT_CHUNK_CHARS = 400_000;
/** Stored rows read per query while comparing with the CSV. */
const READ_PAGE_SIZE = 5_000;

export interface TempoStatus {
  configured: boolean;
  synced_at: string | null;
  record_count: number;
  latest_ended_at: string | null;
  last_error: string | null;
  last_attempt_at: string | null;
}

/** Sync cannot run: secrets missing, wrong account, or a bad time zone. */
export class TempoNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TempoNotConfiguredError';
  }
}

/** D1 refused a read or write during sync (for example the daily write limit). */
export class TempoStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TempoStorageError';
  }
}

export function tempoTimeZone(env: Env): string {
  const configured = env.TEMPO_TIME_ZONE?.trim() ?? '';
  return configured.length > 0 ? configured : DEFAULT_TEMPO_TIME_ZONE;
}

/** True when the Drive secrets are present and `tenantId` is the owner. */
export function isTempoConfigured(env: Env, tenantId: string): boolean {
  return tenantId === OWNER_TENANT_ID && readGoogleCredentials(env) !== null;
}

interface TempoSyncRow {
  synced_at: string | null;
  record_count: number;
  latest_ended_at: string | null;
  last_error: string | null;
  last_attempt_at: string | null;
}

export async function readTempoStatus(env: Env, tenantId: string): Promise<TempoStatus> {
  const row = await env.DB.prepare(
    'SELECT synced_at, record_count, latest_ended_at, last_error, last_attempt_at FROM tempo_sync WHERE owner_id = ?',
  )
    .bind(tenantId)
    .first<TempoSyncRow>();
  return {
    configured: isTempoConfigured(env, tenantId),
    synced_at: row?.synced_at ?? null,
    record_count: row?.record_count ?? 0,
    latest_ended_at: row?.latest_ended_at ?? null,
    last_error: row?.last_error ?? null,
    last_attempt_at: row?.last_attempt_at ?? null,
  };
}

/**
 * Removes the owner's stored Tempo records and sync state in one D1 batch, so
 * the next sync starts fresh. Works whether or not the Drive secrets remain.
 */
export async function clearTempoRecords(env: Env): Promise<TempoStatus> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tempo_records WHERE owner_id = ?').bind(OWNER_TENANT_ID),
    env.DB.prepare('DELETE FROM tempo_sync WHERE owner_id = ?').bind(OWNER_TENANT_ID),
  ]);
  return readTempoStatus(env, OWNER_TENANT_ID);
}

type StoredTempoRecord = Pick<TempoRecord, 'activity' | 'started_at' | 'ended_at' | 'comment' | 'categories'>;

function recordKey(record: StoredTempoRecord): string {
  return `${record.started_at}\n${record.ended_at}\n${record.activity}`;
}

/** What one sync has to write to make the stored rows match the CSV. */
export interface TempoRecordChanges {
  /** New records and records whose comment or categories changed. */
  upserts: StoredTempoRecord[];
  /** Stored records that are no longer in the CSV. */
  deletes: StoredTempoRecord[];
}

/**
 * Compares the CSV's records (already de-duplicated by key) with the stored
 * ones. Records that match on key, comment and categories need no write.
 */
export function diffTempoRecords(
  incoming: ReadonlyMap<string, StoredTempoRecord>,
  stored: ReadonlyMap<string, StoredTempoRecord>,
): TempoRecordChanges {
  const upserts: StoredTempoRecord[] = [];
  for (const [key, record] of incoming) {
    const existing = stored.get(key);
    if (
      existing === undefined ||
      existing.comment !== record.comment ||
      existing.categories !== record.categories
    ) {
      upserts.push(record);
    }
  }
  const deletes: StoredTempoRecord[] = [];
  for (const [key, record] of stored) {
    if (!incoming.has(key)) {
      deletes.push(record);
    }
  }
  return { upserts, deletes };
}

/** Reads every stored record of the owner, a page at a time in key order. */
async function readStoredRecords(env: Env): Promise<Map<string, StoredTempoRecord>> {
  const stored = new Map<string, StoredTempoRecord>();
  let after: StoredTempoRecord | null = null;
  for (;;) {
    const page: D1Result<StoredTempoRecord> =
      after === null
        ? await env.DB.prepare(
            `SELECT activity, started_at, ended_at, comment, categories FROM tempo_records
             WHERE owner_id = ?
             ORDER BY started_at, ended_at, activity LIMIT ?`,
          )
            .bind(OWNER_TENANT_ID, READ_PAGE_SIZE)
            .all<StoredTempoRecord>()
        : await env.DB.prepare(
            `SELECT activity, started_at, ended_at, comment, categories FROM tempo_records
             WHERE owner_id = ? AND (started_at, ended_at, activity) > (?, ?, ?)
             ORDER BY started_at, ended_at, activity LIMIT ?`,
          )
            .bind(OWNER_TENANT_ID, after.started_at, after.ended_at, after.activity, READ_PAGE_SIZE)
            .all<StoredTempoRecord>();
    for (const row of page.results) {
      stored.set(recordKey(row), {
        activity: row.activity,
        started_at: row.started_at,
        ended_at: row.ended_at,
        comment: row.comment ?? null,
        categories: row.categories ?? null,
      });
    }
    if (page.results.length < READ_PAGE_SIZE) {
      return stored;
    }
    after = page.results[page.results.length - 1] ?? null;
  }
}

/** Splits rows into JSON arrays no longer than `INSERT_CHUNK_CHARS` each. */
function chunkAsJson(rows: unknown[][]): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let length = 2;
  for (const row of rows) {
    const encoded = JSON.stringify(row);
    if (current.length > 0 && length + encoded.length + 1 > INSERT_CHUNK_CHARS) {
      chunks.push(`[${current.join(',')}]`);
      current = [];
      length = 2;
    }
    current.push(encoded);
    length += encoded.length + 1;
  }
  if (current.length > 0) {
    chunks.push(`[${current.join(',')}]`);
  }
  return chunks;
}

const REDACTED = '[redacted]';

/** Strips configured Google secrets and bearer tokens from a stored error. */
function sanitizeFailure(env: Env, error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const secret of [env.GDRIVE_CLIENT_SECRET, env.GDRIVE_REFRESH_TOKEN]) {
    const value = secret?.trim();
    if (value !== undefined && value.length > 0) {
      message = message.split(value).join(REDACTED);
    }
  }
  return message.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`);
}

async function recordFailure(env: Env, message: string, attemptedAt: string): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO tempo_sync (owner_id, last_error, last_attempt_at) VALUES (?, ?, ?)
       ON CONFLICT (owner_id) DO UPDATE SET last_error = excluded.last_error, last_attempt_at = excluded.last_attempt_at`,
    )
      .bind(OWNER_TENANT_ID, message.slice(0, 500), attemptedAt)
      .run();
  } catch (error) {
    console.error('Could not record the Tempo sync failure', error);
  }
}

/**
 * Records a D1 failure and wraps it so the route can report it. When D1 refuses
 * writes (such as after the free plan's daily row-write limit), recording the
 * failure fails too; the returned error still carries the reason.
 */
async function storageFailure(env: Env, error: unknown, attemptedAt: string): Promise<TempoStorageError> {
  const message = `The database refused the Tempo sync: ${sanitizeFailure(env, error)}`;
  await recordFailure(env, message, attemptedAt);
  return new TempoStorageError(message.slice(0, 500));
}

/**
 * Runs one sync for the owner. Throws `TempoNotConfiguredError` when the Drive
 * secrets are missing, or when `TEMPO_TIME_ZONE` is invalid (after recording
 * the attempt). Google, CSV and storage failures record a token-free message
 * as `last_error` and `last_attempt_at`; earlier records stay in place. D1 failures
 * are thrown as `TempoStorageError`.
 */
export async function syncTempo(env: Env): Promise<TempoStatus> {
  const credentials = readGoogleCredentials(env);
  if (credentials === null) {
    throw new TempoNotConfiguredError(
      'Tempo sync needs the GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET and GDRIVE_REFRESH_TOKEN secrets',
    );
  }

  const attemptedAt = new Date().toISOString();
  const timeZone = tempoTimeZone(env);
  if (!isValidTimeZone(timeZone)) {
    const error = new TempoNotConfiguredError(`TEMPO_TIME_ZONE "${timeZone}" is not a valid IANA time zone`);
    await recordFailure(env, sanitizeFailure(env, error), attemptedAt);
    throw error;
  }

  let records: TempoRecord[];
  try {
    const csv = await downloadTempoCsv(credentials);
    records = parseTempoCsv(csv, timeZone).records;
  } catch (error) {
    await recordFailure(env, sanitizeFailure(env, error), attemptedAt);
    throw error;
  }

  // The same (start, end, activity) twice keeps the last row, like the PK would.
  const unique = new Map<string, StoredTempoRecord>();
  let latestEndedAt: string | null = null;
  for (const record of records) {
    unique.set(recordKey(record), {
      activity: record.activity,
      started_at: record.started_at,
      ended_at: record.ended_at,
      comment: record.comment,
      categories: record.categories,
    });
    if (latestEndedAt === null || record.ended_at > latestEndedAt) {
      latestEndedAt = record.ended_at;
    }
  }

  let changes: TempoRecordChanges;
  try {
    changes = diffTempoRecords(unique, await readStoredRecords(env));
  } catch (error) {
    throw await storageFailure(env, error, attemptedAt);
  }

  const statements: D1PreparedStatement[] = [];
  const deleteRows = changes.deletes.map((record) => [record.started_at, record.ended_at, record.activity]);
  for (const chunk of chunkAsJson(deleteRows)) {
    statements.push(
      env.DB.prepare(
        `DELETE FROM tempo_records
         WHERE owner_id = ? AND (started_at, ended_at, activity) IN (
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
           FROM json_each(?)
         )`,
      ).bind(OWNER_TENANT_ID, chunk),
    );
  }
  const upsertRows = changes.upserts.map((record) => [
    record.activity,
    record.started_at,
    record.ended_at,
    record.comment,
    record.categories,
  ]);
  for (const chunk of chunkAsJson(upsertRows)) {
    // `WHERE true` lets SQLite parse the upsert clause after a SELECT. The
    // DO UPDATE condition skips the write if another sync already stored it.
    statements.push(
      env.DB.prepare(
        `INSERT INTO tempo_records (owner_id, activity, started_at, ended_at, comment, categories)
         SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                json_extract(value, '$[3]'), json_extract(value, '$[4]')
         FROM json_each(?) WHERE true
         ON CONFLICT (owner_id, started_at, ended_at, activity) DO UPDATE SET
           comment = excluded.comment,
           categories = excluded.categories
         WHERE comment IS NOT excluded.comment OR categories IS NOT excluded.categories`,
      ).bind(OWNER_TENANT_ID, chunk),
    );
  }
  statements.push(
    env.DB.prepare(
      `INSERT INTO tempo_sync (owner_id, synced_at, record_count, latest_ended_at, last_error, last_attempt_at)
       VALUES (?, ?, ?, ?, NULL, ?)
       ON CONFLICT (owner_id) DO UPDATE SET
         synced_at = excluded.synced_at,
         record_count = excluded.record_count,
         latest_ended_at = excluded.latest_ended_at,
         last_error = NULL,
         last_attempt_at = excluded.last_attempt_at`,
    ).bind(OWNER_TENANT_ID, attemptedAt, unique.size, latestEndedAt, attemptedAt),
  );
  try {
    await env.DB.batch(statements);
  } catch (error) {
    throw await storageFailure(env, error, attemptedAt);
  }

  console.log(
    `Tempo sync: ${unique.size} records, ${changes.upserts.length} new or changed, ${changes.deletes.length} removed`,
  );
  return readTempoStatus(env, OWNER_TENANT_ID);
}

/** Cron entry point: never throws, and skips quietly when not configured. */
export async function runScheduledTempoSync(env: Env): Promise<void> {
  if (readGoogleCredentials(env) === null) {
    console.log('Tempo sync skipped: Google Drive secrets are not configured');
    return;
  }
  try {
    const status = await syncTempo(env);
    console.log(`Tempo sync stored ${status.record_count} records`);
  } catch (error) {
    console.error('Tempo sync failed', error instanceof Error ? error.message : error);
  }
}
