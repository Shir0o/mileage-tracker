import { describe, expect, it } from 'vitest';
import type { TempoRecord } from '../src/api';
import { matchTempoRecord } from '../src/tempoMatch';
import { tempoWindows } from '../src/components/useTempo';

function rec(start: string, end: string, comment: string | null, activity = 'Commute'): TempoRecord {
  return {
    activity,
    started_at: `2026-11-24T${start}:00.000Z`,
    ended_at: `2026-11-24T${end}:00.000Z`,
    comment,
    categories: null,
  };
}

const trip = { started_at: '2026-11-24T08:15:00.000Z', ended_at: '2026-11-24T08:45:00.000Z' };

describe('matchTempoRecord', () => {
  it('returns null with no records or no overlap', () => {
    expect(matchTempoRecord(trip, [])).toBeNull();
    expect(matchTempoRecord(trip, [rec('09:00', '10:00', 'Later')])).toBeNull();
  });

  it('reports a record containing the drive as covering', () => {
    const match = matchTempoRecord(trip, [rec('08:00', '09:00', 'Client visit')]);
    expect(match?.coverage).toBe('covers');
    expect(match?.record.comment).toBe('Client visit');
  });

  it('accepts a partial overlap of at least half the drive', () => {
    const match = matchTempoRecord(trip, [rec('08:30', '09:30', 'Half')]);
    expect(match?.coverage).toBe('partial');
  });

  it('rejects an overlap under half the drive unless it contains the drive', () => {
    expect(matchTempoRecord(trip, [rec('08:40', '09:30', 'Tiny')])).toBeNull();
  });

  it('prefers the larger overlap among commented records', () => {
    const match = matchTempoRecord(trip, [
      rec('08:30', '09:00', 'Small'),
      rec('08:10', '08:50', 'Big'),
    ]);
    expect(match?.record.comment).toBe('Big');
  });

  it('prefers a commented record over a bigger one without a comment', () => {
    const match = matchTempoRecord(trip, [
      rec('08:00', '09:00', null),
      rec('08:20', '08:45', 'Noted'),
    ]);
    expect(match?.record.comment).toBe('Noted');
    expect(matchTempoRecord(trip, [rec('08:00', '09:00', '  ')])?.record.comment).toBe('  ');
  });

  it('breaks ties by closest start', () => {
    const match = matchTempoRecord(trip, [
      rec('08:00', '08:45', 'Far'),
      rec('08:14', '08:46', 'Near'),
    ]);
    expect(match?.record.comment).toBe('Near');
  });

  it('treats a drive without an end as one minute long', () => {
    const open = { started_at: trip.started_at, ended_at: null };
    expect(matchTempoRecord(open, [rec('08:00', '09:00', 'Hi')])?.coverage).toBe('covers');
    expect(matchTempoRecord(open, [rec('09:00', '10:00', 'Hi')])).toBeNull();
  });
});

describe('tempoWindows', () => {
  it('pads by 12 hours and splits wide spans into chunks of at most 60 days', () => {
    expect(tempoWindows([])).toEqual([]);
    const one = tempoWindows([trip]);
    expect(one).toEqual([['2026-11-23T20:15:00.000Z', '2026-11-24T20:45:00.000Z']]);
    const wide = tempoWindows([
      { started_at: '2026-01-01T00:00:00.000Z', ended_at: '2026-01-01T00:30:00.000Z' },
      { started_at: '2026-06-01T00:00:00.000Z', ended_at: '2026-06-01T00:30:00.000Z' },
    ]);
    expect(wide.length).toBeGreaterThan(2);
    for (const [from, to] of wide) {
      expect(Date.parse(to) - Date.parse(from)).toBeLessThanOrEqual(60 * 86_400_000);
    }
  });
});
