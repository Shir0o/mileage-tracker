import {
  createExecutionContext,
  createScheduledController,
  env,
  SELF,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetAccessJwksCache } from '../src/auth';
import worker from '../src/index';
import { handleDeleteTempoRecords, handleTempoSync } from '../src/routes/tempo';
import { resetGoogleTokenCache } from '../src/tempo/googleDrive';
import { runScheduledTempoSync } from '../src/tempo/sync';
import type { Env } from '../src/types';
import {
  BASE_URL,
  createAccessKey,
  expectApiError,
  signAccessJwt,
  TEST_TEAM_DOMAIN,
  type TestAccessKey,
} from './helpers';

const HEADER =
  'activity name,time started,time ended,comment,categories,record tags,duration,duration minutes';
const FOLDER_QUERY =
  "mimeType='application/vnd.google-apps.folder' and name='Time track' and 'root' in parents and trashed=false";
const FILE_QUERY = "name='tempo_records_automatic.csv' and trashed=false and ('folder-1' in parents)";

interface DriveState {
  tokenStatus: number;
  tokenBody: unknown;
  folders: { id: string }[];
  files: { id: string }[];
  csv: string;
  downloadStatus: number;
}

const realFetch = globalThis.fetch;
let signingKey: TestAccessKey;
let drive: DriveState;
/** Every Google request the Worker made, as `METHOD url` (token) or the Drive `q`/path. */
let googleCalls: string[];

function defaultDrive(): DriveState {
  return {
    tokenStatus: 200,
    tokenBody: { access_token: 'access-1', expires_in: 3599, token_type: 'Bearer' },
    folders: [{ id: 'folder-1' }],
    files: [{ id: 'file-1' }],
    csv: [
      HEADER,
      'Commute,2026-12-01 08:00:00,2026-12-01 08:35:00,"Client visit, Acme",Driving,,00:35,35',
      'Work,2026-12-01 09:00:00,2026-12-01 17:00:00,,,,08:00,480',
      'Commute,2026-12-01 17:10:00,2026-12-01 17:45:00,"Home\nvia store",,,00:35,35',
    ].join('\r\n'),
    downloadStatus: 200,
  };
}

beforeAll(async () => {
  signingKey = await createAccessKey();
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (request.url === `https://${TEST_TEAM_DOMAIN}/cdn-cgi/access/certs`) {
      return Response.json({ keys: [signingKey.jwk] });
    }
    if (request.url === 'https://oauth2.googleapis.com/token' && request.method === 'POST') {
      const form = new URLSearchParams(await request.text());
      expect(form.get('grant_type')).toBe('refresh_token');
      expect(form.get('refresh_token')).toBe('test-refresh-token');
      expect(form.get('client_id')).toBe('test-client-id');
      expect(form.get('client_secret')).toBe('test-client-secret');
      googleCalls.push('token');
      return Response.json(drive.tokenBody, { status: drive.tokenStatus });
    }
    if (url.origin === 'https://www.googleapis.com' && url.pathname.startsWith('/drive/v3/files')) {
      expect(request.headers.get('Authorization')).toMatch(/^Bearer access-\d$/);
      if (url.pathname === '/drive/v3/files') {
        const query = url.searchParams.get('q') ?? '';
        googleCalls.push(`list ${query}`);
        if (query === FOLDER_QUERY) return Response.json({ files: drive.folders });
        if (query === FILE_QUERY) return Response.json({ files: drive.files });
        return Response.json({ files: [] });
      }
      googleCalls.push(`get ${url.pathname}${url.search}`);
      if (url.pathname === '/drive/v3/files/file-1' && url.searchParams.get('alt') === 'media') {
        return new Response(drive.csv, { status: drive.downloadStatus });
      }
      return new Response('not found', { status: 404 });
    }
    throw new Error(`Unexpected outbound request: ${request.method} ${request.url}`);
  };
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  await env.DB.exec('DELETE FROM tempo_records; DELETE FROM tempo_sync;');
  resetAccessJwksCache();
  resetGoogleTokenCache();
  drive = defaultDrive();
  googleCalls = [];
});

async function headers(email?: string): Promise<Record<string, string>> {
  const overrides = email === undefined ? {} : { email };
  return { 'Cf-Access-Jwt-Assertion': await signAccessJwt(signingKey, overrides) };
}

async function api(path: string, init: RequestInit = {}, email?: string): Promise<Response> {
  return SELF.fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { ...(await headers(email)), ...(init.headers as Record<string, string> | undefined) },
  });
}

const EMPTY_STATUS = {
  synced_at: null,
  record_count: 0,
  latest_ended_at: null,
  last_error: null,
  last_attempt_at: null,
};

describe('Tempo API auth', () => {
  it('requires Cloudflare Access on every Tempo route', async () => {
    for (const [path, method] of [
      ['/api/tempo/status', 'GET'],
      ['/api/tempo/sync', 'POST'],
      ['/api/tempo/records?from=2026-12-01&to=2026-12-02', 'GET'],
      ['/api/tempo/records', 'DELETE'],
    ] as const) {
      await expectApiError(await SELF.fetch(`${BASE_URL}${path}`, { method }), 401, 'unauthorized');
    }
  });

  it('rejects the wrong methods', async () => {
    await expectApiError(await api('/api/tempo/sync'), 405, 'method_not_allowed');
    await expectApiError(await api('/api/tempo/status', { method: 'POST' }), 405, 'method_not_allowed');
    await expectApiError(await api('/api/tempo/records', { method: 'POST' }), 405, 'method_not_allowed');
  });
});

describe('GET /api/tempo/status', () => {
  it('reports a configured owner who has never synced', async () => {
    const response = await api('/api/tempo/status');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true, ...EMPTY_STATUS });
    expect(googleCalls).toEqual([]);
  });

  it('reports not configured for any other Access user', async () => {
    const response = await api('/api/tempo/status', {}, 'other-driver@example.com');
    expect(await response.json()).toEqual({ configured: false, ...EMPTY_STATUS });
  });
});

describe('POST /api/tempo/sync', () => {
  it('reads only the Tempo file from Drive and stores the records under the owner', async () => {
    const response = await api('/api/tempo/sync', { method: 'POST' });
    expect(response.status).toBe(200);
    const status = (await response.json()) as Record<string, unknown>;
    expect(status).toMatchObject({
      configured: true,
      record_count: 3,
      latest_ended_at: '2026-12-02T01:45:00.000Z',
      last_error: null,
    });
    expect(typeof status.synced_at).toBe('string');
    expect(status.last_attempt_at).toBe(status.synced_at);

    expect(googleCalls).toEqual([
      'token',
      `list ${FOLDER_QUERY}`,
      `list ${FILE_QUERY}`,
      'get /drive/v3/files/file-1?alt=media',
    ]);

    const rows = await env.DB.prepare(
      'SELECT owner_id, activity, started_at, ended_at, comment, categories FROM tempo_records ORDER BY started_at',
    ).all();
    expect(rows.results).toEqual([
      {
        owner_id: 'owner',
        activity: 'Commute',
        started_at: '2026-12-01T16:00:00.000Z',
        ended_at: '2026-12-01T16:35:00.000Z',
        comment: 'Client visit, Acme',
        categories: 'Driving',
      },
      {
        owner_id: 'owner',
        activity: 'Work',
        started_at: '2026-12-01T17:00:00.000Z',
        ended_at: '2026-12-02T01:00:00.000Z',
        comment: null,
        categories: null,
      },
      {
        owner_id: 'owner',
        activity: 'Commute',
        started_at: '2026-12-02T01:10:00.000Z',
        ended_at: '2026-12-02T01:45:00.000Z',
        comment: 'Home\nvia store',
        categories: null,
      },
    ]);
  });

  it('replaces earlier records wholesale and reuses the cached access token', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    drive.csv = `${HEADER}\nCommute,2026-12-05 08:00:00,2026-12-05 08:30:00,Only one,,,,\nCommute,2026-12-05 08:00:00,2026-12-05 08:30:00,Duplicate wins,,,,\n`;
    const response = await api('/api/tempo/sync', { method: 'POST' });
    expect(((await response.json()) as { record_count: number }).record_count).toBe(1);
    expect(googleCalls.filter((call) => call === 'token')).toHaveLength(1);

    const rows = await env.DB.prepare('SELECT comment FROM tempo_records').all<{ comment: string }>();
    expect(rows.results.map((row) => row.comment)).toEqual(['Duplicate wins']);
  });

  it('stores large logs across several insert statements', async () => {
    const lines = [HEADER];
    for (let day = 0; day < 4_000; day += 1) {
      const date = new Date(Date.UTC(2015, 0, 1) + day * 86_400_000).toISOString().slice(0, 10);
      lines.push(`Commute,${date} 08:00:00,${date} 08:30:00,"${'note '.repeat(30)}${day}",,,,`);
    }
    drive.csv = lines.join('\n');
    const response = await api('/api/tempo/sync', { method: 'POST' });
    expect(response.status).toBe(200);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(count?.n).toBe(4_000);
  });

  /** Runs a sync through the route with a D1 binding that keeps each batch's results. */
  async function syncCountingWrites(): Promise<{ statements: number; recordWrites: number; total: number }> {
    const results: D1Result[] = [];
    const countingDb = new Proxy(env.DB, {
      get(target, property, receiver) {
        if (property === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            const batch = await target.batch(statements);
            results.push(...batch);
            return batch;
          };
        }
        const value = Reflect.get(target, property, receiver) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const response = await handleTempoSync({ ...env, DB: countingDb } as Env, 'owner');
    expect(response.status).toBe(200);
    const writes = results.map((result) => result.meta.rows_written ?? 0);
    // The last statement of every sync is the tempo_sync status row.
    return {
      statements: results.length,
      recordWrites: writes.slice(0, -1).reduce((sum, n) => sum + n, 0),
      total: writes.reduce((sum, n) => sum + n, 0),
    };
  }

  function bigLog(days: number, edit: (day: number) => string | null = () => 'note'): string {
    const lines = [HEADER];
    for (let day = 0; day < days; day += 1) {
      const date = new Date(Date.UTC(1995, 0, 1) + day * 86_400_000).toISOString().slice(0, 10);
      const comment = edit(day);
      if (comment !== null) {
        lines.push(`Work,${date} 09:00:00,${date} 10:00:00,${comment},,,,`);
      }
    }
    return lines.join('\n');
  }

  it('writes nothing to the records when the log has not changed', async () => {
    drive.csv = bigLog(500);
    const first = await syncCountingWrites();
    expect(first.recordWrites).toBeGreaterThanOrEqual(500);

    const again = await syncCountingWrites();
    expect(again).toMatchObject({ statements: 1, recordWrites: 0 });
    expect(again.total).toBeLessThanOrEqual(3);
    const status = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    expect(status).toMatchObject({ record_count: 500, last_error: null });
  });

  it('writes only new, edited and removed records across several read pages', async () => {
    drive.csv = bigLog(11_000);
    await syncCountingWrites();

    // Day 3 removed, day 7 edited, day 11,000 added; 10,998 records unchanged.
    drive.csv = bigLog(11_001, (day) => (day === 3 ? null : day === 7 ? 'edited' : 'note'));
    const second = await syncCountingWrites();
    expect(second.recordWrites).toBeGreaterThan(0);
    expect(second.recordWrites).toBeLessThanOrEqual(10);

    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(count?.n).toBe(11_000);
    const comments = await env.DB.prepare(
      "SELECT started_at, comment FROM tempo_records WHERE comment <> 'note' ORDER BY started_at",
    ).all<{ started_at: string; comment: string }>();
    expect(comments.results).toEqual([{ started_at: '1995-01-08T17:00:00.000Z', comment: 'edited' }]);
    const removed = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM tempo_records WHERE started_at = '1995-01-04T17:00:00.000Z'",
    ).first<{ n: number }>();
    expect(removed?.n).toBe(0);
    const added = await env.DB.prepare(
      'SELECT MAX(started_at) AS latest FROM tempo_records',
    ).first<{ latest: string }>();
    expect(added?.latest).toBe(
      new Date(Date.UTC(1995, 0, 1) + 11_000 * 86_400_000 + 17 * 3_600_000).toISOString(),
    );
  });

  it('clears a comment that was removed from a record', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    drive.csv = drive.csv.replace('"Client visit, Acme"', '');
    await api('/api/tempo/sync', { method: 'POST' });
    const row = await env.DB.prepare(
      "SELECT comment, categories FROM tempo_records WHERE started_at = '2026-12-01T16:00:00.000Z'",
    ).first();
    expect(row).toEqual({ comment: null, categories: 'Driving' });
  });

  it('returns 502 and records last_error when Google rejects the refresh token', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    resetGoogleTokenCache();
    drive.tokenStatus = 400;
    drive.tokenBody = { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' };

    const error = await expectApiError(await api('/api/tempo/sync', { method: 'POST' }), 502, 'tempo_drive_error');
    expect(error.message).toMatch(/^Google no longer accepts the saved Drive sign-in \(invalid_grant\)\./);
    expect(error.message).toContain('GDRIVE_REFRESH_TOKEN');

    const status = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    expect(status).toMatchObject({
      configured: true,
      record_count: 3,
      last_error: error.message,
    });
    expect(status.last_attempt_at).not.toBe(status.synced_at);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(count?.n).toBe(3);
  });

  it('reports a missing folder, a missing file and a failed download', async () => {
    drive.folders = [];
    let error = await expectApiError(await api('/api/tempo/sync', { method: 'POST' }), 502, 'tempo_drive_error');
    expect(error.message).toBe('No "Time track" folder at the root of Google Drive');

    drive = defaultDrive();
    drive.files = [];
    error = await expectApiError(await api('/api/tempo/sync', { method: 'POST' }), 502, 'tempo_drive_error');
    expect(error.message).toBe('No tempo_records_automatic.csv in the "Time track" folder');

    drive = defaultDrive();
    drive.downloadStatus = 500;
    error = await expectApiError(await api('/api/tempo/sync', { method: 'POST' }), 502, 'tempo_drive_error');
    expect(error.message).toBe('Google Drive returned HTTP 500 while downloading tempo_records_automatic.csv');
  });

  it('rejects a file whose header is not a Tempo export', async () => {
    drive.csv = 'date,miles\n2026-12-01,4\n';
    const error = await expectApiError(await api('/api/tempo/sync', { method: 'POST' }), 502, 'tempo_csv_invalid');
    expect(error.message).toMatch(/header is missing/);
    const status = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    expect(status.last_error).toMatch(/header is missing/);
  });

  it('refuses other Access users without calling Google', async () => {
    await expectApiError(
      await api('/api/tempo/sync', { method: 'POST' }, 'other-driver@example.com'),
      409,
      'tempo_not_configured',
    );
    expect(googleCalls).toEqual([]);
  });

  it('refuses when the Drive secrets are missing', async () => {
    const unconfigured = { ...env, GDRIVE_REFRESH_TOKEN: undefined } as Env;
    await expectApiError(await handleTempoSync(unconfigured, 'owner'), 409, 'tempo_not_configured');
    expect(googleCalls).toEqual([]);
  });

  it('refuses an invalid TEMPO_TIME_ZONE and records the failure', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    const before = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    await new Promise((resolve) => setTimeout(resolve, 5));

    const badZone = { ...env, TEMPO_TIME_ZONE: 'Not/AZone' } as Env;
    const error = await expectApiError(await handleTempoSync(badZone, 'owner'), 409, 'tempo_not_configured');
    expect(error.message).toMatch(/TEMPO_TIME_ZONE/);

    const status = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    expect(status).toMatchObject({
      configured: true,
      synced_at: before.synced_at,
      record_count: 3,
      last_error: 'TEMPO_TIME_ZONE "Not/AZone" is not a valid IANA time zone',
    });
    expect(status.last_attempt_at).not.toBe(before.synced_at);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(count?.n).toBe(3);
  });

  it('records a token-free last_error when the D1 batch fails', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    const before = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    await new Promise((resolve) => setTimeout(resolve, 5));

    drive.csv = `${HEADER}\nCommute,2026-12-05 08:00:00,2026-12-05 08:30:00,New row,,,,\n`;
    const failingDb = new Proxy(env.DB, {
      get(target, property, receiver) {
        if (property === 'batch') {
          return async () => {
            throw new Error('D1 failed with test-refresh-token and Bearer access-99');
          };
        }
        const value = Reflect.get(target, property, receiver) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const failingEnv = { ...env, DB: failingDb } as Env;
    const response = await handleTempoSync(failingEnv, 'owner');
    const error = await expectApiError(response, 503, 'tempo_storage_error');
    expect(error.message).toContain('The database refused the Tempo sync: D1 failed');
    expect(error.message).not.toContain('test-refresh-token');
    expect(error.message).not.toContain('access-99');

    const status = (await (await api('/api/tempo/status')).json()) as Record<string, unknown>;
    expect(status).toMatchObject({
      configured: true,
      synced_at: before.synced_at,
      record_count: 3,
    });
    expect(status.last_error).toContain('D1 failed');
    expect(status.last_error).not.toContain('test-refresh-token');
    expect(status.last_error).not.toContain('access-99');
    expect(status.last_attempt_at).not.toBe(before.synced_at);

    const rows = await env.DB.prepare(
      'SELECT comment FROM tempo_records ORDER BY started_at',
    ).all<{ comment: string | null }>();
    expect(rows.results.map((row) => row.comment)).toEqual(['Client visit, Acme', null, 'Home\nvia store']);
  });
});

describe('GET /api/tempo/records', () => {
  beforeEach(async () => {
    await api('/api/tempo/sync', { method: 'POST' });
  });

  it('returns records overlapping the range, oldest first', async () => {
    const response = await api(
      `/api/tempo/records?from=${encodeURIComponent('2026-12-01T16:30:00Z')}&to=${encodeURIComponent('2026-12-01T17:05:00Z')}`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      records: [
        {
          activity: 'Commute',
          started_at: '2026-12-01T16:00:00.000Z',
          ended_at: '2026-12-01T16:35:00.000Z',
          comment: 'Client visit, Acme',
          categories: 'Driving',
        },
        {
          activity: 'Work',
          started_at: '2026-12-01T17:00:00.000Z',
          ended_at: '2026-12-02T01:00:00.000Z',
          comment: null,
          categories: null,
        },
      ],
      truncated: false,
    });
  });

  it('accepts whole days', async () => {
    const response = await api('/api/tempo/records?from=2026-12-02&to=2026-12-02');
    const body = (await response.json()) as { records: { started_at: string }[] };
    expect(body.records.map((record) => record.started_at)).toEqual([
      '2026-12-01T17:00:00.000Z',
      '2026-12-02T01:10:00.000Z',
    ]);
  });

  it('validates the range', async () => {
    await expectApiError(await api('/api/tempo/records?from=2026-12-01'), 400, 'validation_error');
    await expectApiError(await api('/api/tempo/records?from=nope&to=2026-12-01'), 400, 'validation_error');
    await expectApiError(await api('/api/tempo/records?from=2026-12-02&to=2026-12-01'), 400, 'validation_error');
    const tooLong = await expectApiError(
      await api('/api/tempo/records?from=2026-01-01&to=2026-03-15'),
      400,
      'validation_error',
    );
    expect(tooLong.message).toMatch(/62 days/);
    expect((await api('/api/tempo/records?from=2026-01-01&to=2026-03-03')).status).toBe(200);
  });

  it('shows another Access user none of the owner records', async () => {
    const response = await api(
      '/api/tempo/records?from=2026-12-01&to=2026-12-02',
      {},
      'other-driver@example.com',
    );
    expect(await response.json()).toEqual({ records: [], truncated: false });
  });
});

describe('DELETE /api/tempo/records', () => {
  it('clears the owner records and resets the sync state without calling Google', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    const callsAfterSync = googleCalls.length;
    expect(callsAfterSync).toBeGreaterThan(0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>())?.n).toBe(3);

    const response = await api('/api/tempo/records', { method: 'DELETE' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true, ...EMPTY_STATUS });
    expect(googleCalls.length).toBe(callsAfterSync);

    const records = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(records?.n).toBe(0);
    const sync = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_sync').first<{ n: number }>();
    expect(sync?.n).toBe(0);
  });

  it('succeeds when the owner has no stored records', async () => {
    const response = await api('/api/tempo/records', { method: 'DELETE' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true, ...EMPTY_STATUS });
  });

  it('still lets the owner delete after the Drive secrets are removed', async () => {
    await api('/api/tempo/sync', { method: 'POST' });
    const unconfigured = { ...env, GDRIVE_REFRESH_TOKEN: undefined } as Env;

    const response = await handleDeleteTempoRecords(unconfigured, 'owner');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: false, ...EMPTY_STATUS });
    const records = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(records?.n).toBe(0);
  });

  it('refuses other Access users and keeps the owner records', async () => {
    await api('/api/tempo/sync', { method: 'POST' });

    const response = await api('/api/tempo/records', { method: 'DELETE' }, 'other-driver@example.com');
    await expectApiError(response, 409, 'tempo_not_configured');
    const records = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_records').first<{ n: number }>();
    expect(records?.n).toBe(3);
    const sync = await env.DB.prepare('SELECT COUNT(*) AS n FROM tempo_sync').first<{ n: number }>();
    expect(sync?.n).toBe(1);
  });
});

describe('scheduled Tempo sync', () => {
  it('syncs from the cron trigger', async () => {
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: '0 */6 * * *' }), env, ctx);
    await waitOnExecutionContext(ctx);
    const row = await env.DB.prepare('SELECT record_count FROM tempo_sync WHERE owner_id = ?')
      .bind('owner')
      .first<{ record_count: number }>();
    expect(row?.record_count).toBe(3);
  });

  it('skips without throwing when the secrets are missing', async () => {
    const unconfigured = { ...env, GDRIVE_CLIENT_ID: '' } as Env;
    await expect(runScheduledTempoSync(unconfigured)).resolves.toBeUndefined();
    expect(googleCalls).toEqual([]);
  });

  it('does not throw when Drive fails', async () => {
    drive.downloadStatus = 503;
    await expect(runScheduledTempoSync(env)).resolves.toBeUndefined();
    const row = await env.DB.prepare('SELECT last_error FROM tempo_sync WHERE owner_id = ?')
      .bind('owner')
      .first<{ last_error: string }>();
    expect(row?.last_error).toMatch(/HTTP 503/);
  });
});
