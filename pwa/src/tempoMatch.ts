import type { TempoRecord } from './api';

export type TempoCoverage = 'covers' | 'partial';

export interface TempoMatch {
  record: TempoRecord;
  coverage: TempoCoverage;
}

export interface TempoTripWindow {
  started_at: string;
  ended_at: string | null;
}

const MINUTE_MS = 60_000;

function hasComment(record: TempoRecord): boolean {
  return (record.comment ?? '').trim() !== '';
}

/** A drive's bounds in ms, or null without a readable start. A drive without an end time lasts one minute. */
export function tripSpan(trip: TempoTripWindow): { start: number; end: number } | null {
  const start = Date.parse(trip.started_at);
  if (!Number.isFinite(start)) {
    return null;
  }
  const end = trip.ended_at === null ? Number.NaN : Date.parse(trip.ended_at);
  return { start, end: Number.isFinite(end) && end > start ? end : start + MINUTE_MS };
}

/**
 * The Tempo record that best explains a drive, or null.
 *
 * A record qualifies when it overlaps at least half of the drive's duration or
 * contains the whole drive. A record with a comment beats one without, then the
 * largest overlap wins; a tie goes to the record that starts closest to the drive.
 * A drive without an end time is treated as one minute long.
 */
export function matchTempoRecord(
  trip: TempoTripWindow,
  records: readonly TempoRecord[],
): TempoMatch | null {
  const span = tripSpan(trip);
  if (span === null) {
    return null;
  }
  const { start, end } = span;
  const duration = end - start;

  let best: { record: TempoRecord; coverage: TempoCoverage; overlap: number; distance: number } | null =
    null;
  for (const record of records) {
    const recordStart = Date.parse(record.started_at);
    const recordEnd = Date.parse(record.ended_at);
    if (!Number.isFinite(recordStart) || !Number.isFinite(recordEnd)) {
      continue;
    }
    const overlap = Math.min(end, recordEnd) - Math.max(start, recordStart);
    if (overlap <= 0) {
      continue;
    }
    const covers = recordStart <= start && recordEnd >= end;
    if (!covers && overlap < duration / 2) {
      continue;
    }
    const candidate = {
      record,
      coverage: covers ? ('covers' as const) : ('partial' as const),
      overlap,
      distance: Math.abs(recordStart - start),
    };
    if (best === null || isBetter(candidate, best)) {
      best = candidate;
    }
  }
  return best === null ? null : { record: best.record, coverage: best.coverage };
}

function isBetter(
  a: { record: TempoRecord; overlap: number; distance: number },
  b: { record: TempoRecord; overlap: number; distance: number },
): boolean {
  const aComment = hasComment(a.record);
  const bComment = hasComment(b.record);
  if (aComment !== bComment) {
    return aComment;
  }
  if (a.overlap !== b.overlap) {
    return a.overlap > b.overlap;
  }
  return a.distance < b.distance;
}
