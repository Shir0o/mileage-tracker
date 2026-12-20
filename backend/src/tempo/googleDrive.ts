/**
 * Minimal Google OAuth + Drive v3 client for reading the owner's Tempo CSV.
 *
 * The refresh token (`GDRIVE_REFRESH_TOKEN`) must carry the
 * `https://www.googleapis.com/auth/drive.readonly` scope: Tempo creates the
 * file, so the narrower `drive.file` scope cannot read it. Even so, this
 * module only ever queries one folder (`Time track` at the Drive root) and one
 * file inside it; it never lists anything else.
 */

import type { Env } from '../types';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
export const TEMPO_FOLDER_NAME = 'Time track';
export const TEMPO_FILE_NAME = 'tempo_records_automatic.csv';
/** Refuse to buffer anything larger; a years-long Tempo log is well under this. */
const MAX_CSV_BYTES = 20 * 1024 * 1024;
/** Refresh this long before Google's stated expiry. */
const TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

/** A failure talking to Google, safe to show the owner (never contains tokens). */
export class DriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveError';
  }
}

export interface GoogleCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/** Returns the Drive OAuth credentials, or `null` when any secret is missing. */
export function readGoogleCredentials(env: Env): GoogleCredentials | null {
  const clientId = env.GDRIVE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GDRIVE_CLIENT_SECRET?.trim() ?? '';
  const refreshToken = env.GDRIVE_REFRESH_TOKEN?.trim() ?? '';
  if (clientId.length === 0 || clientSecret.length === 0 || refreshToken.length === 0) {
    return null;
  }
  return { clientId, clientSecret, refreshToken };
}

interface CachedToken {
  cacheKey: string;
  accessToken: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;

/** Drops the in-memory access token. Exposed for tests. */
export function resetGoogleTokenCache(): void {
  cachedToken = null;
}

/** Exchanges the refresh token for an access token, cached per isolate. */
export async function getGoogleAccessToken(credentials: GoogleCredentials): Promise<string> {
  const cacheKey = `${credentials.clientId}\n${credentials.refreshToken}`;
  if (cachedToken !== null && cachedToken.cacheKey === cacheKey && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }

  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
      }).toString(),
    });
  } catch {
    throw new DriveError('Could not reach the Google token endpoint');
  }

  let body: { access_token?: unknown; expires_in?: unknown; error?: unknown } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // Fall through to the status check below.
  }

  if (!response.ok || typeof body.access_token !== 'string' || body.access_token.length === 0) {
    // Google's `error` is a short code such as `invalid_grant`; it never echoes secrets.
    const code = typeof body.error === 'string' && /^[a-z_]{1,64}$/.test(body.error) ? body.error : null;
    if (code === 'invalid_grant') {
      // Revoked, expired (a "Testing" consent screen expires tokens after 7 days)
      // or issued for another client. Only a new consent flow fixes it.
      throw new DriveError(
        'Google no longer accepts the saved Drive sign-in (invalid_grant). ' +
          'Create a new refresh token and store it with `wrangler secret put GDRIVE_REFRESH_TOKEN`.',
      );
    }
    throw new DriveError(`Google token endpoint returned HTTP ${response.status}${code === null ? '' : ` (${code})`}`);
  }

  const lifetimeSeconds = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600;
  cachedToken = {
    cacheKey,
    accessToken: body.access_token,
    expiresAt: Date.now() + lifetimeSeconds * 1000 - TOKEN_EXPIRY_MARGIN_MS,
  };
  return body.access_token;
}

/** Quotes a value for a Drive `q` string literal. */
function driveLiteral(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

async function driveGet(url: string, accessToken: string, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  } catch {
    throw new DriveError(`Could not reach Google Drive while ${what}`);
  }
  if (!response.ok) {
    if (response.status === 401) {
      resetGoogleTokenCache();
    }
    throw new DriveError(`Google Drive returned HTTP ${response.status} while ${what}`);
  }
  return response;
}

async function searchFiles(query: string, accessToken: string, what: string): Promise<{ id: string }[]> {
  const url = new URL(DRIVE_FILES_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('spaces', 'drive');
  url.searchParams.set('fields', 'files(id,name,modifiedTime)');
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('pageSize', '10');
  const response = await driveGet(url.toString(), accessToken, what);
  let body: { files?: unknown };
  try {
    body = (await response.json()) as { files?: unknown };
  } catch {
    throw new DriveError(`Google Drive returned an unreadable response while ${what}`);
  }
  if (!Array.isArray(body.files)) {
    throw new DriveError(`Google Drive returned an unexpected response while ${what}`);
  }
  return body.files.filter(
    (file): file is { id: string } =>
      typeof file === 'object' && file !== null && typeof (file as { id?: unknown }).id === 'string',
  );
}

/**
 * Downloads `Time track/tempo_records_automatic.csv` from the root of the
 * owner's Drive. When several root folders are named `Time track`, the most
 * recently modified matching file in any of them wins.
 */
export async function downloadTempoCsv(credentials: GoogleCredentials): Promise<string> {
  const accessToken = await getGoogleAccessToken(credentials);

  const folders = await searchFiles(
    `mimeType='application/vnd.google-apps.folder' and name=${driveLiteral(TEMPO_FOLDER_NAME)} ` +
      `and 'root' in parents and trashed=false`,
    accessToken,
    `looking for the "${TEMPO_FOLDER_NAME}" folder`,
  );
  if (folders.length === 0) {
    throw new DriveError(`No "${TEMPO_FOLDER_NAME}" folder at the root of Google Drive`);
  }

  const parents = folders.map((folder) => `${driveLiteral(folder.id)} in parents`).join(' or ');
  const files = await searchFiles(
    `name=${driveLiteral(TEMPO_FILE_NAME)} and trashed=false and (${parents})`,
    accessToken,
    `looking for ${TEMPO_FILE_NAME}`,
  );
  const file = files[0];
  if (file === undefined) {
    throw new DriveError(`No ${TEMPO_FILE_NAME} in the "${TEMPO_FOLDER_NAME}" folder`);
  }

  const response = await driveGet(
    `${DRIVE_FILES_URL}/${encodeURIComponent(file.id)}?alt=media`,
    accessToken,
    `downloading ${TEMPO_FILE_NAME}`,
  );
  const declaredLength = Number(response.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CSV_BYTES) {
    throw new DriveError(`${TEMPO_FILE_NAME} is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB`);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_CSV_BYTES) {
    throw new DriveError(`${TEMPO_FILE_NAME} is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB`);
  }
  return new TextDecoder().decode(buffer);
}
