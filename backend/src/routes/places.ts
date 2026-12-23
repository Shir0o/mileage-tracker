/**
 * Saved places (Cloudflare Access, tenant-scoped). A place is a named
 * location; the PWA labels any trip stop within `radius_m` of it. The name is
 * a label only. When a place has an address, a new phone-captured trip whose
 * stop falls inside it is stored with that address (see `routes/ingest.ts`);
 * trips already in the log keep theirs.
 *
 * A place can hold more than one spot (two parking lots, say). Its own
 * lat/lng/radius_m are the first spot; `extra_pins` lists the rest, and a stop
 * inside any of them counts as the place. Two places can't share an address:
 * add a spot to the place that has it instead. Removing a place never changes
 * a trip.
 *
 *   GET    /api/places                  List the caller's places (≤ 500, by name)
 *   POST   /api/places                  Create a place
 *   PATCH  /api/places/:id              Rename / move / change radius, category hint or address
 *   DELETE /api/places/:id              Remove a place and its extra spots
 *   POST   /api/places/:id/pins         Add a spot to a place
 *   DELETE /api/places/:id/pins/:pinId  Remove one extra spot
 */

import { z } from 'zod';
import { sameAddress } from '../lib/address';
import { apiError, json, readJsonBody } from '../lib/http';
import { formatZodIssues } from '../lib/schemas';
import type { Env } from '../types';

export const MAX_PLACES = 500;
/** Most extra spots one place can hold. */
export const MAX_PINS_PER_PLACE = 20;
const MAX_ID_LENGTH = 128;

const nameSchema = z.string().trim().min(1).max(80);
const radiusSchema = z.number().int().min(50).max(1000);
const latSchema = z.number().finite().min(-90).max(90);
const lngSchema = z.number().finite().min(-180).max(180);
const addressSchema = z.string().trim().max(500).nullish();
const suggestedCategorySchema = z.enum(['business', 'commuting', 'personal']).nullish();

const createPlaceSchema = z
  .object({
    name: nameSchema,
    lat: latSchema,
    lng: lngSchema,
    radius_m: radiusSchema.optional(),
    address: addressSchema,
    suggested_category: suggestedCategorySchema,
  })
  .strict();

const createPinSchema = z
  .object({
    lat: latSchema,
    lng: lngSchema,
    radius_m: radiusSchema.optional(),
  })
  .strict();

const patchPlaceSchema = z
  .object({
    name: nameSchema.optional(),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
    radius_m: radiusSchema.optional(),
    address: addressSchema,
    suggested_category: suggestedCategorySchema,
  })
  .strict()
  .refine((fields) => Object.values(fields).some((value) => value !== undefined), {
    message: 'Provide at least one field to update',
  })
  .refine((fields) => (fields.lat === undefined) === (fields.lng === undefined), {
    message: 'Move a place with lat and lng together',
    path: ['lng'],
  });

export interface PlaceRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  address: string | null;
  suggested_category: 'business' | 'commuting' | 'personal' | null;
  created_at: string;
  updated_at: string;
}

/** An extra spot of a place. */
export interface PlacePin {
  id: string;
  lat: number;
  lng: number;
  radius_m: number;
}

/** A place as the API returns it: the row plus its extra spots. */
export type PlaceWithPins = PlaceRow & { extra_pins: PlacePin[] };

const PLACE_COLUMNS = 'id, name, lat, lng, radius_m, address, suggested_category, created_at, updated_at';

export async function handleListPlaces(env: Env, tenantId: string): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT ${PLACE_COLUMNS} FROM places WHERE owner_id = ? ORDER BY name COLLATE NOCASE ASC, id ASC LIMIT ?`,
  )
    .bind(tenantId, MAX_PLACES)
    .all<PlaceRow>();
  return json({ places: await withPins(env, tenantId, result.results ?? []) });
}

/** Adds each place's extra spots, oldest first. */
export async function withPins(env: Env, tenantId: string, places: readonly PlaceRow[]): Promise<PlaceWithPins[]> {
  if (places.length === 0) return [];
  const result = await env.DB.prepare(
    'SELECT id, place_id, lat, lng, radius_m FROM place_pins WHERE owner_id = ? ORDER BY created_at ASC, id ASC',
  )
    .bind(tenantId)
    .all<PlacePin & { place_id: string }>();
  const byPlace = new Map<string, PlacePin[]>();
  for (const { place_id, ...pin } of result.results ?? []) {
    const list = byPlace.get(place_id) ?? [];
    list.push(pin);
    byPlace.set(place_id, list);
  }
  return places.map((place) => ({ ...place, extra_pins: byPlace.get(place.id) ?? [] }));
}

/** The caller's place with the same address as [address], if any (other than [exceptId]). */
async function placeWithAddress(
  env: Env,
  tenantId: string,
  address: string | null,
  exceptId?: string,
): Promise<{ id: string; name: string } | null> {
  if (address === null) return null;
  const result = await env.DB.prepare(
    `SELECT id, name, address FROM places WHERE owner_id = ? AND address IS NOT NULL AND trim(address) <> ''`,
  )
    .bind(tenantId)
    .all<{ id: string; name: string; address: string }>();
  const match = (result.results ?? []).find((place) => place.id !== exceptId && sameAddress(place.address, address));
  return match === undefined ? null : { id: match.id, name: match.name };
}

function duplicateAddress(place: { id: string; name: string }): Response {
  return apiError(
    409,
    'duplicate_address',
    `${place.name} already has this address. Add this spot to ${place.name} instead.`,
    { place_id: place.id, place_name: place.name },
  );
}

export async function handleCreatePlace(request: Request, env: Env, tenantId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  const parsed = createPlaceSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Invalid place', { issues: formatZodIssues(parsed.error) });
  }
  const input = parsed.data;

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM places WHERE owner_id = ?')
    .bind(tenantId)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PLACES) {
    return apiError(409, 'too_many_places', `At most ${MAX_PLACES} places can be saved`);
  }
  const sameAddressPlace = await placeWithAddress(env, tenantId, emptyToNull(input.address));
  if (sameAddressPlace !== null) {
    return duplicateAddress(sameAddressPlace);
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO places (id, owner_id, name, lat, lng, radius_m, address, suggested_category, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      tenantId,
      input.name,
      input.lat,
      input.lng,
      input.radius_m ?? 150,
      emptyToNull(input.address),
      input.suggested_category ?? null,
      now,
      now,
    )
    .run();
  const row = await readPlace(env, id, tenantId);
  return json(row, { status: 201 });
}

export async function handlePatchPlace(
  request: Request,
  env: Env,
  rawId: string,
  tenantId: string,
): Promise<Response> {
  const id = validId(rawId);
  if (id === null) {
    return apiError(400, 'invalid_id', 'Place id must be between 1 and 128 characters');
  }
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  const parsed = patchPlaceSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Invalid place update', { issues: formatZodIssues(parsed.error) });
  }
  const patch = parsed.data;
  if (patch.address !== undefined) {
    const sameAddressPlace = await placeWithAddress(env, tenantId, emptyToNull(patch.address), id);
    if (sameAddressPlace !== null) {
      return duplicateAddress(sameAddressPlace);
    }
  }

  const assignments: string[] = [];
  const values: (string | number | null)[] = [];
  if (patch.name !== undefined) {
    assignments.push('name = ?');
    values.push(patch.name);
  }
  if (patch.lat !== undefined && patch.lng !== undefined) {
    assignments.push('lat = ?', 'lng = ?');
    values.push(patch.lat, patch.lng);
  }
  if (patch.radius_m !== undefined) {
    assignments.push('radius_m = ?');
    values.push(patch.radius_m);
  }
  if (patch.address !== undefined) {
    assignments.push('address = ?');
    values.push(emptyToNull(patch.address));
  }
  if (patch.suggested_category !== undefined) {
    assignments.push('suggested_category = ?');
    values.push(patch.suggested_category);
  }
  assignments.push('updated_at = ?');
  values.push(new Date().toISOString());

  const result = await env.DB.prepare(`UPDATE places SET ${assignments.join(', ')} WHERE id = ? AND owner_id = ?`)
    .bind(...values, id, tenantId)
    .run();
  if ((result.meta.changes ?? 0) === 0) {
    return apiError(404, 'place_not_found', `No place with id ${id}`);
  }
  return json(await readPlace(env, id, tenantId));
}

export async function handleDeletePlace(env: Env, rawId: string, tenantId: string): Promise<Response> {
  const id = validId(rawId);
  if (id === null) {
    return apiError(400, 'invalid_id', 'Place id must be between 1 and 128 characters');
  }
  // Only the place and its spots go; trips keep their stored addresses.
  const [, result] = await env.DB.batch([
    env.DB.prepare('DELETE FROM place_pins WHERE place_id = ? AND owner_id = ?').bind(id, tenantId),
    env.DB.prepare('DELETE FROM places WHERE id = ? AND owner_id = ?').bind(id, tenantId),
  ]);
  if ((result?.meta.changes ?? 0) === 0) {
    return apiError(404, 'place_not_found', `No place with id ${id}`);
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export async function handleCreatePin(
  request: Request,
  env: Env,
  rawId: string,
  tenantId: string,
): Promise<Response> {
  const id = validId(rawId);
  if (id === null) {
    return apiError(400, 'invalid_id', 'Place id must be between 1 and 128 characters');
  }
  const body = await readJsonBody(request);
  if (!body.ok) {
    return apiError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  const parsed = createPinSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'validation_error', 'Invalid spot', { issues: formatZodIssues(parsed.error) });
  }
  const place = await env.DB.prepare('SELECT radius_m FROM places WHERE id = ? AND owner_id = ?')
    .bind(id, tenantId)
    .first<{ radius_m: number }>();
  if (place === null) {
    return apiError(404, 'place_not_found', `No place with id ${id}`);
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM place_pins WHERE place_id = ? AND owner_id = ?')
    .bind(id, tenantId)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_PINS_PER_PLACE) {
    return apiError(409, 'too_many_pins', `A place can hold at most ${MAX_PINS_PER_PLACE} extra spots`);
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO place_pins (id, owner_id, place_id, lat, lng, radius_m, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(
      crypto.randomUUID(),
      tenantId,
      id,
      parsed.data.lat,
      parsed.data.lng,
      parsed.data.radius_m ?? place.radius_m,
      now,
    ),
    env.DB.prepare('UPDATE places SET updated_at = ? WHERE id = ? AND owner_id = ?').bind(now, id, tenantId),
  ]);
  return json(await readPlace(env, id, tenantId), { status: 201 });
}

export async function handleDeletePin(
  env: Env,
  rawId: string,
  rawPinId: string,
  tenantId: string,
): Promise<Response> {
  const id = validId(rawId);
  const pinId = validId(rawPinId);
  if (id === null || pinId === null) {
    return apiError(400, 'invalid_id', 'Ids must be between 1 and 128 characters');
  }
  const result = await env.DB.prepare('DELETE FROM place_pins WHERE id = ? AND place_id = ? AND owner_id = ?')
    .bind(pinId, id, tenantId)
    .run();
  if ((result.meta.changes ?? 0) === 0) {
    return apiError(404, 'pin_not_found', `No spot with id ${pinId}`);
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

async function readPlace(env: Env, id: string, tenantId: string): Promise<PlaceWithPins | null> {
  const row = await env.DB.prepare(`SELECT ${PLACE_COLUMNS} FROM places WHERE id = ? AND owner_id = ?`)
    .bind(id, tenantId)
    .first<PlaceRow>();
  if (row === null) return null;
  const [place] = await withPins(env, tenantId, [row]);
  return place ?? null;
}

function validId(raw: string): string | null {
  const id = raw.trim();
  return id.length === 0 || id.length > MAX_ID_LENGTH ? null : id;
}

function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}
