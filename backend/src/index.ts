/**
 * Cloudflare Worker entrypoint for the mileage tracker.
 *
 * Route map (Phase 1):
 *   PUT   /api/ingest/trips/:id   Android uploads (bearer token)
 *   GET   /api/trips              Review queue + history (Cloudflare Access)
 *   PATCH /api/trips/:id          Manual review updates (Cloudflare Access)
 *   GET   /api/export.csv         Tax-year CSV export (Cloudflare Access)
 *   GET   /api/export/summary     Per-year export ledger (Cloudflare Access)
 *   *                             Static PWA assets via the ASSETS binding
 *
 * `/mcp`, `/token`, `/register`, `/authorize`, and `/.well-known/*` are reserved
 * for the Phase 3 read-only MCP server and intentionally never fall through to
 * the single-page-app fallback.
 */

import { requireAccessAuth, requireIngestAuth } from './auth';
import { apiError, methodNotAllowed } from './lib/http';
import { handleExportCsv, handleExportSummary } from './routes/exportImport';
import { handleIngestTrip } from './routes/ingest';
import { handleListTrips, handlePatchTrip } from './routes/trips';
import type { Env } from './types';

const INGEST_TRIP_PATH = /^\/api\/ingest\/trips\/([^/]+)$/;
const TRIP_PATH = /^\/api\/trips\/([^/]+)$/;
const RESERVED_PHASE_3_PATHS = new Set(['/mcp', '/token', '/register', '/authorize']);

const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await routeRequest(request, env);
    } catch (error) {
      console.error('Unhandled error while serving request', error);
      return apiError(500, 'internal_error', 'Unexpected server error');
    }
  },
};

export default worker;

async function routeRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  const ingestMatch = INGEST_TRIP_PATH.exec(pathname);
  if (ingestMatch !== null) {
    if (request.method !== 'PUT') {
      return methodNotAllowed(['PUT']);
    }
    const unauthorized = requireIngestAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    const id = decodePathSegment(ingestMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    return handleIngestTrip(request, env, id);
  }

  if (pathname.startsWith('/api/ingest/')) {
    return apiError(404, 'not_found', 'Not found');
  }

  if (pathname === '/api/trips') {
    const unauthorized = await requireAccessAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleListTrips(request, env);
  }

  const tripMatch = TRIP_PATH.exec(pathname);
  if (tripMatch !== null) {
    const unauthorized = await requireAccessAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    if (request.method !== 'PATCH') {
      return methodNotAllowed(['PATCH']);
    }
    const id = decodePathSegment(tripMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    return handlePatchTrip(request, env, id);
  }

  if (pathname === '/api/export.csv') {
    const unauthorized = await requireAccessAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleExportCsv(request, env);
  }

  if (pathname === '/api/export/summary') {
    const unauthorized = await requireAccessAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleExportSummary(env);
  }

  if (pathname.startsWith('/api/')) {
    return apiError(404, 'not_found', 'Not found');
  }

  if (RESERVED_PHASE_3_PATHS.has(pathname) || pathname.startsWith('/.well-known/')) {
    return apiError(404, 'not_implemented', 'This endpoint is reserved for Phase 3');
  }

  if (env.ASSETS !== undefined) {
    return env.ASSETS.fetch(request);
  }
  return apiError(404, 'not_found', 'Not found');
}

/**
 * Decodes a path segment, returning a 400 response instead of throwing on
 * malformed percent-encoding.
 */
function decodePathSegment(segment: string | undefined): string | Response {
  if (segment === undefined) {
    return apiError(400, 'invalid_id', 'Missing trip id');
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    return apiError(400, 'invalid_id', 'Trip id is not valid URL encoding');
  }
}
