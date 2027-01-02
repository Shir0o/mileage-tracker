/**
 * Shared types and domain constants for the mileage tracker Worker.
 *
 * D1 stores one row per trip; the Android capture app uploads rows through
 * `PUT /api/ingest/trips/:id` and the PWA reads/updates them through `/api/*`.
 */

import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  /** D1 database binding (see `d1_databases` in wrangler.jsonc). */
  DB: D1Database;
  /** Static assets binding for the built PWA (`../pwa/dist`). */
  ASSETS?: Fetcher;
  /**
   * Secret: Cloudflare Access team domain, e.g. `my-team.cloudflareaccess.com`.
   * Kept out of `wrangler.jsonc` because the team name can identify the owner.
   */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access application audience (AUD) tag. */
  CF_ACCESS_AUD: string;
  /** Minimum distance (metres) between trips that raises a gap alert. Phase 2. */
  GAP_THRESHOLD_METERS: string;
  /** Set to "true" only for local development to skip Access JWT verification. */
  ALLOW_DEV_AUTH_BYPASS: string;
  /**
   * Secret: the one email address allowed through Cloudflare Access. Requests
   * whose Access JWT carries any other email, or none, get 403; when unset,
   * every Access-protected request gets 403.
   */
  OWNER_EMAIL?: string;
  /**
   * Secret: key for the HMAC-SHA-256 tenant ids derived from non-owner
   * Cloudflare Access emails. Required for non-owner sign-ins; when unset or
   * blank those requests fail closed with 503.
   */
  TENANT_HASH_KEY?: string;
  /** Secret: scoped bearer token used by the Android capture app. */
  INGEST_TOKEN?: string;
  /** Secret: Google OAuth client id used for the Drive refresh token. */
  GDRIVE_CLIENT_ID?: string;
  /** Secret: Google OAuth client secret. */
  GDRIVE_CLIENT_SECRET?: string;
  /**
   * Secret: the owner's Google OAuth refresh token. Needs the `drive.readonly`
   * scope to read the Tempo CSV (another app's file). Unset = Tempo sync off.
   */
  GDRIVE_REFRESH_TOKEN?: string;
  /** IANA zone the Tempo CSV's wall-clock times are in. Default America/Los_Angeles. */
  TEMPO_TIME_ZONE?: string;
  /** KV namespace backing the MCP OAuth provider (clients, grants, tokens). */
  OAUTH_KV: KVNamespace;
  /** Injected by `@cloudflare/workers-oauth-provider` before the default handler runs. */
  OAUTH_PROVIDER?: OAuthHelpers;
}

export const OWNER_TENANT_ID = 'owner';

export const CATEGORIES = ['unassigned', 'business', 'commuting', 'personal'] as const;
export type Category = (typeof CATEGORIES)[number];

export const REVIEW_STATUSES = ['unreviewed', 'reviewed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const DISTANCE_SOURCES = ['gps_measured', 'gap_routed', 'manual', 'imported'] as const;
export type DistanceSource = (typeof DISTANCE_SOURCES)[number];

export const TRIGGER_SOURCES = ['cdm_bt', 'in_vehicle_bt_check', 'gap_fill', 'manual', 'imported'] as const;
export type TriggerSource = (typeof TRIGGER_SOURCES)[number];

/** Shape of a row in the `trips` table. */
export interface TripRow {
  id: string;
  /** Tenant that owns this trip; legacy rows use OWNER_TENANT_ID. */
  owner_id: string;
  vehicle_name: string;
  started_at: string;
  ended_at: string;
  start_lat: number | null;
  start_lng: number | null;
  end_lat: number | null;
  end_lng: number | null;
  start_address: string | null;
  end_address: string | null;
  distance_miles: number;
  encoded_polyline: string | null;
  category: Category;
  purpose_note: string | null;
  review_status: ReviewStatus;
  distance_source: DistanceSource;
  trigger_source: TriggerSource;
  captured_at: string;
  reviewed_at: string | null;
  gap_dismissed_reason: string | null;
  gap_dismissed_prev_trip_id: string | null;
}
