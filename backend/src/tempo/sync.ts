/**
 * Tempo sync: downloads the owner's Tempo CSV from Google Drive and replaces
 * the owner's `tempo_records` rows in one D1 batch.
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

function recordKey(record: TempoRecord): string {
  return `${record.started_at}\n${record.ended_at}\n${record.activity}`;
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
 * Runs one sync for the owner. Throws `TempoNotConfiguredError` when the Drive
 * secrets are missing, or when `TEMPO_TIME_ZONE` is invalid (after recording
 * the attempt). Google, CSV and storage failures record a token-free message
 * as `last_error` and `last_attempt_at`; earlier records stay in place.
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
  const unique = new Map<string, TempoRecord>();
  for (const record of records) {
    unique.set(recordKey(record), record);
  }
  const rows = [...unique.values()].map((record) => [
    record.activity,
    record.started_at,
    record.ended_at,
    record.comment,
    record.categories,
  ]);
  let latestEndedAt: string | null = null;
  for (const record of unique.values()) {
    if (latestEndedAt === null || record.ended_at > latestEndedAt) {
      latestEndedAt = record.ended_at;
    }
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM tempo_records WHERE owner_id = ?').bind(OWNER_TENANT_ID),
  ];
  for (const chunk of chunkAsJson(rows)) {
    statements.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO tempo_records (owner_id, activity, started_at, ended_at, comment, categories)
         SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                json_extract(value, '$[3]'), json_extract(value, '$[4]')
         FROM json_each(?)`,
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
    ).bind(OWNER_TENANT_ID, attemptedAt, rows.length, latestEndedAt, attemptedAt),
  );
  try {
    await env.DB.batch(statements);
  } catch (error) {
    await recordFailure(env, sanitizeFailure(env, error), attemptedAt);
    throw error;
  }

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
