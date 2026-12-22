import { describe, expect, it } from 'vitest';
import type { Place, Trip } from '../src/api';
import type { TimelineVisit } from '../src/timeline';
import {
  addressKey,
  matchTimelineStops,
  proposeChanges,
  sameAddress,
  timelineRange,
  visitLookupKey,
  visitsNeedingLookup,
} from '../src/timelineMatch';

const CLINIC = { lat: 33.7455, lng: -117.8677 };
const HOME = { lat: 33.8, lng: -117.9 };

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    vehicle_name: 'Accord',
    started_at: '2026-12-10T18:00:00.000Z',
    ended_at: '2026-12-10T18:28:00.000Z',
    start_lat: HOME.lat + 0.0002,
    start_lng: HOME.lng,
    // About 220 m from the clinic: a neighbouring lot.
    end_lat: CLINIC.lat + 0.002,
    end_lng: CLINIC.lng,
    start_address: '1 Home St, Orange, CA',
    end_address: '900 Wrong Ave, Santa Ana, CA',
    distance_miles: 6,
    encoded_polyline: null,
    category: 'business',
    purpose_note: 'Visit',
    review_status: 'reviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-12-10T18:30:00.000Z',
    reviewed_at: '2026-12-11T00:00:00.000Z',
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

function makeVisit(overrides: Partial<TimelineVisit> = {}): TimelineVisit {
  return {
    started_at: '2026-12-10T18:25:00.000Z',
    ended_at: '2026-12-10T19:40:00.000Z',
    lat: CLINIC.lat,
    lng: CLINIC.lng,
    place_id: 'ChIJclinic',
    name: null,
    address: null,
    ...overrides,
  };
}

const homeVisit = makeVisit({
  started_at: '2026-12-10T02:00:00.000Z',
  ended_at: '2026-12-10T17:58:00.000Z',
  lat: HOME.lat,
  lng: HOME.lng,
  place_id: 'ChIJhome',
});

describe('matchTimelineStops', () => {
  it('matches a drive end to the visit that began as it ended, and its start to the one that ended', () => {
    const trip = makeTrip();
    const matches = matchTimelineStops([trip], [homeVisit, makeVisit()]);
    expect(matches.map((match) => [match.stop, match.visit.place_id])).toEqual([
      ['start', 'ChIJhome'],
      ['end', 'ChIJclinic'],
    ]);
    const end = matches[1];
    expect(end.distance_m).toBeGreaterThan(200);
    expect(end.gap_min).toBe(3);
  });

  it('ignores visits outside the time window or too far away', () => {
    const trip = makeTrip();
    const late = makeVisit({ started_at: '2026-12-10T20:00:00.000Z', ended_at: '2026-12-10T21:00:00.000Z' });
    const far = makeVisit({ lat: 34.2, lng: -118.4 });
    expect(matchTimelineStops([trip], [late, far])).toEqual([]);
  });

  it('picks the visit closest in time', () => {
    const trip = makeTrip();
    const gas = makeVisit({ started_at: '2026-12-10T18:40:00.000Z', place_id: 'ChIJgas' });
    const matches = matchTimelineStops([trip], [gas, makeVisit()]);
    expect(matches.find((match) => match.stop === 'end')?.visit.place_id).toBe('ChIJclinic');
  });

  it('matches drives without GPS points on time alone, in a tighter window', () => {
    const trip = makeTrip({ start_lat: null, start_lng: null, end_lat: null, end_lng: null });
    expect(matchTimelineStops([trip], [makeVisit()])[0]).toMatchObject({ stop: 'end', distance_m: null });
    const later = makeVisit({ started_at: '2026-12-10T18:58:00.000Z' });
    expect(matchTimelineStops([trip], [later])).toEqual([]);
  });
});

describe('addressKey', () => {
  it('treats spelled-out and short street words, ZIPs and country as the same', () => {
    expect(sameAddress('815 North Bristol Street, Santa Ana, CA 92703', '815 N Bristol St, Santa Ana, CA 92703, USA')).toBe(
      true,
    );
    expect(addressKey('815 N. Bristol St., Santa Ana')).toBe('815 n bristol st, santa ana');
    expect(sameAddress('815 N Bristol St, Santa Ana', '817 N Bristol St, Santa Ana')).toBe(false);
  });
});

describe('proposeChanges', () => {
  const place: Place = {
    id: 'place-1',
    name: 'Home',
    lat: HOME.lat,
    lng: HOME.lng,
    radius_m: 150,
    address: '1 Home St, Orange, CA 92867',
    suggested_category: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  it('uses saved-place and looked-up addresses and skips ones that already read the same', () => {
    const trip = makeTrip();
    const matches = matchTimelineStops([trip], [homeVisit, makeVisit()]);
    expect(visitsNeedingLookup(matches, [place], new Map()).map((visit) => visit.place_id)).toEqual(['ChIJclinic']);

    const looked = new Map([[visitLookupKey(makeVisit()), '1200 Clinic Way, Santa Ana, CA 92705']]);
    const changes = proposeChanges(matches, [place], looked);
    // The start already reads like the saved place's address (ZIP aside), so only the end changes.
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      key: 'trip-1:end',
      stop: 'end',
      old_address: '900 Wrong Ave, Santa Ana, CA',
      new_address: '1200 Clinic Way, Santa Ana, CA 92705',
      source: 'openstreetmap',
      suggested: true,
    });
  });

  it('takes the address from a Takeout visit and does not preselect when the phone was already there', () => {
    const trip = makeTrip({ end_lat: CLINIC.lat, end_lng: CLINIC.lng, end_address: 'Clinic' });
    const visit = makeVisit({ address: '1200 Clinic Way, Santa Ana, CA 92705' });
    const changes = proposeChanges(matchTimelineStops([trip], [visit]), [], new Map());
    expect(changes[0]).toMatchObject({ source: 'timeline', suggested: false });
  });

  it('preselects stops that had no address', () => {
    const trip = makeTrip({ end_lat: CLINIC.lat, end_lng: CLINIC.lng, end_address: null });
    const visit = makeVisit({ address: '1200 Clinic Way, Santa Ana, CA 92705' });
    expect(proposeChanges(matchTimelineStops([trip], [visit]), [], new Map())[0]).toMatchObject({
      old_address: null,
      suggested: true,
    });
  });
});

describe('timelineRange', () => {
  it('pads the export range by an hour', () => {
    expect(timelineRange([homeVisit, makeVisit()])).toEqual({
      from: '2026-12-10T01:00:00.000Z',
      to: '2026-12-10T20:40:00.000Z',
    });
    expect(timelineRange([])).toBeNull();
  });
});
