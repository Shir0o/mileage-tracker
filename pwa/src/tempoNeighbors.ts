import type { TempoRecord } from './api';
import { tripSpan, type TempoMatch, type TempoTripWindow } from './tempoMatch';

/**
 * Where a Tempo entry sits: before or after the drive, between two drives of
 * one outing, or during a drive that was never logged as driving.
 */
export type TempoPosition = 'before' | 'during' | 'between' | 'after';

export interface TempoNeighbor {
  record: TempoRecord;
  position: TempoPosition;
}

const MINUTE_MS = 60_000;

/** An entry further than this from the drive says nothing about it. */
export const MAX_NEIGHBOR_GAP_MS = 2 * 60 * MINUTE_MS;

/** Tempo's activity for time on the road. */
const DRIVING_ACTIVITY = 'commute';

/** A readable Tempo record with its bounds in ms. */
export interface TempoEntry {
  record: TempoRecord;
  start: number;
  end: number;
}

interface Span {
  start: number;
  end: number;
}

function commentOf(record: TempoRecord): string {
  return (record.comment ?? '').trim();
}

function isDriving(record: TempoRecord): boolean {
  return record.activity.trim().toLowerCase() === DRIVING_ACTIVITY;
}

/**
 * The log as it reads to its owner: oldest first, unreadable and repeated
 * records dropped, and one activity that Tempo saved in pieces (it splits at
 * midnight) joined back together when the pieces touch and say the same thing.
 */
export function tempoEntries(records: readonly TempoRecord[]): TempoEntry[] {
  const sorted = records
    .map((record) => ({ record, start: Date.parse(record.started_at), end: Date.parse(record.ended_at) }))
    .filter((entry) => Number.isFinite(entry.start) && Number.isFinite(entry.end) && entry.end >= entry.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const entries: TempoEntry[] = [];
  for (const entry of sorted) {
    const last = entries[entries.length - 1];
    if (
      last !== undefined &&
      last.record.activity === entry.record.activity &&
      commentOf(last.record) === commentOf(entry.record) &&
      entry.start - last.end <= MINUTE_MS
    ) {
      if (entry.end > last.end) {
        last.end = entry.end;
        last.record = { ...last.record, ended_at: entry.record.ended_at };
      }
    } else {
      entries.push({ ...entry });
    }
  }
  return entries;
}

function overlapOf(entry: TempoEntry, span: Span): number {
  return Math.min(entry.end, span.end) - Math.max(entry.start, span.start);
}

/** The stretch of the log that is one drive. Its neighbors sit outside it. */
interface DriveBlock extends Span {
  /** The entry the drive falls in, when that entry isn't driving. */
  during: TempoEntry | null;
}

/**
 * Finds a drive in the log.
 *
 * GPS and Tempo times differ by a few minutes, so a driving entry counts when
 * the overlap is at least half of the drive or half of the entry. That keeps a
 * neighboring drive's entry out, and takes in both halves of a drive with a
 * logged stop. Without one, a driving entry tapped late counts from a quarter of
 * the drive, then any entry holding at least half of it, then the drive's times.
 */
function driveBlock(entries: readonly TempoEntry[], span: Span): DriveBlock {
  const overlapping = entries.filter((entry) => overlapOf(entry, span) > 0);
  const largestFirst = (a: TempoEntry, b: TempoEntry) => overlapOf(b, span) - overlapOf(a, span);
  const driving = overlapping.filter((entry) => isDriving(entry.record)).sort(largestFirst);
  const half = (span.end - span.start) / 2;
  const main = driving.filter(
    (entry) => overlapOf(entry, span) >= half || overlapOf(entry, span) >= (entry.end - entry.start) / 2,
  );
  if (main.length > 0) {
    return {
      start: Math.min(...main.map((entry) => entry.start)),
      end: Math.max(...main.map((entry) => entry.end)),
      during: null,
    };
  }
  if (driving.length > 0 && overlapOf(driving[0], span) >= half / 2) {
    return { start: driving[0].start, end: driving[0].end, during: null };
  }
  const holding = overlapping.filter((entry) => overlapOf(entry, span) >= half).sort(largestFirst);
  return holding.length > 0
    ? { start: holding[0].start, end: holding[0].end, during: holding[0] }
    : { ...span, during: null };
}

/** Skips what can't explain a drive: other driving without a note, and taps shorter than a minute. */
function isWorthShowing(entry: TempoEntry): boolean {
  return commentOf(entry.record) !== '' || (!isDriving(entry.record) && entry.end - entry.start >= MINUTE_MS);
}

/** Whether `record` is `entry`, or one of the pieces it was joined from. */
function isPartOf(record: TempoRecord, entry: TempoEntry): boolean {
  return (
    record.activity === entry.record.activity &&
    Date.parse(record.started_at) >= entry.start &&
    Date.parse(record.ended_at) <= entry.end
  );
}

export interface TempoAround {
  /** The drive's own entry, when it has a note. */
  match: TempoMatch | null;
  /** Everything else worth reading around it, oldest first. */
  neighbors: TempoNeighbor[];
}

/**
 * What the owner logged around a drive: the entry before it and the entry after
 * it. Given all the drives of one outing, also the entries between them, each
 * listed once. An entry more than two hours from its drive is left out, as is a
 * side with nothing logged.
 *
 * `match` is the noted entry already offered for the current drive. It is never
 * listed twice: a neighbor that only runs into the drive stays a neighbor.
 */
export function tempoAround(
  trips: readonly TempoTripWindow[],
  entries: readonly TempoEntry[],
  match: TempoMatch | null,
): TempoAround {
  const blocks = trips
    .map((trip) => tripSpan(trip))
    .filter((span) => span !== null)
    .map((span) => driveBlock(entries, span));
  const shown = entries.filter(isWorthShowing);
  const found = new Map<TempoEntry, TempoPosition>();
  const firstStart = Math.min(...blocks.map((block) => block.start));
  const lastEnd = Math.max(...blocks.map((block) => block.end));
  for (const block of blocks) {
    const before = shown.filter((entry) => entry.start < block.start && entry.end < block.end).at(-1);
    const after = shown.find((entry) => entry.start > block.start && entry.end > block.end);
    if (before !== undefined && block.start - before.end <= MAX_NEIGHBOR_GAP_MS) {
      found.set(before, before.start < firstStart ? 'before' : 'between');
    }
    if (after !== undefined && after.start - block.end <= MAX_NEIGHBOR_GAP_MS) {
      found.set(after, after.end > lastEnd ? 'after' : 'between');
    }
  }
  for (const { during } of blocks) {
    if (during !== null && isWorthShowing(during)) {
      found.set(during, 'during');
    }
  }

  let ownMatch = match;
  if (match !== null) {
    for (const [entry, position] of found) {
      if (!isPartOf(match.record, entry)) {
        continue;
      }
      if (position === 'during' || isDriving(match.record)) {
        found.delete(entry);
      } else {
        ownMatch = null;
      }
    }
  }
  return {
    match: ownMatch,
    neighbors: [...found]
      .sort(([a], [b]) => a.start - b.start)
      .map(([{ record }, position]) => ({ record, position })),
  };
}
