import { describe, expect, it } from 'vitest';
import { groupOutings, type OutingTrip } from '../src/outings';

/** Local wall-clock time on 2026-03-10 (or another day), so day boundaries follow the machine zone. */
function at(hour: number, minute = 0, day = 10): string {
  return new Date(2026, 2, day, hour, minute).toISOString();
}

function drive(id: string, start: string, end: string | null, extra: Partial<OutingTrip> = {}): OutingTrip {
  return { id, started_at: start, ended_at: end, distance_miles: 2, ...extra };
}

describe('groupOutings', () => {
  it('groups same-day drives starting within four hours of the last end, whatever the input order', () => {
    const trips = [
      drive('c', at(11, 30), at(12, 0)),
      drive('a', at(9, 0), at(9, 30)),
      drive('b', at(10, 0), at(10, 40)),
    ];
    const outings = groupOutings(trips);
    const outing = outings.get('b');
    expect(outing?.ids).toEqual(['a', 'b', 'c']);
    expect(outings.get('a')).toBe(outing);
    expect(outings.get('c')).toBe(outing);
    expect(outing?.totalMiles).toBe(6);
    expect(outing?.firstStart).toBe(at(9, 0));
    expect(outing?.lastEnd).toBe(at(12, 0));
  });

  it('splits drives on different calendar days even when close in time', () => {
    const outings = groupOutings([
      drive('a', at(23, 0, 10), at(23, 30, 10)),
      drive('b', at(0, 10, 11), at(0, 40, 11)),
    ]);
    expect(outings.size).toBe(0);
  });

  it('splits when the gap after the last end is over four hours', () => {
    const outings = groupOutings([
      drive('a', at(8, 0), at(8, 30)),
      drive('b', at(12, 31), at(13, 0)),
      drive('c', at(13, 30), at(14, 0)),
    ]);
    expect(outings.has('a')).toBe(false);
    expect(outings.get('b')?.ids).toEqual(['b', 'c']);
  });

  it('keeps a gap of exactly four hours and uses the start when a drive has no end', () => {
    const outings = groupOutings([drive('a', at(8, 0), null), drive('b', at(12, 0), null)]);
    expect(outings.get('a')?.ids).toEqual(['a', 'b']);
    expect(outings.get('a')?.lastEnd).toBe(at(12, 0));
  });

  it('splits when the next start is far from the previous end, but not when coordinates are missing', () => {
    const near = { end_lat: 37.0, end_lng: -122.0 };
    const outings = groupOutings([
      drive('a', at(8, 0), at(8, 30), near),
      drive('b', at(9, 0), at(9, 30), { start_lat: 37.0005, start_lng: -122.0, end_lat: 37.1, end_lng: -122.0 }),
      drive('c', at(10, 0), at(10, 30), { start_lat: 37.5, start_lng: -122.0 }),
      drive('d', at(11, 0), at(11, 30)),
    ]);
    expect(outings.get('a')?.ids).toEqual(['a', 'b']);
    expect(outings.get('c')?.ids).toEqual(['c', 'd']);
  });

  it('does not report single drives as outings', () => {
    expect(groupOutings([drive('a', at(8, 0), at(8, 30))]).size).toBe(0);
    expect(groupOutings([]).size).toBe(0);
  });
});
