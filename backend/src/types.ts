/**
 * Shared types and domain constants for the mileage tracker Worker.
 *
 * D1 stores one row per trip; the Android capture app uploads rows through
 * `PUT /api/ingest/trips/:id` and the PWA reads/updates them through `/api/*`.
 */

export interface Env {
  /** D1 database binding (see `d1_databases` in wrangler.jsonc). */
  DB: D1Database;
  /** Static assets binding for the built PWA (`../pwa/dist`). */
  ASSETS?: Fetcher;
  /** Cloudflare Access team domain, e.g. `my-team.cloudflareaccess.com`. */
  CF_ACCESS_TEAM_DOMAIN: string;
  /** Cloudflare Access application audience (AUD) tag. */
  CF_ACCESS_AUD: string;
  /** Minimum distance (metres) between trips that raises a gap alert. Phase 2. */
  GAP_THRESHOLD_METERS: string;
  /** Set to "true" only for local development to skip Access JWT verification. */
  ALLOW_DEV_AUTH_BYPASS: string;
  /** Secret: scoped bearer token used by the Android capture app. */
  INGEST_TOKEN?: string;
}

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
  vehicle_name: string;
  started_at: string;
  ended_at: string;
  start_lat: number;
  start_lng: number;
  end_lat: number;
  end_lng: number;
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
