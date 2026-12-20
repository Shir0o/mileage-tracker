import { describe, expect, it } from 'vitest';
import type { Place, Trip } from '../src/api';
import {
  MAX_TRIP_SUGGESTIONS,
  prefillFromTrip,
  suggestTrips,
  suggestionLabel,
} from '../src/tripSuggestions';

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 't1',
    vehicle_name: 'Blue Subaru',
    started_at: '2026-12-16T09:30:00',
    ended_at: '2026-12-16T10:00:00',
    start_lat: null,
    start_lng: null,
    end_lat: null,
    end_lng: null,
    start_address: 'Home',
    end_address: 'Client office',
    distance_miles: 12.4,
    encoded_polyline: null,
    category: 'business',
    purpose_note: 'Quarterly review',
    review_status: 'reviewed',
    distance_source: 'manual',
    trigger_source: 'manual',
    captured_at: '2026-12-16T10:01:00Z',
    reviewed_at: '2026-12-16T10:02:00Z',
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

describe('tripSuggestions', () => {
  it('matches fuzzy address, note, category and date/time', () => {
    const office = trip();
    const personal = trip({
      id: 't2',
      start_address: 'Grocery store',
      end_address: 'Home',
      category: 'personal',
      purpose_note: 'Weekly shop',
      started_at: '2026-12-15T18:00:00',
      ended_at: '2026-12-15T18:20:00',
    });

    expect(suggestTrips([office, personal], 'clint offce').map((t) => t.id)).toEqual(['t1']);
    expect(suggestTrips([office, personal], 'quartrly').map((t) => t.id)).toEqual(['t1']);
    expect(suggestTrips([office, personal], 'personal').map((t) => t.id)).toEqual(['t2']);
    expect(suggestTrips([office, personal], '2026-12-15').map((t) => t.id)).toEqual(['t2']);
    expect(suggestTrips([office, personal], '9:30').map((t) => t.id)).toEqual(['t1']);
  });

  it('matches saved place names for either stop', () => {
    const clinic: Place = {
      id: 'p-clinic',
      name: 'Northgate Clinic',
      lat: 47.6,
      lng: -122.3,
      radius_m: 150,
      address: null,
      suggested_category: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };
    const gym: Place = { ...clinic, id: 'p-gym', name: 'Silver Lake Gym', lat: 47.7, lng: -122.4 };
    const toClinic = trip({
      id: 't1',
      start_lat: 47.6,
      start_lng: -122.3,
      start_address: '1420 Alder Ave',
      end_lat: 47.7,
      end_lng: -122.4,
      end_address: '9 Elm St',
    });
    const elsewhere = trip({
      id: 't2',
      start_address: 'Grocery store',
      end_address: 'Home',
      purpose_note: 'Weekly shop',
      started_at: '2026-12-15T18:00:00',
      ended_at: '2026-12-15T18:20:00',
    });

    expect(suggestTrips([toClinic, elsewhere], 'Northgate', [clinic, gym]).map((t) => t.id)).toEqual([
      't1',
    ]);
    expect(suggestTrips([toClinic, elsewhere], 'silver', [clinic, gym]).map((t) => t.id)).toEqual([
      't1',
    ]);
    expect(suggestTrips([toClinic, elsewhere], 'Northgate')).toEqual([]);
  });

  it('returns recent drives when the query is empty and caps results', () => {
    const trips = Array.from({ length: 8 }, (_, index) =>
      trip({
        id: `t${index}`,
        started_at: `2026-12-${String(10 + index).padStart(2, '0')}T09:00:00`,
      }),
    );
    const result = suggestTrips(trips, '');
    expect(result).toHaveLength(MAX_TRIP_SUGGESTIONS);
    expect(result[0].id).toBe('t7');
  });

  it('prefills every form field from a past drive', () => {
    const prefill = prefillFromTrip(trip());
    expect(prefill).toEqual({
      date: '2026-12-16',
      start_time: '09:30',
      end_time: '10:00',
      miles: '12.4',
      start_address: 'Home',
      end_address: 'Client office',
      category: 'business',
      purpose_note: 'Quarterly review',
      vehicle_name: 'Blue Subaru',
    });
    expect(suggestionLabel(trip())).toBe('2026-12-16 · 09:30');
  });
});
