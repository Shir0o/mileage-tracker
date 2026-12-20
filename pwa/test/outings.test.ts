import { describe, expect, it } from 'vitest';
import { distanceMeters, groupOutings, homeAnchors, type OutingTrip } from '../src/outings';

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

const HOME = { lat: 33.7651, lng: -117.8676 };
const BRISTOL = { lat: 33.7745, lng: -117.8859 };
const MCCRORY = { lat: 33.8040, lng: -117.8330 };
const PACIFIC = { lat: 33.7790, lng: -117.8960 };
const PACIFIC_NEAR = { lat: 33.7791, lng: -117.8961 };

function leg(
  id: string,
  start: string,
  end: string,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  miles: number,
): OutingTrip {
  return {
    id,
    started_at: start,
    ended_at: end,
    distance_miles: miles,
    start_lat: from.lat,
    start_lng: from.lng,
    end_lat: to.lat,
    end_lng: to.lng,
  };
}

function ownersDay(day = 10): OutingTrip[] {
  return [
    leg('t1', at(11, 3, day), at(11, 15, day), HOME, BRISTOL, 1.7),
    leg('t2', at(11, 40, day), at(11, 52, day), BRISTOL, HOME, 7.1),
    leg('t3', at(15, 17, day), at(15, 40, day), HOME, HOME, 6.1),
    leg('t4', at(16, 35, day), at(17, 0, day), HOME, MCCRORY, 7.1),
    leg('t5', at(20, 35, day), at(20, 55, day), MCCRORY, PACIFIC, 7.9),
    leg('t6', at(20, 58, day), at(20, 58, day), PACIFIC_NEAR, PACIFIC_NEAR, 0),
    leg('t7', at(21, 20, day), at(21, 30, day), PACIFIC, HOME, 1.6),
  ];
}

describe('groupOutings with home', () => {
  const places = [{ name: 'Home', ...HOME, radius_m: 100 }];

  it("ends an outing on arriving home (owner's real day)", () => {
    const outings = groupOutings(ownersDay(), homeAnchors(places, []));
    expect(outings.get('t1')?.ids).toEqual(['t1', 't2']);
    expect(outings.get('t4')?.ids).toEqual(['t4', 't5', 't6', 't7']);
    expect(outings.has('t3')).toBe(false);
    expect(outings.size).toBe(6);
  });

  it('keeps the old behaviour without home anchors', () => {
    expect(groupOutings(ownersDay()).get('t1')?.ids).toHaveLength(7);
  });
});

describe('homeAnchors', () => {
  it('prefers saved places named home, trimmed and case-insensitive', () => {
    const anchors = homeAnchors(
      [
        { name: 'Shop', lat: 1, lng: 1, radius_m: 50 },
        { name: ' home ', ...HOME, radius_m: 80 },
      ],
      ownersDay(),
    );
    expect(anchors).toEqual([{ ...HOME, radius_m: 80 }]);
  });

  it('infers home from first starts and last ends across two or more days', () => {
    const anchors = homeAnchors([], [...ownersDay(10), ...ownersDay(11).map((t) => ({ ...t, id: `${t.id}b` }))]);
    expect(anchors).toHaveLength(1);
    expect(anchors[0].radius_m).toBe(150);
    expect(distanceMeters(anchors[0].lat, anchors[0].lng, HOME.lat, HOME.lng)).toBeLessThan(5);
  });

  it('does not infer from a single day', () => {
    expect(homeAnchors([], ownersDay())).toEqual([]);
  });

  it('is empty when there is no data', () => {
    expect(homeAnchors([], [])).toEqual([]);
    expect(homeAnchors([], [drive('a', at(8, 0), at(8, 30))])).toEqual([]);
  });
});
