/** Query-string parsing, date-range normalisation, and cursor helpers. */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalises a date or timestamp query bound to a canonical UTC ISO string.
 *
 * Date-only values expand to the start or end of that UTC day so callers can
 * pass `from=2026-01-01&to=2026-03-31` without losing the final day. Timestamps
 * keep their instant and are rendered in UTC so lexicographic comparisons
 * against stored values stay correct.
 *
 * Returns `null` for values that do not parse.
 */
export function normalizeInstant(value: string, bound: 'start' | 'end'): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (DATE_ONLY.test(trimmed)) {
    const date = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed) {
      return null;
    }
    return bound === 'start' ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`;
  }

  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return null;
  }
  return new Date(parsed).toISOString();
}

export interface TripCursor {
  started_at: string;
  id: string;
}

export function encodeCursor(cursor: TripCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor(raw: string): TripCursor | null {
  try {
    const base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const { started_at: startedAt, id } = parsed as Record<string, unknown>;
    if (typeof startedAt !== 'string' || typeof id !== 'string' || id.length === 0) {
      return null;
    }
    if (Number.isNaN(Date.parse(startedAt))) {
      return null;
    }
    return { started_at: new Date(startedAt).toISOString(), id };
  } catch {
    return null;
  }
}
