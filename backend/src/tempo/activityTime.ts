/**
 * Summarizes Tempo activity time per local day, week or total. Days are local
 * days in `tempoTimeZone(env)`; a record that crosses a local midnight (or the
 * requested range edge) counts only for the portion inside. Only activity
 * names and times are read — comments and categories are never selected.
 */

import { OWNER_TENANT_ID, type Env } from '../types';
import { readTempoStatus, tempoTimeZone } from './sync';
import { isValidTimeZone, wallTimeToUtcIso } from './zonedTime';

export const MAX_ACTIVITY_TIME_DAYS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WALL_TIME_SUFFIX = ' 00:00:00';

export type ActivityGroupBy = 'day' | 'week' | 'total';

export interface ActivityTimeArgs {
  from: string;
  to: string;
  group_by: ActivityGroupBy;
  activities?: string[];
}

export interface ActivityTimeResult {
  time_zone: string;
  synced_at: string | null;
  last_error: string | null;
  periods: {
    period: string;
    activities: {
      activity: string;
      minutes: number;
      records: number;
      first_start?: string;
      last_end?: string;
    }[];
  }[];
}

/** Raised for invalid arguments, a bad configured zone, or an empty Tempo log. */
export class ActivityTimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActivityTimeError';
  }
}

/**
 * One query for the whole range. The index on `(owner_id, started_at)` does
 * the work: the lower bound is one local day before `from` so a record that
 * began earlier and runs into the range is still found, and the upper bound
 * excludes records that start after `to`.
 */
export const ACTIVITY_TIME_SQL =
  'SELECT activity, started_at, ended_at FROM tempo_records ' +
  'WHERE owner_id = ? AND started_at >= ? AND started_at < ? ' +
  'ORDER BY started_at ASC, ended_at ASC, activity ASC';

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseDate(value: string): DateParts | null {
  if (!DATE.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function formatUtcDate(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

function addDays(date: string, amount: number): string {
  const parts = parseDate(date) as DateParts;
  return formatUtcDate(Date.UTC(parts.year, parts.month - 1, parts.day + amount));
}

function daysBetween(from: string, to: string): number {
  const a = parseDate(from) as DateParts;
  const b = parseDate(to) as DateParts;
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

/** The Monday of the week containing `date`, as YYYY-MM-DD. */
function mondayOf(date: string): string {
  const parts = parseDate(date) as DateParts;
  const ms = Date.UTC(parts.year, parts.month - 1, parts.day);
  const weekday = new Date(ms).getUTCDay(); // 0 = Sunday
  const offset = (weekday + 6) % 7;
  return formatUtcDate(ms - offset * DAY_MS);
}

function localMidnightIso(date: string, timeZone: string): string | null {
  return wallTimeToUtcIso(`${date}${WALL_TIME_SUFFIX}`, timeZone);
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

function localTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = timeFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    });
    timeFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Local `HH:mm` for an instant in `timeZone`. */
function localHHmm(instantMs: number, timeZone: string): string {
  const parts: Record<string, number> = {};
  for (const part of localTimeFormatter(timeZone).formatToParts(new Date(instantMs))) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  const hour = (parts.hour ?? 0) % 24;
  const minute = parts.minute ?? 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

interface DayBoundary {
  date: string;
  start: number;
  end: number;
}

interface Accum {
  ms: number;
  records: number;
  firstStart: number;
  lastEnd: number;
}

function accumulate(
  byPeriod: Map<string, Map<string, Accum>>,
  period: string,
  activity: string,
  start: number,
  end: number,
  countRecord: boolean,
): void {
  let byActivity = byPeriod.get(period);
  if (byActivity === undefined) {
    byActivity = new Map<string, Accum>();
    byPeriod.set(period, byActivity);
  }
  const existing = byActivity.get(activity);
  if (existing === undefined) {
    byActivity.set(activity, { ms: end - start, records: 1, firstStart: start, lastEnd: end });
    return;
  }
  existing.ms += end - start;
  if (countRecord) existing.records += 1;
  if (start < existing.firstStart) existing.firstStart = start;
  if (end > existing.lastEnd) existing.lastEnd = end;
}

export async function summarizeActivityTime(env: Env, args: ActivityTimeArgs): Promise<ActivityTimeResult> {
  const timeZone = tempoTimeZone(env);
  if (!isValidTimeZone(timeZone)) {
    throw new ActivityTimeError(`TEMPO_TIME_ZONE "${timeZone}" is not a valid IANA time zone`);
  }

  const from = parseDate(args.from);
  if (from === null) throw new ActivityTimeError('`from` must be a YYYY-MM-DD date');
  const to = parseDate(args.to);
  if (to === null) throw new ActivityTimeError('`to` must be a YYYY-MM-DD date');

  const span = daysBetween(args.from, args.to);
  if (span < 0) throw new ActivityTimeError('`to` must be at or after `from`');
  if (span + 1 > MAX_ACTIVITY_TIME_DAYS) {
    throw new ActivityTimeError(`The range may span at most ${MAX_ACTIVITY_TIME_DAYS} days`);
  }

  const status = await readTempoStatus(env, OWNER_TENANT_ID);
  if (status.record_count === 0) {
    throw new ActivityTimeError('The Tempo sync has no records yet');
  }

  const rangeStartIso = localMidnightIso(args.from, timeZone);
  const rangeEndIso = localMidnightIso(addDays(args.to, 1), timeZone);
  const lowerBoundIso = localMidnightIso(addDays(args.from, -1), timeZone);
  if (rangeStartIso === null || rangeEndIso === null || lowerBoundIso === null) {
    throw new ActivityTimeError('The date range is not valid in the Tempo time zone');
  }
  const rangeStart = Date.parse(rangeStartIso);
  const rangeEnd = Date.parse(rangeEndIso);

  // Local day boundaries for the whole range, so DST days come out 23 or 25 hours long.
  const dayStarts: string[] = [];
  for (let index = 0; index <= span + 1; index += 1) {
    const midnight = localMidnightIso(addDays(args.from, index), timeZone);
    if (midnight === null) throw new ActivityTimeError('The date range is not valid in the Tempo time zone');
    dayStarts.push(midnight);
  }
  const days: DayBoundary[] = [];
  for (let index = 0; index <= span; index += 1) {
    days.push({
      date: addDays(args.from, index),
      start: Date.parse(dayStarts[index] as string),
      end: Date.parse(dayStarts[index + 1] as string),
    });
  }

  const rows =
    (
      await env.DB.prepare(ACTIVITY_TIME_SQL)
        .bind(OWNER_TENANT_ID, lowerBoundIso, rangeEndIso)
        .all<{ activity: string; started_at: string; ended_at: string }>()
    ).results ?? [];

  const wanted =
    args.activities === undefined ? null : new Set(args.activities.map((name) => name.toLowerCase()));

  const byPeriod = new Map<string, Map<string, Accum>>();
  for (const row of rows) {
    if (wanted !== null && !wanted.has(row.activity.toLowerCase())) continue;
    const recordStart = Date.parse(row.started_at);
    const recordEnd = Date.parse(row.ended_at);
    if (!Number.isFinite(recordStart) || !Number.isFinite(recordEnd) || recordEnd <= recordStart) continue;

    const clipStart = Math.max(recordStart, rangeStart);
    const clipEnd = Math.min(recordEnd, rangeEnd);
    if (clipEnd <= clipStart) continue;

    // First day whose end is after the clipped start.
    let low = 0;
    let high = days.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((days[mid] as DayBoundary).end <= clipStart) low = mid + 1;
      else high = mid;
    }
    const countedPeriods = new Set<string>();
    for (let index = low; index < days.length; index += 1) {
      const day = days[index] as DayBoundary;
      if (day.start >= clipEnd) break;
      const start = Math.max(clipStart, day.start);
      const end = Math.min(clipEnd, day.end);
      if (end <= start) continue;
      const period =
        args.group_by === 'day'
          ? day.date
          : args.group_by === 'week'
            ? mondayOf(day.date)
            : 'total';
      // A record counts once per period even when it spans several days of a week or the total.
      const firstPortion = !countedPeriods.has(period);
      countedPeriods.add(period);
      accumulate(byPeriod, period, row.activity, start, end, firstPortion);
    }
  }

  const periods = [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, byActivity]) => ({
      period,
      activities: [...byActivity.entries()]
        .map(([activity, acc]) => {
          const entry: ActivityTimeResult['periods'][number]['activities'][number] = {
            activity,
            minutes: Math.round(acc.ms / 60_000),
            records: acc.records,
          };
          if (args.group_by === 'day') {
            entry.first_start = localHHmm(acc.firstStart, timeZone);
            entry.last_end = localHHmm(acc.lastEnd, timeZone);
          }
          return entry;
        })
        .sort((a, b) => b.minutes - a.minutes || a.activity.localeCompare(b.activity)),
    }));

  return {
    time_zone: timeZone,
    synced_at: status.synced_at,
    last_error: status.last_error,
    periods,
  };
}
