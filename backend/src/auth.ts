/**
 * Authentication for the two trust boundaries:
 *
 *  - `/api/ingest/*` is called by the sideloaded Android app and is authenticated
 *    with a scoped bearer token (`INGEST_TOKEN`) compared in constant time.
 *  - `/api/*` and the Phase 3 `/authorize` endpoint are behind Cloudflare Access.
 *    The Worker independently verifies the `Cf-Access-Jwt-Assertion` header
 *    (RS256 signature against cached JWKS, plus `iss`, `aud`, `exp`, `nbf`),
 *    then requires the token's `email` claim to match the `OWNER_EMAIL` secret.
 *    The owner check fails closed: with no `OWNER_EMAIL` set, every
 *    Access-protected request is refused.
 */

import { apiError } from './lib/http';
import type { Env } from './types';

const JWKS_PATH = '/cdn-cgi/access/certs';
/** Cloudflare Access rotates signing keys; one hour keeps CPU and request counts low. */
const JWKS_TTL_MS = 60 * 60 * 1000;
/** Tolerated clock drift between Cloudflare and the Worker runtime. */
const CLOCK_SKEW_SECONDS = 60;

interface AccessJwtHeader {
  alg?: unknown;
  kid?: unknown;
  typ?: unknown;
}

interface AccessJwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  iat?: number;
  sub?: string;
  email?: string;
  type?: string;
  [claim: string]: unknown;
}

interface AccessJwk {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
  [property: string]: unknown;
}

interface CachedJwks {
  keys: AccessJwk[];
  expiresAt: number;
}

const jwksCache = new Map<string, CachedJwks>();

/** Clears the in-memory JWKS cache. Exposed for tests and key-rotation drills. */
export function resetAccessJwksCache(): void {
  jwksCache.clear();
}

/**
 * Compares two strings without short-circuiting on the first differing byte.
 * Length differences are folded into the accumulator so both inputs are fully
 * traversed.
 */
export function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  let difference = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (header === null) {
    return null;
  }
  const match = /^Bearer\s+(\S.*)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : null;
}

/**
 * Returns `null` when the request carries the configured ingest bearer token,
 * otherwise a ready-to-return error response.
 */
export function requireIngestAuth(request: Request, env: Env): Response | null {
  const expected = env.INGEST_TOKEN;
  if (expected === undefined || expected.length === 0) {
    return apiError(500, 'server_misconfigured', 'INGEST_TOKEN is not configured on this Worker');
  }

  const token = extractBearerToken(request);
  if (token === null) {
    return apiError(401, 'unauthorized', 'Missing bearer token', undefined, {
      'WWW-Authenticate': 'Bearer',
    });
  }

  if (!constantTimeEqual(token, expected)) {
    return apiError(401, 'unauthorized', 'Invalid bearer token', undefined, {
      'WWW-Authenticate': 'Bearer',
    });
  }

  return null;
}

export interface AccessIdentity {
  email: string;
  tenantId: string;
  isOwner: boolean;
}

/**
 * Verifies the Cloudflare Access JWT and returns the identity that owns data
 * for this request. The configured owner keeps the legacy `owner` tenant so
 * existing trips remain visible; every other verified email gets an isolated
 * tenant derived from a SHA-256 hash of the normalized email (no raw email is
 * stored in D1). Cloudflare Access policy decides who may sign in.
 */
export async function authenticateAccess(
  request: Request,
  env: Env,
): Promise<Response | AccessIdentity> {
  if (env.ALLOW_DEV_AUTH_BYPASS === 'true') {
    return { email: '', tenantId: 'owner', isOwner: true };
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (token === null || token.length === 0) {
    return apiError(401, 'unauthorized', 'Missing Cf-Access-Jwt-Assertion header');
  }

  const verification = await verifyAccessJwt(token, env);
  if (!verification.ok) {
    return apiError(verification.status, 'unauthorized', verification.reason);
  }
  return resolveAccessIdentity(verification.payload, env);
}

/**
 * Owner-only check used by the MCP consent page. The PWA routes use
 * authenticateAccess so every signed-in account gets its own data.
 */
export async function requireAccessAuth(request: Request, env: Env): Promise<Response | null> {
  const result = await authenticateAccess(request, env);
  if (result instanceof Response) return result;
  if (!result.isOwner) {
    return apiError(403, 'forbidden', 'This account is not allowed to use this app');
  }
  return null;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

async function resolveAccessIdentity(
  payload: AccessJwtPayload,
  env: Env,
): Promise<Response | AccessIdentity> {
  const ownerEmail = env.OWNER_EMAIL === undefined ? '' : normalizeEmail(env.OWNER_EMAIL);
  if (ownerEmail.length === 0) {
    console.error(
      'OWNER_EMAIL secret is not set: refusing every Cloudflare Access request. ' +
        'Set it with `wrangler secret put OWNER_EMAIL`.',
    );
    return apiError(403, 'forbidden', 'This Worker has no owner configured');
  }

  const email = typeof payload.email === 'string' ? normalizeEmail(payload.email) : '';
  if (email.length === 0) {
    return apiError(403, 'forbidden', 'This account has no verified email');
  }
  if (constantTimeEqual(email, ownerEmail)) {
    return { email, tenantId: 'owner', isOwner: true };
  }

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { email, tenantId: `user:${hex}`, isOwner: false };
}

export type AccessVerification =
  | { ok: true; payload: AccessJwtPayload }
  | { ok: false; status: 401 | 503; reason: string };

/** Verifies a Cloudflare Access JWT end to end. */
export async function verifyAccessJwt(token: string, env: Env): Promise<AccessVerification> {
  const teamDomain = normalizeTeamDomain(env.CF_ACCESS_TEAM_DOMAIN);
  if (teamDomain === null) {
    return { ok: false, status: 503, reason: 'CF_ACCESS_TEAM_DOMAIN is not configured on this Worker' };
  }
  const audience = env.CF_ACCESS_AUD;
  if (audience === undefined || audience.length === 0) {
    return { ok: false, status: 503, reason: 'CF_ACCESS_AUD is not configured on this Worker' };
  }

  const segments = token.split('.');
  if (segments.length !== 3) {
    return { ok: false, status: 401, reason: 'Malformed Access JWT' };
  }
  const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];

  let header: AccessJwtHeader;
  let payload: AccessJwtPayload;
  try {
    header = JSON.parse(decodeBase64UrlText(encodedHeader)) as AccessJwtHeader;
    payload = JSON.parse(decodeBase64UrlText(encodedPayload)) as AccessJwtPayload;
  } catch {
    return { ok: false, status: 401, reason: 'Malformed Access JWT' };
  }

  if (typeof header !== 'object' || header === null || Array.isArray(header)) {
    return { ok: false, status: 401, reason: 'Malformed Access JWT header' };
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, status: 401, reason: 'Malformed Access JWT payload' };
  }
  if (header.alg !== 'RS256') {
    return { ok: false, status: 401, reason: 'Unsupported Access JWT signing algorithm' };
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || now > payload.exp + CLOCK_SKEW_SECONDS) {
    return { ok: false, status: 401, reason: 'Access JWT has expired' };
  }
  if (typeof payload.nbf === 'number' && now + CLOCK_SKEW_SECONDS < payload.nbf) {
    return { ok: false, status: 401, reason: 'Access JWT is not valid yet' };
  }
  if (payload.iss !== `https://${teamDomain}`) {
    return { ok: false, status: 401, reason: 'Access JWT issuer is not trusted' };
  }

  const audiences = typeof payload.aud === 'string' ? [payload.aud] : Array.isArray(payload.aud) ? payload.aud : [];
  if (!audiences.includes(audience)) {
    return { ok: false, status: 401, reason: 'Access JWT audience does not match this application' };
  }

  const keyId = typeof header.kid === 'string' && header.kid.length > 0 ? header.kid : undefined;
  const signingKey = await resolveSigningKey(teamDomain, keyId);
  if (!signingKey.ok) {
    return signingKey;
  }

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      'jwk',
      signingKey.key as JsonWebKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    return { ok: false, status: 401, reason: 'Access JWT signing key is unusable' };
  }

  const signature = decodeBase64Url(encodedSignature);
  const signatureValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );

  if (!signatureValid) {
    return { ok: false, status: 401, reason: 'Access JWT signature is invalid' };
  }

  return { ok: true, payload };
}

async function resolveSigningKey(teamDomain: string, keyId: string | undefined): Promise<
  { ok: true; key: AccessJwk } | { ok: false; status: 401 | 503; reason: string }
> {
  const cached = jwksCache.get(teamDomain);
  if (cached !== undefined && cached.expiresAt > Date.now()) {
    const cachedKey = pickSigningKey(cached.keys, keyId);
    if (cachedKey !== undefined) {
      return { ok: true, key: cachedKey };
    }
    // Unknown `kid` on a warm cache: the team may have rotated keys, refetch once.
  }

  const fetched = await fetchJwks(teamDomain);
  if (!fetched.ok) {
    return fetched;
  }

  const key = pickSigningKey(fetched.keys, keyId);
  if (key === undefined) {
    return { ok: false, status: 401, reason: 'Access JWT signing key is not trusted' };
  }
  return { ok: true, key };
}

async function fetchJwks(teamDomain: string): Promise<
  { ok: true; keys: AccessJwk[] } | { ok: false; status: 503; reason: string }
> {
  let response: Response;
  try {
    response = await fetch(`https://${teamDomain}${JWKS_PATH}`, {
      headers: { Accept: 'application/json' },
    });
  } catch {
    return { ok: false, status: 503, reason: 'Unable to reach Cloudflare Access signing keys' };
  }

  if (!response.ok) {
    return {
      ok: false,
      status: 503,
      reason: `Cloudflare Access signing keys returned HTTP ${response.status}`,
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: 503, reason: 'Cloudflare Access signing keys were not valid JSON' };
  }

  if (typeof body !== 'object' || body === null || !Array.isArray((body as { keys?: unknown }).keys)) {
    return { ok: false, status: 503, reason: 'Cloudflare Access signing keys had an unexpected shape' };
  }

  const keys = ((body as { keys: unknown[] }).keys).filter(isAccessJwk);
  if (keys.length === 0) {
    return { ok: false, status: 503, reason: 'Cloudflare Access returned no usable signing keys' };
  }

  jwksCache.set(teamDomain, { keys, expiresAt: Date.now() + JWKS_TTL_MS });
  return { ok: true, keys };
}

function isAccessJwk(value: unknown): value is AccessJwk {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as AccessJwk;
  return candidate.kty === 'RSA' && typeof candidate.n === 'string' && typeof candidate.e === 'string';
}

function pickSigningKey(keys: readonly AccessJwk[], keyId: string | undefined): AccessJwk | undefined {
  if (keyId !== undefined) {
    return keys.find((key) => key.kid === keyId);
  }
  return keys[0];
}

/** Normalises `https://team.cloudflareaccess.com/` to `team.cloudflareaccess.com`. */
function normalizeTeamDomain(raw: string | undefined): string | null {
  if (raw === undefined) {
    return null;
  }
  const withoutScheme = raw.trim().replace(/^https?:\/\//i, '');
  const host = withoutScheme.split('/')[0]?.trim() ?? '';
  if (host.length === 0) {
    return null;
  }
  return host.replace(/\.$/, '');
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeBase64UrlText(value: string): string {
  return new TextDecoder().decode(decodeBase64Url(value));
}
