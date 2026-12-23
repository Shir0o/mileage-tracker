/**
 * Cloudflare Worker entrypoint for the mileage tracker.
 *
 * Route map:
 *   PUT   /api/ingest/trips/:id   Android uploads (bearer token)
 *   PUT   /api/ingest/trips/:id/route  Add a missing route to an uploaded trip (bearer token)
 *   GET   /api/trips              Review queue + history (Cloudflare Access)
 *   POST  /api/trips              Add a missed trip by hand (Cloudflare Access)
 *   PATCH /api/trips/batch        Bulk review of up to 200 trips, or Undo (Cloudflare Access)
 *   PATCH /api/trips/:id          Manual review updates (Cloudflare Access)
 *   DELETE /api/trips/:id         Remove a trip (Cloudflare Access)
 *   GET   /api/export.csv         Tax-year CSV export (Cloudflare Access)
 *   GET   /api/export/summary     Per-year export ledger (Cloudflare Access)
 *   GET|POST /api/places          Saved place labels (Cloudflare Access)
 *   PATCH|DELETE /api/places/:id  Edit or remove a saved place (Cloudflare Access)
 *   POST /api/places/:id/pins     Add a spot to a saved place (Cloudflare Access)
 *   DELETE /api/places/:id/pins/:pinId  Remove a place's extra spot (Cloudflare Access)
 *   GET /api/places/suggestions   Places to save, from the owner's drives (Cloudflare Access)
 *   POST /api/places/suggestions/dismiss  Never suggest a spot again (Cloudflare Access)
 *   GET /api/ingest/review-summary  Counts for the phone's daily reminder (bearer token)
 *   GET   /api/tempo/status       Tempo (Google Drive) sync state (Cloudflare Access)
 *   POST  /api/tempo/sync         Sync the Tempo log from Google Drive now (Cloudflare Access, owner)
 *   GET   /api/tempo/records      Tempo records overlapping ?from&to (Cloudflare Access)
 *   DELETE /api/tempo/records     Remove the owner's stored Tempo records (Cloudflare Access, owner)
 *   GET|POST /authorize           MCP consent page (Cloudflare Access)
 *   POST  /mcp                    Read-only MCP server (OAuth bearer token)
 *   /token, /register, /.well-known/oauth-*   Served by the OAuth provider
 *   *                             Static PWA assets via the ASSETS binding
 *
 * `@cloudflare/workers-oauth-provider` wraps the whole Worker: it answers the
 * OAuth endpoints, checks tokens on `/mcp`, and hands every other request to
 * `appHandler` below.
 *
 * The `scheduled` handler (cron in wrangler.jsonc) syncs the owner's Tempo
 * log from Google Drive every six hours; it skips when the Drive secrets are
 * not set.
 */

import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { authenticateAccess, requireIngestAuth } from './auth';
import { MCP_SCOPES, handleAuthorize } from './mcp/authorize';
import { mcpHandler } from './mcp/server';
import { apiError, methodNotAllowed } from './lib/http';
import { handleExportCsv, handleExportSummary } from './routes/exportImport';
import { handleIngestTrip, handleIngestTripRoute } from './routes/ingest';
import {
  handleCreatePin,
  handleCreatePlace,
  handleDeletePin,
  handleDeletePlace,
  handleListPlaces,
  handlePatchPlace,
} from './routes/places';
import { handleDismissPlaceSuggestion, handleListPlaceSuggestions, handleReviewSummary } from './routes/spots';
import {
  handleDeleteTempoRecords,
  handleListTempoRecords,
  handleTempoStatus,
  handleTempoSync,
} from './routes/tempo';
import {
  handleBatchPatchTrips,
  handleCreateTrip,
  handleDeleteTrip,
  handleListTrips,
  handlePatchTrip,
} from './routes/trips';
import { runScheduledTempoSync } from './tempo/sync';
import type { Env } from './types';

const INGEST_TRIP_PATH = /^\/api\/ingest\/trips\/([^/]+)(\/route)?$/;
const TRIP_BATCH_PATH = '/api/trips/batch';
const TRIP_PATH = /^\/api\/trips\/([^/]+)$/;
const PLACE_PATH = /^\/api\/places\/([^/]+)$/;
const PLACE_PINS_PATH = /^\/api\/places\/([^/]+)\/pins$/;
const PLACE_PIN_PATH = /^\/api\/places\/([^/]+)\/pins\/([^/]+)$/;
const TEMPO_PATHS = new Set(['/api/tempo/status', '/api/tempo/sync', '/api/tempo/records']);
/** Paths the OAuth provider owns; never let them fall through to the SPA. */
const OAUTH_PATHS = new Set(['/mcp', '/token', '/register']);

const appHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await routeRequest(request, env);
    } catch (error) {
      console.error('Unhandled error while serving request', error);
      return apiError(500, 'internal_error', 'Unexpected server error');
    }
  },
};

/**
 * The OAuth provider needs the MCP endpoint's absolute URL as its resource
 * identifier, and the Worker can be reached on workers.dev or a custom domain,
 * so build one provider per origin the first time that origin is seen.
 */
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (provider === undefined) {
    provider = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler,
      defaultHandler: appHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      scopesSupported: [...MCP_SCOPES],
      requiredScopes: [...MCP_SCOPES],
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: 'Mileage Tracker' },
    });
    providers.set(origin, provider);
  }
  return provider;
}

const worker: ExportedHandler<Env> = {
  fetch(request, env, ctx) {
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledTempoSync(env));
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
    return ingestMatch[2] === undefined
      ? handleIngestTrip(request, env, id)
      : handleIngestTripRoute(request, env, id);
  }

  if (pathname === '/api/ingest/review-summary') {
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    const unauthorized = requireIngestAuth(request, env);
    if (unauthorized !== null) {
      return unauthorized;
    }
    return handleReviewSummary(env);
  }

  if (pathname.startsWith('/api/ingest/')) {
    return apiError(404, 'not_found', 'Not found');
  }

  if (pathname === '/api/trips') {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method === 'POST') {
      return handleCreateTrip(request, env, auth.tenantId);
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET', 'POST']);
    }
    return handleListTrips(request, env, auth.tenantId);
  }

  // Before the `:id` route, which would otherwise read "batch" as a trip id.
  if (pathname === TRIP_BATCH_PATH) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'PATCH') {
      return methodNotAllowed(['PATCH']);
    }
    return handleBatchPatchTrips(request, env, auth.tenantId);
  }

  const tripMatch = TRIP_PATH.exec(pathname);
  if (tripMatch !== null) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'PATCH' && request.method !== 'DELETE') {
      return methodNotAllowed(['PATCH', 'DELETE']);
    }
    const id = decodePathSegment(tripMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    return request.method === 'DELETE'
      ? handleDeleteTrip(env, id, auth.tenantId)
      : handlePatchTrip(request, env, id, auth.tenantId);
  }

  if (pathname === '/api/export.csv') {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleExportCsv(request, env, auth.tenantId);
  }

  if (pathname === '/api/export/summary') {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleExportSummary(env, auth.tenantId);
  }

  if (pathname === '/api/places') {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method === 'POST') {
      return handleCreatePlace(request, env, auth.tenantId);
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET', 'POST']);
    }
    return handleListPlaces(env, auth.tenantId);
  }

  // Before the `:id` route, which would otherwise read "suggestions" as a place id.
  if (pathname === '/api/places/suggestions' || pathname === '/api/places/suggestions/dismiss') {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (pathname === '/api/places/suggestions') {
      if (request.method !== 'GET') {
        return methodNotAllowed(['GET']);
      }
      return handleListPlaceSuggestions(env, auth.tenantId);
    }
    if (request.method !== 'POST') {
      return methodNotAllowed(['POST']);
    }
    return handleDismissPlaceSuggestion(request, env, auth.tenantId);
  }

  const pinsMatch = PLACE_PINS_PATH.exec(pathname);
  if (pinsMatch !== null) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'POST') {
      return methodNotAllowed(['POST']);
    }
    const id = decodePathSegment(pinsMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    return handleCreatePin(request, env, id, auth.tenantId);
  }

  const pinMatch = PLACE_PIN_PATH.exec(pathname);
  if (pinMatch !== null) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'DELETE') {
      return methodNotAllowed(['DELETE']);
    }
    const id = decodePathSegment(pinMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    const pinId = decodePathSegment(pinMatch[2]);
    if (typeof pinId !== 'string') {
      return pinId;
    }
    return handleDeletePin(env, id, pinId, auth.tenantId);
  }

  const placeMatch = PLACE_PATH.exec(pathname);
  if (placeMatch !== null) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (request.method !== 'PATCH' && request.method !== 'DELETE') {
      return methodNotAllowed(['PATCH', 'DELETE']);
    }
    const id = decodePathSegment(placeMatch[1]);
    if (typeof id !== 'string') {
      return id;
    }
    return request.method === 'DELETE'
      ? handleDeletePlace(env, id, auth.tenantId)
      : handlePatchPlace(request, env, id, auth.tenantId);
  }

  if (TEMPO_PATHS.has(pathname)) {
    const auth = await authenticateAccess(request, env);
    if (auth instanceof Response) {
      return auth;
    }
    if (pathname === '/api/tempo/sync') {
      if (request.method !== 'POST') {
        return methodNotAllowed(['POST']);
      }
      return handleTempoSync(env, auth.tenantId);
    }
    if (pathname === '/api/tempo/records') {
      if (request.method === 'DELETE') {
        return handleDeleteTempoRecords(env, auth.tenantId);
      }
      if (request.method !== 'GET') {
        return methodNotAllowed(['GET', 'DELETE']);
      }
      return handleListTempoRecords(request, env, auth.tenantId);
    }
    if (request.method !== 'GET') {
      return methodNotAllowed(['GET']);
    }
    return handleTempoStatus(env, auth.tenantId);
  }

  if (pathname.startsWith('/api/')) {
    return apiError(404, 'not_found', 'Not found');
  }

  if (pathname === '/authorize') {
    return handleAuthorize(request, env);
  }

  if (OAUTH_PATHS.has(pathname) || pathname.startsWith('/.well-known/')) {
    return apiError(404, 'not_found', 'Not found');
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
