import { describe, expect, it } from 'vitest';
import type { Place, PlaceSuggestion, Trip } from '../src/api';
import { addressKey, suggestionForStop } from '../src/placeSpots';

const SPOT: PlaceSuggestion = {
  key: '40.0100,-105.2700',
  lat: 40.01,
  lng: -105.27,
  radius_m: 100,
  drive_count: 6,
  unreviewed_count: 1,
  last_at: '2026-12-18T18:00:00.000Z',
  address: '500 Example Blvd, Springfield, CO 80301',
  other_addresses: ['500 Example Boulevard, Springfield'],
};

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    vehicle_name: 'Car',
    started_at: '2026-12-18T17:00:00.000Z',
    ended_at: '2026-12-18T17:30:00.000Z',
    start_lat: 40.1,
    start_lng: -105.1,
    end_lat: 40.0103,
    end_lng: -105.27,
    start_address: null,
    end_address: null,
    distance_miles: 4,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-12-18T17:31:00.000Z',
    reviewed_at: null,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

const place: Place = {
  id: 'p1',
  name: 'Market',
  lat: 40.01,
  lng: -105.27,
  radius_m: 150,
  address: null,
  suggested_category: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

describe('suggestionForStop', () => {
  it('matches a drive end within the spot', () => {
    expect(suggestionForStop(trip(), 'end', [SPOT], [])).toBe(SPOT);
    expect(suggestionForStop(trip({ end_lat: 40.02 }), 'end', [SPOT], [])).toBeNull();
  });

  it('offers nothing where a saved place already covers the end', () => {
    expect(suggestionForStop(trip(), 'end', [SPOT], [place])).toBeNull();
  });

  it('matches a drive with no GPS point by its address', () => {
    const typed = trip({ end_lat: null, end_lng: null, end_address: '500 Example Boulevard, Springfield, CO' });
    expect(suggestionForStop(typed, 'end', [SPOT], [])).toBe(SPOT);
    expect(suggestionForStop(trip({ end_lat: null, end_lng: null }), 'end', [SPOT], [])).toBeNull();
  });
});

describe('addressKey', () => {
  it('reads street words the same', () => {
    expect(addressKey('12 North Elm Street, Springfield, CO')).toBe(addressKey('12 N Elm St, Springfield'));
  });
});
