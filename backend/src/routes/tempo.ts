/**
 * Tempo endpoints (Cloudflare Access, tenant-scoped):
 *
 *   GET  /api/tempo/status              Sync state for the caller's tenant
 *   POST /api/tempo/sync                Sync from Google Drive now (owner only)
 *   GET  /api/tempo/records?from=&to=   Records overlapping a range (≤ 62 days)
 *   DELETE /api/tempo/records           Remove the owner's stored records (owner only)
 */

import { z } from 'zod';
import { apiError, json } from '../lib/http';
import { normalizeInstant } from '../lib/query';
import { formatZodIssues } from '../lib/schemas';
import { CsvFormatError } from '../tempo/csv';
import { DriveError } from '../tempo/googleDrive';
import {
  clearTempoRecords,
  isTempoConfigured,
  readTempoStatus,
  syncTempo,
  TempoNotConfiguredError,
  TempoStorageError,
} from '../tempo/sync';
import { OWNER_TENANT_ID, type Env } from '../types';

export const MAX_TEMPO_RANGE_DAYS = 62;
export const MAX_TEMPO_RECORDS = 2_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const listRecordsQuerySchema = z.object({
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
});

interface TempoRecordRow {
  activity: string;
  started_at: string;
  ended_at: string;
  comment: string | null;
  categories: string | null;
}

export async function handleTempoStatus(env: Env, tenantId: string): Promise<Response> {
  return json(await readTempoStatus(env, tenantId));
}

export async function handleTempoSync(env: Env, tenantId: string): Promise<Response> {
  if (!isTempoConfigured(env, tenantId)) {
    return apiError(409, 'tempo_not_configured', 'Tempo sync is not set up for this account');
  }
  try {
    return json(await syncTempo(env));
  } catch (error) {
    if (error instanceof TempoNotConfiguredError) {
      return apiError(409, 'tempo_not_configured', error.message);
    }
    if (error instanceof DriveError) {
      return apiError(502, 'tempo_drive_error', error.message);
    }
    if (error instanceof CsvFormatError) {
      return apiError(502, 'tempo_csv_invalid', error.message);
    }
    if (error instanceof TempoStorageError) {
      return apiError(503, 'tempo_storage_error', error.message);
    }
    throw error;
  }
}

export async function handleDeleteTempoRecords(env: Env, tenantId: string): Promise<Response> {
  if (tenantId !== OWNER_TENANT_ID) {
    return apiError(409, 'tempo_not_configured', 'Tempo sync is not set up for this account');
  }
  return json(await clearTempoRecords(env));
}

export async function handleListTempoRecords(request: Request, env: Env, tenantId: string): Promise<Response> {
  const url = new URL(request.url);
  const parsed = listRecordsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Invalid Tempo query parameters', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const from = normalizeInstant(parsed.data.from, 'start');
  if (from === null) {
    return apiError(400, 'validation_error', '`from` must be an ISO 8601 date or timestamp', {
      issues: [{ path: 'from', message: 'Invalid date' }],
    });
  }
  const to = normalizeInstant(parsed.data.to, 'end');
  if (to === null) {
    return apiError(400, 'validation_error', '`to` must be an ISO 8601 date or timestamp', {
      issues: [{ path: 'to', message: 'Invalid date' }],
    });
  }
  const span = Date.parse(to) - Date.parse(from);
  if (span < 0) {
    return apiError(400, 'validation_error', '`to` must be at or after `from`', {
      issues: [{ path: 'to', message: 'Before from' }],
    });
  }
  if (span > MAX_TEMPO_RANGE_DAYS * DAY_MS) {
    return apiError(400, 'validation_error', `The range may span at most ${MAX_TEMPO_RANGE_DAYS} days`, {
      issues: [{ path: 'to', message: `More than ${MAX_TEMPO_RANGE_DAYS} days after from` }],
    });
  }

  const result = await env.DB.prepare(
    `SELECT activity, started_at, ended_at, comment, categories
       FROM tempo_records
      WHERE owner_id = ? AND started_at <= ? AND ended_at >= ?
      ORDER BY started_at ASC, ended_at ASC, activity ASC
      LIMIT ?`,
  )
    .bind(tenantId, to, from, MAX_TEMPO_RECORDS + 1)
    .all<TempoRecordRow>();

  const rows = result.results ?? [];
  const truncated = rows.length > MAX_TEMPO_RECORDS;
  return json({ records: truncated ? rows.slice(0, MAX_TEMPO_RECORDS) : rows, truncated });
}
