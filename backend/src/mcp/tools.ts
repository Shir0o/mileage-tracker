/**
 * The read and write MCP tools. Reads are plain SELECTs; writes delegate to
 * the same review handlers the PWA uses, so validation, manual sourcing and
 * review timestamps stay identical across both surfaces.
 */

import { z } from 'zod';
import { normalizeInstant } from '../lib/query';
import { categorySchema, formatZodIssues, reviewStatusSchema } from '../lib/schemas';
import { handleCreatePlace, handlePatchPlace, MAX_PLACES, withPins, type PlaceRow } from '../routes/places';
import { handleCreateTrip, handleDeleteTrip, handlePatchTrip } from '../routes/trips';
import { ActivityTimeError, summarizeActivityTime } from '../tempo/activityTime';
import { OWNER_TENANT_ID, type Env, type TripRow } from '../types';

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
}

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const UPDATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const DELETE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
const CATEGORY_VALUES = ['unassigned', 'business', 'commuting', 'personal'] as const;
const REVIEW_STATUS_VALUES = ['unreviewed', 'reviewed'] as const;

const PLACE_CATEGORY_VALUES = ['business', 'commuting', 'personal'] as const;
const STOP_VALUES = ['start', 'end'] as const;
const PIN_DESCRIPTION =
  'Set the pin with lat and lng, or with from_trip_id and from_stop to use where that drive ' +
  'started or ended. Not both.';
const PLACE_ADDRESS_DESCRIPTION =
  'Street address to store on new drives that start or end inside this place, in place of the ' +
  "phone's address guess. Drives already in the log keep their addresses.";

const DATE_DESCRIPTION =
  'ISO 8601 date (YYYY-MM-DD, whole UTC day) or timestamp. Filters on the trip start time.';

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'list_trips',
    title: 'List trips',
    description:
      'List logged drives, newest first, with date, vehicle, addresses, miles, category ' +
      '(business, commuting, personal or unassigned), purpose note and review status. ' +
      'Use filters to narrow by review status, category, vehicle or date range.',
    inputSchema: {
      type: 'object',
      properties: {
        review_status: { type: 'string', enum: ['unreviewed', 'reviewed'] },
        category: { type: 'string', enum: ['unassigned', 'business', 'commuting', 'personal'] },
        vehicle_name: { type: 'string', description: 'Exact vehicle name as labelled on the phone.' },
        from: { type: 'string', description: DATE_DESCRIPTION },
        to: { type: 'string', description: DATE_DESCRIPTION },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_places',
    title: 'List saved places',
    description:
      'List the places the owner has named (e.g. "Home", "Northgate Clinic"), with coordinates, ' +
      'match radius in metres and an optional suggested category. A place can hold more spots ' +
      '(e.g. a second parking lot), listed in extra_pins. Trips whose start or end is within the ' +
      'radius of any of its spots are shown under that name in the app.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'create_place',
    title: 'Create saved place',
    description:
      'Save a named place (e.g. "Home", "Office") with a pin and a match radius. Trips that start ' +
      'or end within the radius show under that name, and when the place has an address, new ' +
      'drives that start or end there are stored with that address. ' +
      PIN_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 80 },
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
        from_trip_id: { type: 'string', description: 'A trip whose start or end point becomes the pin.' },
        from_stop: { type: 'string', enum: [...STOP_VALUES], description: 'Which end of from_trip_id.' },
        radius_m: { type: 'integer', minimum: 50, maximum: 1000, default: 150 },
        address: { type: 'string', maxLength: 500, description: PLACE_ADDRESS_DESCRIPTION },
        suggested_category: { type: 'string', enum: [...PLACE_CATEGORY_VALUES] },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: WRITE_ANNOTATIONS,
  },
  {
    name: 'update_place',
    title: 'Update saved place',
    description:
      'Rename, move, resize or re-address a saved place. Only the fields provided change; set ' +
      'address or suggested_category to null to clear it. ' +
      PIN_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string', minLength: 1, maxLength: 80 },
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
        from_trip_id: { type: 'string', description: 'A trip whose start or end point becomes the pin.' },
        from_stop: { type: 'string', enum: [...STOP_VALUES], description: 'Which end of from_trip_id.' },
        radius_m: { type: 'integer', minimum: 50, maximum: 1000 },
        address: { type: ['string', 'null'], maxLength: 500, description: PLACE_ADDRESS_DESCRIPTION },
        suggested_category: { type: ['string', 'null'], enum: [...PLACE_CATEGORY_VALUES, null] },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: 'summarize_mileage',
    title: 'Summarize mileage',
    description:
      'Total miles and trip counts, split by category, grouped by year, month, vehicle, or ' +
      'as a single total. Answers questions like "how many business miles did I drive in Q3?". ' +
      'Only reviewed trips count toward a tax export; set reviewed_only to match the export, ' +
      'and check unreviewed_trips for drives still waiting for review.',
    inputSchema: {
      type: 'object',
      properties: {
        group_by: { type: 'string', enum: ['total', 'year', 'month', 'vehicle'], default: 'total' },
        year: { type: 'integer', description: 'Calendar year (UTC). Ignored when from/to is given.' },
        from: { type: 'string', description: DATE_DESCRIPTION },
        to: { type: 'string', description: DATE_DESCRIPTION },
        reviewed_only: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'summarize_activity_time',
    title: 'Summarize activity time',
    description:
      'Total time logged per activity in the Tempo time log, grouped by local calendar day, ' +
      'week starting Monday, or as a single total. Answers questions like "how long did I ' +
      'sleep each night last week?". Minutes are totals only, with record counts; for day ' +
      'grouping each activity also shows its first start and last end in local time. ' +
      'Comments and categories are never returned.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'First local day to include (YYYY-MM-DD in the Tempo time zone).' },
        to: { type: 'string', description: 'Last local day to include (YYYY-MM-DD in the Tempo time zone).' },
        group_by: { type: 'string', enum: ['day', 'week', 'total'], default: 'day' },
        activities: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only these activity names, ignoring case.',
        },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'create_trip',
    title: 'Create trip',
    description:
      'Add a missed drive to the mileage log as a manual, unreviewed trip. Provide the vehicle, ' +
      'start and end times, distance in miles, and optionally addresses, category and purpose.',
    inputSchema: {
      type: 'object',
      properties: {
        vehicle_name: { type: 'string', description: 'Vehicle name as labelled in the app.' },
        started_at: { type: 'string', description: 'ISO 8601 start timestamp.' },
        ended_at: { type: 'string', description: 'ISO 8601 end timestamp.' },
        distance_miles: { type: 'number', minimum: 0, maximum: 100000 },
        start_address: { type: 'string' },
        end_address: { type: 'string' },
        category: { type: 'string', enum: [...CATEGORY_VALUES] },
        purpose_note: { type: 'string' },
      },
      required: ['vehicle_name', 'started_at', 'ended_at', 'distance_miles'],
      additionalProperties: false,
    },
    annotations: WRITE_ANNOTATIONS,
  },
  {
    name: 'update_trip',
    title: 'Update trip',
    description:
      'Classify, annotate or review an existing trip. Only the fields provided are changed; ' +
      'set review_status to reviewed to include the trip in the tax export.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        category: { type: 'string', enum: [...CATEGORY_VALUES] },
        purpose_note: { type: ['string', 'null'] },
        start_address: { type: ['string', 'null'] },
        end_address: { type: ['string', 'null'] },
        review_status: { type: 'string', enum: [...REVIEW_STATUS_VALUES] },
        distance_miles: { type: 'number', minimum: 0, maximum: 100000 },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: UPDATE_ANNOTATIONS,
  },
  {
    name: 'delete_trip',
    title: 'Delete trip',
    description: 'Remove a trip from the mileage log. Use only when the owner explicitly asks to remove it.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: DELETE_ANNOTATIONS,
  },
];

const dateBound = z.string().trim().min(1).max(40);

const listTripsArgs = z
  .object({
    review_status: reviewStatusSchema.optional(),
    category: categorySchema.optional(),
    vehicle_name: z.string().trim().min(1).max(120).optional(),
    from: dateBound.optional(),
    to: dateBound.optional(),
    limit: z.number().int().min(1).max(200).default(50),
  })
  .strict();

const summarizeArgs = z
  .object({
    group_by: z.enum(['total', 'year', 'month', 'vehicle']).default('total'),
    year: z.number().int().min(2000).max(2100).optional(),
    from: dateBound.optional(),
    to: dateBound.optional(),
    reviewed_only: z.boolean().default(false),
  })
  .strict();

const activityTimeArgs = z
  .object({
    from: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    group_by: z.enum(['day', 'week', 'total']).default('day'),
    activities: z.array(z.string().trim().min(1).max(200)).optional(),
  })
  .strict();

const createTripArgs = z
  .object({
    vehicle_name: z.string().trim().min(1).max(120),
    started_at: z.string().trim().min(1).max(40),
    ended_at: z.string().trim().min(1).max(40),
    distance_miles: z.number().finite().min(0).max(100_000),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
  })
  .strict();

const updateTripArgs = z
  .object({
    id: z.string().trim().min(1).max(128),
    category: categorySchema.optional(),
    purpose_note: z.string().trim().max(2_000).nullish(),
    start_address: z.string().trim().max(500).nullish(),
    end_address: z.string().trim().max(500).nullish(),
    review_status: reviewStatusSchema.optional(),
    distance_miles: z.number().finite().min(0).max(100_000).optional(),
  })
  .strict();

const deleteTripArgs = z.object({ id: z.string().trim().min(1).max(128) }).strict();

const pinArgs = {
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  from_trip_id: z.string().trim().min(1).max(128).optional(),
  from_stop: z.enum(STOP_VALUES).optional(),
};

type PinArgs = { lat?: number; lng?: number; from_trip_id?: string; from_stop?: 'start' | 'end' };

/** Checks that a pin is given at most one way, and completely. */
function pinIssue(args: PinArgs): string | null {
  const byCoordinates = args.lat !== undefined || args.lng !== undefined;
  const byTrip = args.from_trip_id !== undefined || args.from_stop !== undefined;
  if (byCoordinates && byTrip) return 'Give lat and lng, or from_trip_id and from_stop, not both';
  if (byCoordinates && (args.lat === undefined || args.lng === undefined)) return 'Give lat and lng together';
  if (byTrip && (args.from_trip_id === undefined || args.from_stop === undefined)) {
    return 'Give from_trip_id and from_stop together';
  }
  return null;
}

const createPlaceArgs = z
  .object({
    name: z.string().trim().min(1).max(80),
    ...pinArgs,
    radius_m: z.number().int().min(50).max(1000).optional(),
    address: z.string().trim().max(500).nullish(),
    suggested_category: z.enum(PLACE_CATEGORY_VALUES).nullish(),
  })
  .strict();

const updatePlaceArgs = z
  .object({
    id: z.string().trim().min(1).max(128),
    name: z.string().trim().min(1).max(80).optional(),
    ...pinArgs,
    radius_m: z.number().int().min(50).max(1000).optional(),
    address: z.string().trim().max(500).nullish(),
    suggested_category: z.enum(PLACE_CATEGORY_VALUES).nullish(),
  })
  .strict();

type Bindable = string | number;

export async function callTool(env: Env, name: string, rawArgs: unknown): Promise<ToolResult> {
  const args = rawArgs ?? {};
  if (name === 'list_trips') {
    const parsed = listTripsArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    return listTrips(env, parsed.data);
  }
  if (name === 'list_places') {
    const result = await env.DB.prepare(
      `SELECT id, name, lat, lng, radius_m, address, suggested_category, created_at, updated_at
         FROM places WHERE owner_id = ? ORDER BY name COLLATE NOCASE ASC, id ASC LIMIT ?`,
    )
      .bind(OWNER_TENANT_ID, MAX_PLACES)
      .all<PlaceRow>();
    const places = (await withPins(env, OWNER_TENANT_ID, result.results ?? [])).map(
      ({ created_at: _created, updated_at: _updated, ...place }) => place,
    );
    return toolOk({ places, count: places.length });
  }
  if (name === 'create_place' || name === 'update_place') {
    return placeWrite(env, name, args);
  }
  if (name === 'summarize_mileage') {
    const parsed = summarizeArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    return summarizeMileage(env, parsed.data);
  }
  if (name === 'summarize_activity_time') {
    const parsed = activityTimeArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    try {
      return toolOk({ ...(await summarizeActivityTime(env, parsed.data)) });
    } catch (error) {
      if (error instanceof ActivityTimeError) return toolError(error.message);
      throw error;
    }
  }
  if (name === 'create_trip') {
    const parsed = createTripArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    return fromRoute(
      await handleCreateTrip(
        new Request('https://internal/api/trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.data),
        }),
        env,
        OWNER_TENANT_ID,
      ),
    );
  }
  if (name === 'update_trip') {
    const parsed = updateTripArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    const { id, ...patch } = parsed.data;
    if (Object.keys(patch).length === 0) return toolError('Provide at least one field to update');
    return fromRoute(
      await handlePatchTrip(
        new Request('https://internal/api/trips', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }),
        env,
        id,
        OWNER_TENANT_ID,
      ),
    );
  }
  if (name === 'delete_trip') {
    const parsed = deleteTripArgs.safeParse(args);
    if (!parsed.success) {
      return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
    }
    return fromRoute(await handleDeleteTrip(env, parsed.data.id, OWNER_TENANT_ID));
  }
  return toolError(`Unknown tool: ${name}`);
}

/**
 * Creates or updates a place through the same handlers the PWA uses, after
 * turning a from_trip_id pin into that drive's start or end coordinates.
 */
async function placeWrite(env: Env, name: 'create_place' | 'update_place', args: unknown): Promise<ToolResult> {
  const parsed = name === 'create_place' ? createPlaceArgs.safeParse(args) : updatePlaceArgs.safeParse(args);
  if (!parsed.success) {
    return toolError(`Invalid arguments: ${JSON.stringify(formatZodIssues(parsed.error))}`);
  }
  const { from_trip_id: tripId, from_stop: stop, ...fields } = parsed.data as PinArgs &
    Record<string, unknown> & { id?: string };
  const issue = pinIssue(parsed.data);
  if (issue !== null) return toolError(issue);

  if (tripId !== undefined && stop !== undefined) {
    const trip = await env.DB.prepare(
      'SELECT start_lat, start_lng, end_lat, end_lng FROM trips WHERE id = ? AND owner_id = ?',
    )
      .bind(tripId, OWNER_TENANT_ID)
      .first<Pick<TripRow, 'start_lat' | 'start_lng' | 'end_lat' | 'end_lng'>>();
    if (trip === null) return toolError(`No trip with id ${tripId}`);
    const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
    const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
    if (lat === null || lng === null) {
      return toolError(`Trip ${tripId} has no ${stop} coordinates; give lat and lng instead`);
    }
    fields.lat = lat;
    fields.lng = lng;
  }

  if (name === 'create_place') {
    if (fields.lat === undefined) return toolError('Give lat and lng, or from_trip_id and from_stop');
    return fromRoute(
      await handleCreatePlace(
        new Request('https://internal/api/places', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fields),
        }),
        env,
        OWNER_TENANT_ID,
      ),
    );
  }

  const { id, ...patch } = fields;
  if (Object.keys(patch).length === 0) return toolError('Provide at least one field to update');
  return fromRoute(
    await handlePatchPlace(
      new Request('https://internal/api/places', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }),
      env,
      id as string,
      OWNER_TENANT_ID,
    ),
  );
}

async function fromRoute(response: Response): Promise<ToolResult> {
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const error = body.error as { message?: string } | undefined;
    return toolError(error?.message ?? `Request failed (${response.status})`);
  }
  return toolOk(body);
}

function dateConditions(
  from: string | undefined,
  to: string | undefined,
  conditions: string[],
  bindings: Bindable[],
): string | null {
  if (from !== undefined) {
    const start = normalizeInstant(from, 'start');
    if (start === null) return '`from` must be an ISO 8601 date or timestamp';
    conditions.push('started_at >= ?');
    bindings.push(start);
  }
  if (to !== undefined) {
    const end = normalizeInstant(to, 'end');
    if (end === null) return '`to` must be an ISO 8601 date or timestamp';
    conditions.push('started_at <= ?');
    bindings.push(end);
  }
  return null;
}

async function listTrips(env: Env, args: z.infer<typeof listTripsArgs>): Promise<ToolResult> {
  const conditions: string[] = ['owner_id = ?'];
  const bindings: Bindable[] = [OWNER_TENANT_ID];
  if (args.review_status !== undefined) {
    conditions.push('review_status = ?');
    bindings.push(args.review_status);
  }
  if (args.category !== undefined) {
    conditions.push('category = ?');
    bindings.push(args.category);
  }
  if (args.vehicle_name !== undefined) {
    conditions.push('vehicle_name = ?');
    bindings.push(args.vehicle_name);
  }
  const dateError = dateConditions(args.from, args.to, conditions, bindings);
  if (dateError !== null) return toolError(dateError);

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await env.DB.prepare(
    `SELECT id, vehicle_name, started_at, ended_at, start_address, end_address,
            distance_miles, category, purpose_note, review_status, distance_source, reviewed_at
     FROM trips ${where}
     ORDER BY started_at DESC, id DESC
     LIMIT ?`,
  )
    .bind(...bindings, args.limit + 1)
    .all<Partial<TripRow>>();

  const rows = result.results ?? [];
  const truncated = rows.length > args.limit;
  const trips = truncated ? rows.slice(0, args.limit) : rows;
  return toolOk({ trips, count: trips.length, truncated });
}

const GROUP_EXPRESSIONS: Record<z.infer<typeof summarizeArgs>['group_by'], string | null> = {
  total: null,
  year: 'substr(started_at, 1, 4)',
  month: 'substr(started_at, 1, 7)',
  vehicle: 'vehicle_name',
};

async function summarizeMileage(env: Env, args: z.infer<typeof summarizeArgs>): Promise<ToolResult> {
  const conditions: string[] = ['owner_id = ?'];
  const bindings: Bindable[] = [OWNER_TENANT_ID];

  let from = args.from;
  let to = args.to;
  if (from === undefined && to === undefined && args.year !== undefined) {
    from = `${args.year}-01-01`;
    to = `${args.year}-12-31`;
  }
  const dateError = dateConditions(from, to, conditions, bindings);
  if (dateError !== null) return toolError(dateError);

  // Unreviewed trips are always counted so the caller can see what an export
  // would leave out; reviewed_only only changes which trips the miles cover.
  const counted = args.reviewed_only ? "review_status = 'reviewed'" : '1';
  const groupExpression = GROUP_EXPRESSIONS[args.group_by];
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const select = groupExpression === null ? "'total'" : groupExpression;
  const groupClause = groupExpression === null ? '' : `GROUP BY ${groupExpression} ORDER BY 1`;

  const result = await env.DB.prepare(
    `SELECT ${select} AS period,
       SUM(CASE WHEN ${counted} THEN 1 ELSE 0 END) AS trips,
       ROUND(SUM(CASE WHEN ${counted} THEN distance_miles ELSE 0 END), 1) AS total_miles,
       ROUND(SUM(CASE WHEN ${counted} AND category = 'business' THEN distance_miles ELSE 0 END), 1) AS business_miles,
       ROUND(SUM(CASE WHEN ${counted} AND category = 'commuting' THEN distance_miles ELSE 0 END), 1) AS commuting_miles,
       ROUND(SUM(CASE WHEN ${counted} AND category = 'personal' THEN distance_miles ELSE 0 END), 1) AS personal_miles,
       ROUND(SUM(CASE WHEN ${counted} AND category = 'unassigned' THEN distance_miles ELSE 0 END), 1) AS unassigned_miles,
       SUM(CASE WHEN review_status = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed_trips,
       ROUND(SUM(CASE WHEN review_status = 'unreviewed' THEN distance_miles ELSE 0 END), 1) AS unreviewed_miles
     FROM trips ${where} ${groupClause}`,
  )
    .bind(...bindings)
    .all<Record<string, unknown>>();

  // SUM over zero rows is NULL; report it as 0.
  const groups = (result.results ?? []).map((row) => normalizeNulls(row));

  return toolOk({
    group_by: args.group_by,
    reviewed_only: args.reviewed_only,
    range: { from: from ?? null, to: to ?? null },
    groups,
  });
}

function normalizeNulls(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value === null && key !== 'period' ? 0 : value;
  }
  return out;
}

function toolOk(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

function toolError(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}
