/**
 * Converts local wall-clock timestamps (no offset) to UTC instants for an IANA
 * time zone, using `Intl.DateTimeFormat` offset math. Workers ship full ICU,
 * so any IANA zone name works.
 *
 * DST rules:
 *  - Ambiguous times (the repeated hour when clocks fall back) resolve to the
 *    earlier instant unless the caller asks for the later one.
 *  - Nonexistent times (the skipped hour when clocks spring forward) move
 *    forward by the size of the gap, e.g. 02:30 becomes 03:30 local.
 */

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** True when `timeZone` is an IANA zone name the runtime recognises. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The zone's UTC offset at `instant`, in milliseconds (negative west of UTC). */
function offsetAt(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  const wallAsUtc = Date.UTC(
    parts.year ?? 0,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    // Some ICU builds report midnight as 24 even with h23.
    (parts.hour ?? 0) % 24,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  // Formatting drops milliseconds; compare against the whole-second instant.
  return wallAsUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Parses `yyyy-MM-dd HH:mm[:ss]` as wall-clock time in `timeZone` and returns
 * the UTC instant as an ISO string, or `null` for an unparseable or impossible
 * date. An ambiguous wall time (the repeated fall-back hour) resolves to the
 * earlier instant unless `ambiguous` is `'later'`. Throws `RangeError` for an
 * unknown time zone.
 */
export function wallTimeToUtcIso(
  wallTime: string,
  timeZone: string,
  ambiguous: 'earlier' | 'later' = 'earlier',
): string | null {
  const match = WALL_TIME.exec(wallTime.trim());
  if (match === null) {
    return null;
  }
  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map((value) => (value === undefined ? 0 : Number(value))) as [number, number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null; // e.g. 2026-02-30
  }

  // Offsets a day either side bracket any single DST transition.
  const offsetBefore = offsetAt(naive - DAY_MS, timeZone);
  const offsetAfter = offsetAt(naive + DAY_MS, timeZone);
  const candidates = [naive - offsetBefore, naive - offsetAfter].filter(
    (instant) => instant + offsetAt(instant, timeZone) === naive,
  );
  if (candidates.length > 0) {
    return new Date(ambiguous === 'later' ? Math.max(...candidates) : Math.min(...candidates)).toISOString();
  }
  // In a spring-forward gap: read the time with the pre-transition offset,
  // which lands the same distance past the transition.
  return new Date(naive - offsetBefore).toISOString();
}
