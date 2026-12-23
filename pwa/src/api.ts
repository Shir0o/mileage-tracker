export type TripCategory = 'unassigned' | 'business' | 'commuting' | 'personal';

export type ReviewStatus = 'unreviewed' | 'reviewed';

export type DistanceSource = 'gps_measured' | 'gap_routed' | 'manual' | 'imported';

export type TriggerSource = 'cdm_bt' | 'in_vehicle_bt_check' | 'gap_fill' | 'manual' | 'imported';

/**
 * Mirrors the D1 `trips` table defined in docs/designs/mileage-tracker.md.
 * Nullable columns are represented as `| null`.
 */
export interface Trip {
  id: string;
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
  category: TripCategory;
  purpose_note: string | null;
  review_status: ReviewStatus;
  distance_source: DistanceSource;
  trigger_source: TriggerSource;
  captured_at: string;
  reviewed_at: string | null;
  gap_dismissed_reason: string | null;
  gap_dismissed_prev_trip_id: string | null;
}

export interface ListTripsParams {
  review_status?: ReviewStatus;
  vehicle_name?: string;
  category?: TripCategory;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

export interface ListTripsResponse {
  trips: Trip[];
  next_cursor: string | null;
}

export interface UpdateTripPayload {
  category?: TripCategory;
  start_address?: string | null;
  end_address?: string | null;
  purpose_note?: string | null;
  review_status?: ReviewStatus;
  distance_miles?: number;
}

/** The review fields one bulk update may set on every selected trip. */
export interface BatchTripFields {
  category?: TripCategory;
  purpose_note?: string | null;
  review_status?: ReviewStatus;
}

/** A trip's review state from before a bulk update; sending it back is Undo. */
export interface TripReviewState {
  id: string;
  category: TripCategory;
  purpose_note: string | null;
  review_status: ReviewStatus;
  reviewed_at: string | null;
}

export interface BatchTripsResponse {
  updated: Trip[];
  /** What each updated trip looked like before, ready for `restoreTrips`. */
  previous: TripReviewState[];
}

/** A drive the phone missed, typed in by hand. */
export interface CreateTripPayload {
  vehicle_name: string;
  started_at: string;
  ended_at: string;
  distance_miles: number;
  start_address?: string | null;
  end_address?: string | null;
  category?: TripCategory;
  purpose_note?: string | null;
}

/**
 * Thrown when Cloudflare Access rejects the request (401/403) or answers with
 * an HTML login page instead of JSON.
 */
export class SessionExpiredError extends Error {
  constructor(message = 'Your session expired. Reload the page to sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

/**
 * A non-2xx answer. `code` and `detail` come from the server's
 * `{ error: { code, message } }` body when it has one; `message` keeps the
 * HTTP status for debugging.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly detail: string | null;

  constructor(status: number, message: string, code: string | null = null, detail: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export type FailureAction =
  | 'load'
  | 'loadMore'
  | 'save'
  | 'unreview'
  | 'bulk'
  | 'bulkUndo'
  | 'create'
  | 'delete'
  | 'export'
  | 'exportSummary';

const FAILURE_MESSAGES: Record<FailureAction, string> = {
  load: "Couldn't load your drives. Try again.",
  loadMore: "Couldn't load older drives. Try again.",
  save: "Couldn't save this drive. Your edits are still here, so try again.",
  unreview: "Couldn't mark this drive unreviewed. Try again.",
  bulk: "Couldn't update these drives. Nothing was changed, so try again.",
  bulkUndo: "Couldn't undo that. Nothing was changed, so try again.",
  create: "Couldn't add this drive. What you typed is still here, so try again.",
  delete: "Couldn't delete this drive. Try again.",
  export: "Couldn't download the CSV. Try again.",
  exportSummary: "Couldn't load this year's totals. You can still download the CSV.",
};

/**
 * One plain sentence per failed operation. The HTTP status and any server error
 * body stay on the thrown error for debugging; the owner can only act on the
 * operation that failed, so that is what the message names.
 */
export function describeFailure(action: FailureAction): string {
  return FAILURE_MESSAGES[action];
}

const SESSION_HTML_PATTERN = /^\s*<(?:!doctype|html)/i;

interface GuardedResponse {
  response: Response;
  body: string;
}

/**
 * Runs a request through the Cloudflare Access guards (redirect, status, and
 * HTML-login sniffing) and returns the raw body so callers can parse JSON, CSV,
 * or anything else without re-implementing the session checks.
 */
async function requestGuarded(url: string, init: RequestInit = {}): Promise<GuardedResponse> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      redirect: 'manual',
      ...init,
      headers,
    });
  } catch (error) {
    throw new Error(
      error instanceof Error ? error.message : 'Unable to reach the mileage tracker.',
      { cause: error },
    );
  }

  if (
    response.type === 'opaqueredirect' ||
    response.status === 0 ||
    response.status === 401 ||
    response.status === 403
  ) {
    throw new SessionExpiredError();
  }

  if (response.status >= 300 && response.status < 400) {
    // A redirect to the Cloudflare Access login page.
    throw new SessionExpiredError();
  }

  const contentType = response.headers.get('content-type') ?? '';
  const body = await response.text();
  if (contentType.toLowerCase().includes('text/html') || SESSION_HTML_PATTERN.test(body)) {
    throw new SessionExpiredError();
  }

  if (!response.ok) {
    // Diagnostic only. The UI turns failures into plain sentences through
    // `describeFailure`, so this status string is never shown to the owner.
    let message = `Request failed (${response.status})`;
    let code: string | null = null;
    let detail: string | null = null;
    try {
      const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
      const error = parsed.error ?? parsed.message;
      if (typeof error === 'string' && error.trim() !== '') {
        message = error;
      } else if (typeof error === 'object' && error !== null) {
        const nested = error as { code?: unknown; message?: unknown };
        code = typeof nested.code === 'string' ? nested.code : null;
        detail = typeof nested.message === 'string' && nested.message.trim() !== '' ? nested.message : null;
      }
    } catch {
      // Keep the generic status message when the error body is not JSON.
    }
    throw new ApiError(response.status, message, code, detail);
  }

  return { response, body };
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const { body } = await requestGuarded(url, init);

  if (body === '') {
    return undefined as T;
  }

  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error('The server returned an unexpected response.');
  }
}

export async function listTrips(params: ListTripsParams = {}): Promise<ListTripsResponse> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }

  const query = search.toString();
  return requestJson<ListTripsResponse>(`/api/trips${query ? `?${query}` : ''}`);
}

export async function updateTrip(id: string, payload: UpdateTripPayload): Promise<Trip> {
  const result = await requestJson<Trip | { trip: Trip }>(
    `/api/trips/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );

  if (typeof result === 'object' && result !== null && 'trip' in result) {
    return result.trip;
  }

  return result;
}

/** Applies the same review fields to up to 200 trips, all or nothing. */
export async function batchUpdateTrips(
  ids: string[],
  fields: BatchTripFields,
): Promise<BatchTripsResponse> {
  return requestJson<BatchTripsResponse>('/api/trips/batch', {
    method: 'PATCH',
    body: JSON.stringify({ ids, fields }),
  });
}

/** Puts trips back to the review state `batchUpdateTrips` reported as `previous`. */
export async function restoreTrips(previous: TripReviewState[]): Promise<Trip[]> {
  const result = await requestJson<BatchTripsResponse>('/api/trips/batch', {
    method: 'PATCH',
    body: JSON.stringify({ restore: previous }),
  });
  return result.updated;
}

export async function createTrip(payload: CreateTripPayload): Promise<Trip> {
  const result = await requestJson<{ trip: Trip }>('/api/trips', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.trip;
}

export async function deleteTrip(id: string): Promise<void> {
  await requestJson<unknown>(`/api/trips/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** A category a saved place can suggest for drives that end there. */
export type PlaceCategory = 'business' | 'commuting' | 'personal';

/** One more spot of a place, such as a second parking lot. */
export interface PlacePin {
  id: string;
  lat: number;
  lng: number;
  radius_m: number;
}

/**
 * A place the owner named; trip stops within `radius_m` of its pin, or of any
 * of its `extra_pins`, show its name.
 */
export interface Place {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  address: string | null;
  suggested_category: PlaceCategory | null;
  created_at: string;
  updated_at: string;
  /** Older servers leave this out. */
  extra_pins?: PlacePin[];
}

/** Every spot of a place: its own pin first, then its extra pins. */
export function placeSpots(place: Place): { lat: number; lng: number; radius_m: number }[] {
  return [
    { lat: place.lat, lng: place.lng, radius_m: place.radius_m },
    ...(place.extra_pins ?? []).map(({ lat, lng, radius_m }) => ({ lat, lng, radius_m })),
  ];
}

export interface CreatePlacePayload {
  name: string;
  lat: number;
  lng: number;
  radius_m?: number;
  address?: string | null;
  suggested_category?: PlaceCategory | null;
}

export interface UpdatePlacePayload {
  name?: string;
  radius_m?: number;
  address?: string | null;
  suggested_category?: PlaceCategory | null;
}

export async function listPlaces(): Promise<Place[]> {
  const result = await requestJson<{ places?: Place[] }>('/api/places');
  return result?.places ?? [];
}

export async function createPlace(payload: CreatePlacePayload): Promise<Place> {
  return requestJson<Place>('/api/places', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updatePlace(id: string, payload: UpdatePlacePayload): Promise<Place> {
  return requestJson<Place>(`/api/places/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

/** A spot many drives start or end at that no saved place covers yet. */
export interface PlaceSuggestion {
  key: string;
  lat: number;
  lng: number;
  /** Stops within this many metres of the centre belong to the spot. */
  radius_m: number;
  drive_count: number;
  unreviewed_count: number;
  last_at: string;
  /** The address those drives use most. */
  address: string | null;
  /** Other spellings the drives used, most used first. */
  other_addresses: string[];
  /** The saved place with the same address, to add this spot to; older servers leave it out. */
  place_id?: string | null;
  place_name?: string | null;
}

export async function listPlaceSuggestions(): Promise<PlaceSuggestion[]> {
  const result = await requestJson<{ suggestions?: PlaceSuggestion[] }>('/api/places/suggestions');
  return result?.suggestions ?? [];
}

/** Never suggest the spot at this point again. */
export async function dismissPlaceSuggestion(lat: number, lng: number): Promise<void> {
  await requestJson<unknown>('/api/places/suggestions/dismiss', {
    method: 'POST',
    body: JSON.stringify({ lat, lng }),
  });
}

export async function deletePlace(id: string): Promise<void> {
  await requestJson<unknown>(`/api/places/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Adds a spot to a place; returns the place with its spots. */
export async function addPlacePin(
  id: string,
  pin: { lat: number; lng: number; radius_m?: number },
): Promise<Place> {
  return requestJson<Place>(`/api/places/${encodeURIComponent(id)}/pins`, {
    method: 'POST',
    body: JSON.stringify(pin),
  });
}

export async function deletePlacePin(id: string, pinId: string): Promise<void> {
  await requestJson<unknown>(`/api/places/${encodeURIComponent(id)}/pins/${encodeURIComponent(pinId)}`, {
    method: 'DELETE',
  });
}

export function getExportCsvUrl(year: number): string {
  return `/api/export.csv?year=${encodeURIComponent(String(year))}`;
}

export function getExportCsvFilename(year: number): string {
  return `mileage-${year}.csv`;
}

export interface ExportCsvResult {
  blob: Blob;
  /** `X-Trip-Count` from the backend, or `null` when the header is missing. */
  tripCount: number | null;
}

/**
 * Fetches the tax CSV through the same session guards as the JSON endpoints, so
 * an expired Cloudflare Access session raises `SessionExpiredError` instead of
 * saving a login page with a `.csv` name.
 */
export async function fetchExportCsv(year: number): Promise<ExportCsvResult> {
  const { response, body } = await requestGuarded(getExportCsvUrl(year), {
    headers: { Accept: 'text/csv' },
  });

  const header = response.headers.get('X-Trip-Count');
  const parsed = header === null ? Number.NaN : Number.parseInt(header, 10);

  return {
    blob: new Blob([body], { type: 'text/csv;charset=utf-8' }),
    tripCount: Number.isFinite(parsed) ? parsed : null,
  };
}

export interface MileageTally {
  trips: number;
  miles: number;
}

export interface ExportYearSummary {
  year: number;
  /** What the CSV for this year holds. */
  reviewed: MileageTally & { by_category: Record<TripCategory, MileageTally> };
  /** What the CSV for this year leaves out until it is reviewed. */
  unreviewed: MileageTally;
}

export async function fetchExportSummary(): Promise<ExportYearSummary[]> {
  const result = await requestJson<{ years?: ExportYearSummary[] }>('/api/export/summary');
  return result?.years ?? [];
}

/** One entry from the owner's Tempo time log, synced from Google Drive. */
export interface TempoRecord {
  /** Tempo activity name; drives are usually "Commute". */
  activity: string;
  /** UTC ISO instant. */
  started_at: string;
  /** UTC ISO instant. */
  ended_at: string;
  /** What the owner wrote for this entry; the purpose-note suggestion. */
  comment: string | null;
  categories: string | null;
}

export interface TempoStatus {
  /** True only for the owner, when the Worker has Google Drive secrets. */
  configured: boolean;
  /** Last successful sync, or `null` if none. */
  synced_at: string | null;
  record_count: number;
  latest_ended_at: string | null;
  /** Why the latest attempt failed; `null` after a successful sync. */
  last_error: string | null;
  last_attempt_at: string | null;
}

export interface ListTempoRecordsResponse {
  records: TempoRecord[];
  /** True when more than 2000 records overlap the range and the rest were left out. */
  truncated: boolean;
}

export async function fetchTempoStatus(): Promise<TempoStatus> {
  return requestJson<TempoStatus>('/api/tempo/status');
}

/** Reads the Tempo log from Google Drive now; resolves to the new status. */
export async function syncTempo(): Promise<TempoStatus> {
  return requestJson<TempoStatus>('/api/tempo/sync', { method: 'POST' });
}

/** Removes the stored Tempo records and sync state; resolves to the reset status. */
export async function deleteTempoRecords(): Promise<TempoStatus> {
  return requestJson<TempoStatus>('/api/tempo/records', { method: 'DELETE' });
}

/**
 * Tempo records overlapping `[from, to]`, oldest first. Bounds are ISO dates or
 * timestamps at most 62 days apart.
 */
export async function listTempoRecords(from: string, to: string): Promise<TempoRecord[]> {
  const search = new URLSearchParams({ from, to });
  const result = await requestJson<ListTempoRecordsResponse>(`/api/tempo/records?${search.toString()}`);
  return result?.records ?? [];
}
