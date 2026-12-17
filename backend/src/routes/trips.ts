/**
 * PWA review endpoints.
 *
 * `GET /api/trips` is cursor-paginated newest-first on `(started_at, id)` so the
 * queue stays stable while trips are being reviewed. `PATCH /api/trips/:id`
 * records the human review: category, notes, editable addresses, and the
 * transition to `reviewed` with an audit `reviewed_at` timestamp.
 * `PATCH /api/trips/batch` applies one set of review fields to up to 200 trips
 * at once (or restores earlier values, for Undo), all-or-nothing.
 */

import { z } from 'zod';
import { apiError, json, readJsonBody } from '../lib/http';
import { decodeCursor, encodeCursor, normalizeInstant } from '../lib/query';
import {
  categorySchema,
  formatZodIssues,
  isoDateTimeSchema,
  reviewStatusSchema,
} from '../lib/schemas';
import type { Env, TripRow } from '../types';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_ID_LENGTH = 128;
/** Most trips one batch request may touch. Matches the review page size. */
export const MAX_BATCH_IDS = 200;
/** D1 allows 100 bound parameters per statement; ids per statement stay under that. */
const ID_CHUNK_SIZE = 90;

const listTripsQuerySchema = z.object({
  review_status: reviewStatusSchema.optional(),
  vehicle_name: z.string().trim().min(1).max(120).optional(),
  category: categorySchema.optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z.string().trim().min(1).optional(),
});

const patchTripSchema = z
  .object({
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    review_status: reviewStatusSchema.optional(),
    distance_miles: z.number().finite().min(0).max(100_000).optional(),
  })
  .strict();

const createTripSchema = z
  .object({
    vehicle_name: z.string().trim().min(1).max(120),
    started_at: isoDateTimeSchema,
    ended_at: isoDateTimeSchema,
    distance_miles: z.number().finite().min(0).max(100_000),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Date.parse(value.ended_at) < Date.parse(value.started_at)) {
      context.addIssue({
        code: 'custom',
        path: ['ended_at'],
        message: 'ended_at must be at or after started_at',
      });
    }
  });

type PatchTripInput = z.infer<typeof patchTripSchema>;

const batchIdSchema = z.string().trim().min(1).max(MAX_ID_LENGTH);

/** The review fields a batch may set; addresses and distance stay per-trip edits. */
const batchFieldsSchema = z
  .object({
    category: categorySchema.optional(),
    purpose_note: z
      .string()
      .trim()
      .max(2_000)
      .nullish()
      .transform((note) => (note === '' ? null : note)),
    review_status: reviewStatusSchema.optional(),
  })
  .strict()
  .refine((fields) => Object.values(fields).some((value) => value !== undefined), {
    message: 'Provide at least one field to update',
  });

/** One trip's review state, as captured before a batch and as sent back to restore it. */
const batchRestoreEntrySchema = z
  .object({
    id: batchIdSchema,
    category: categorySchema,
    purpose_note: z.string().max(2_000).nullable(),
    review_status: reviewStatusSchema,
    reviewed_at: isoDateTimeSchema.nullable(),
  })
  .strict()
  .refine((entry) => entry.review_status === 'reviewed' || entry.reviewed_at === null, {
    path: ['reviewed_at'],
    message: 'reviewed_at must be null for an unreviewed trip',
  });

const batchTripsSchema = z.union([
  z
    .object({
      ids: z.array(batchIdSchema).min(1).max(MAX_BATCH_IDS),
      fields: batchFieldsSchema,
    })
    .strict(),
  z
    .object({
      restore: z.array(batchRestoreEntrySchema).min(1).max(MAX_BATCH_IDS),
    })
    .strict(),
]);

export type BatchRestoreEntry = z.infer<typeof batchRestoreEntrySchema>;

export async function handleListTrips(request: Request, env: Env, tenantId: string): Promise<Response> {
  const url = new URL(request.url);
  const parsedQuery = listTripsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsedQuery.success) {
    return apiError(400, 'validation_error', 'Invalid trip query parameters', {
      issues: formatZodIssues(parsedQuery.error),
    });
  }

  const query = parsedQuery.data;
  const conditions: string[] = ['owner_id = ?'];
  const bindings: (string | number)[] = [tenantId];

  if (query.review_status !== undefined) {
    conditions.push('review_status = ?');
    bindings.push(query.review_status);
  }
  if (query.vehicle_name !== undefined) {
    conditions.push('vehicle_name = ?');
    bindings.push(query.vehicle_name);
  }
  if (query.category !== undefined) {
    conditions.push('category = ?');
    bindings.push(query.category);
  }

  if (query.from !== undefined) {
    const from = normalizeInstant(query.from, 'start');
    if (from === null) {
      return apiError(400, 'validation_error', '`from` must be an ISO 8601 date or timestamp', {
        issues: [{ path: 'from', message: 'Invalid date' }],
      });
    }
    conditions.push('started_at >= ?');
    bindings.push(from);
  }

  if (query.to !== undefined) {
    const to = normalizeInstant(query.to, 'end');
    if (to === null) {
      return apiError(400, 'validation_error', '`to` must be an ISO 8601 date or timestamp', {
        issues: [{ path: 'to', message: 'Invalid date' }],
      });
    }
    conditions.push('started_at <= ?');
    bindings.push(to);
  }

  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor);
    if (cursor === null) {
      return apiError(400, 'invalid_cursor', 'The pagination cursor is malformed');
    }
    conditions.push('(started_at < ? OR (started_at = ? AND id < ?))');
    bindings.push(cursor.started_at, cursor.started_at, cursor.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `SELECT * FROM trips ${whereClause} ORDER BY started_at DESC, id DESC LIMIT ?`;

  const result = await env.DB.prepare(sql)
    .bind(...bindings, query.limit + 1)
    .all<TripRow>();

  const rows = result.results ?? [];
  const hasMore = rows.length > query.limit;
  const trips = hasMore ? rows.slice(0, query.limit) : rows;
  const lastTrip = trips[trips.length - 1];
  const nextCursor =
    hasMore && lastTrip !== undefined
      ? encodeCursor({ started_at: lastTrip.started_at, id: lastTrip.id })
      : null;

  return json({ trips, next_cursor: nextCursor });
}

export async function handlePatchTrip(
  request: Request,
  env: Env,
  rawId: string,
  tenantId: string,
): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }

  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = patchTripSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Trip update failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const patch = parsed.data;
  if (Object.keys(patch).length === 0) {
    return apiError(400, 'empty_patch', 'Provide at least one field to update');
  }

  const existing = await findTrip(env, id, tenantId);
  if (existing === null) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }

  const { assignments, values } = buildUpdateAssignments(patch);
  await env.DB.prepare(`UPDATE trips SET ${assignments.join(', ')} WHERE id = ? AND owner_id = ?`)
    .bind(...values, id, tenantId)
    .run();

  const updated = await findTrip(env, id, tenantId);
  if (updated === null) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }
  return json({ trip: updated });
}

/**
 * `PATCH /api/trips/batch` updates up to 200 trips in one request.
 *
 * Body is either `{ ids, fields }` (set `category`, `purpose_note` and/or
 * `review_status` on every id) or `{ restore }` (put each listed trip back to
 * the given review state, which is what Undo sends).
 *
 * The write is all-or-nothing: unknown ids fail the whole request with a 404
 * naming them before anything is written, and the writes themselves run in one
 * D1 batch, which is a single transaction. The response carries the updated
 * rows and `previous`, each trip's review state from before the write, ready
 * to send back as `{ restore: previous }`.
 */
export async function handleBatchPatchTrips(
  request: Request,
  env: Env,
  tenantId: string,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = batchTripsSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Batch update failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const input = parsed.data;
  const ids = 'restore' in input ? input.restore.map((entry) => entry.id) : input.ids;
  if (new Set(ids).size !== ids.length) {
    return apiError(400, 'validation_error', 'Batch update failed validation', {
      issues: [{ path: 'restore' in input ? 'restore' : 'ids', message: 'Trip ids must be unique' }],
    });
  }

  const existing = await selectTripsByIds(env, ids, tenantId);
  const found = new Set(existing.map((trip) => trip.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    return apiError(404, 'trip_not_found', `${missing.length} trip(s) not found; nothing was changed`, {
      missing_ids: missing,
    });
  }

  const previous = existing.map(reviewState);
  const writes =
    'restore' in input
      ? buildRestoreStatements(env, input.restore, tenantId)
      : buildBatchStatements(env, input.ids, input.fields, tenantId);
  const results = await env.DB.batch<TripRow>([...writes, ...selectStatements(env, ids, tenantId)]);
  const updated = results.slice(writes.length).flatMap((result) => result.results ?? []);
  updated.sort(newestFirst);

  return json({ updated, previous });
}

/** The fields a batch can change, which is all Undo needs to put back. */
function reviewState(trip: TripRow): BatchRestoreEntry {
  return {
    id: trip.id,
    category: trip.category,
    purpose_note: trip.purpose_note,
    review_status: trip.review_status,
    reviewed_at: trip.reviewed_at,
  };
}

function newestFirst(a: TripRow, b: TripRow): number {
  return a.started_at === b.started_at ? b.id.localeCompare(a.id) : b.started_at.localeCompare(a.started_at);
}

function chunk<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += ID_CHUNK_SIZE) {
    chunks.push(items.slice(start, start + ID_CHUNK_SIZE));
  }
  return chunks;
}

function selectStatements(env: Env, ids: string[], tenantId: string): D1PreparedStatement[] {
  return chunk(ids).map((idChunk) =>
    env.DB.prepare(
      `SELECT * FROM trips WHERE owner_id = ? AND id IN (${idChunk.map(() => '?').join(', ')})`,
    ).bind(tenantId, ...idChunk),
  );
}

async function selectTripsByIds(env: Env, ids: string[], tenantId: string): Promise<TripRow[]> {
  const results = await env.DB.batch<TripRow>(selectStatements(env, ids, tenantId));
  return results.flatMap((result) => result.results ?? []);
}

function buildBatchStatements(
  env: Env,
  ids: string[],
  fields: z.infer<typeof batchFieldsSchema>,
  tenantId: string,
): D1PreparedStatement[] {
  const assignments: string[] = [];
  const values: (string | null)[] = [];
  if (fields.category !== undefined) {
    assignments.push('category = ?');
    values.push(fields.category);
  }
  if (fields.purpose_note !== undefined) {
    assignments.push('purpose_note = ?');
    values.push(fields.purpose_note);
  }
  if (fields.review_status === 'reviewed') {
    assignments.push('review_status = ?');
    values.push('reviewed');
    // A trip that is already reviewed keeps its original audit stamp.
    assignments.push(
      "reviewed_at = CASE WHEN review_status = 'reviewed' AND reviewed_at IS NOT NULL THEN reviewed_at ELSE ? END",
    );
    values.push(new Date().toISOString());
  } else if (fields.review_status === 'unreviewed') {
    assignments.push('review_status = ?', 'reviewed_at = NULL');
    values.push('unreviewed');
  }

  return chunk(ids).map((idChunk) =>
    env.DB.prepare(
      `UPDATE trips SET ${assignments.join(', ')} WHERE owner_id = ? AND id IN (${idChunk.map(() => '?').join(', ')})`,
    ).bind(...values, tenantId, ...idChunk),
  );
}

/** Restores group trips that share the same previous state, so most undos are one statement. */
function buildRestoreStatements(
  env: Env,
  entries: BatchRestoreEntry[],
  tenantId: string,
): D1PreparedStatement[] {
  const groups = new Map<string, { entry: BatchRestoreEntry; ids: string[] }>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.category, entry.purpose_note, entry.review_status, entry.reviewed_at]);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { entry, ids: [entry.id] });
    } else {
      group.ids.push(entry.id);
    }
  }
  return [...groups.values()].flatMap(({ entry, ids }) =>
    chunk(ids).map((idChunk) =>
      env.DB.prepare(
        `UPDATE trips SET category = ?, purpose_note = ?, review_status = ?, reviewed_at = ? WHERE owner_id = ? AND id IN (${idChunk.map(() => '?').join(', ')})`,
      ).bind(entry.category, entry.purpose_note, entry.review_status, entry.reviewed_at, tenantId, ...idChunk),
    ),
  );
}

/**
 * `POST /api/trips` adds a trip by hand, for a drive the phone missed. It is
 * marked `manual` for both distance and trigger so the tax record shows the
 * mileage was entered rather than measured, and it lands in the review queue.
 */
export async function handleCreateTrip(
  request: Request,
  env: Env,
  tenantId: string,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  const parsed = createTripSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Trip failed validation', {
      issues: formatZodIssues(parsed.error),
    });
  }

  const trip = parsed.data;
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO trips (
      id, owner_id, vehicle_name, started_at, ended_at,
      start_lat, start_lng, end_lat, end_lng,
      start_address, end_address, distance_miles, encoded_polyline,
      category, purpose_note, review_status, distance_source, trigger_source,
      captured_at, reviewed_at, gap_dismissed_reason, gap_dismissed_prev_trip_id
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, 'unreviewed', 'manual', 'manual', ?, NULL, NULL, NULL)`,
  )
    .bind(
      id,
      tenantId,
      trip.vehicle_name,
      new Date(trip.started_at).toISOString(),
      new Date(trip.ended_at).toISOString(),
      trip.start_address ?? null,
      trip.end_address ?? null,
      trip.distance_miles,
      trip.category ?? 'unassigned',
      trip.purpose_note ?? null,
      new Date().toISOString(),
    )
    .run();

  const created = await findTrip(env, id, tenantId);
  return json({ trip: created }, { status: 201 });
}

/** `DELETE /api/trips/:id` removes a trip that should not be in the log at all. */
export async function handleDeleteTrip(
  env: Env,
  rawId: string,
  tenantId: string,
): Promise<Response> {
  const id = rawId.trim();
  if (id.length === 0 || id.length > MAX_ID_LENGTH) {
    return apiError(400, 'invalid_id', 'Trip id must be between 1 and 128 characters');
  }
  const result = await env.DB.prepare('DELETE FROM trips WHERE id = ? AND owner_id = ?').bind(id, tenantId).run();
  if ((result.meta.changes ?? 0) === 0) {
    return apiError(404, 'trip_not_found', `No trip with id ${id}`);
  }
  return json({ id, deleted: true });
}

function buildUpdateAssignments(patch: PatchTripInput): {
  assignments: string[];
  values: (string | number | null)[];
} {
  const assignments: string[] = [];
  const values: (string | number | null)[] = [];

  if (patch.distance_miles !== undefined) {
    // A corrected distance is no longer what the GPS measured.
    assignments.push('distance_miles = ?');
    values.push(patch.distance_miles);
    assignments.push("distance_source = 'manual'");
  }

  if (patch.category !== undefined) {
    assignments.push('category = ?');
    values.push(patch.category);
  }
  if (patch.purpose_note !== undefined) {
    assignments.push('purpose_note = ?');
    values.push(patch.purpose_note);
  }
  if (patch.start_address !== undefined) {
    assignments.push('start_address = ?');
    values.push(patch.start_address);
  }
  if (patch.end_address !== undefined) {
    assignments.push('end_address = ?');
    values.push(patch.end_address);
  }
  if (patch.review_status !== undefined) {
    assignments.push('review_status = ?');
    values.push(patch.review_status);
    assignments.push('reviewed_at = ?');
    values.push(patch.review_status === 'reviewed' ? new Date().toISOString() : null);
  }

  return { assignments, values };
}

async function findTrip(env: Env, id: string, tenantId: string): Promise<TripRow | null> {
  const trip = await env.DB.prepare('SELECT * FROM trips WHERE id = ? AND owner_id = ?')
    .bind(id, tenantId)
    .first<TripRow>();
  return trip ?? null;
}
