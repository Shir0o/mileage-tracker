import { describe, expect, it } from 'vitest';
import type { Place, Trip } from '../src/api';
import {
  needsLookup,
  proposedAddress,
  proposedName,
  suggestPlaces,
  type PlaceSuggestion,
} from '../src/placeSuggestions';
import type { TimelineVisit } from '../src/timeline';
import type { StopMatch } from '../src/timelineMatch';

const MARKET = { lat: 40.01, lng: -105.27 };
const LIBRARY = { lat: 40.02, lng: -105.28 };
const CAFE = { lat: 40.03, lng: -105.29 };

function visit(at: { lat: number; lng: number }, placeId: string, day: number, extra: Partial<TimelineVisit> = {}): TimelineVisit {
  const start = new Date(Date.UTC(2026, 11, day, 18));
  return {
    started_at: start.toISOString(),
    ended_at: new Date(start.getTime() + 3_600_000).toISOString(),
    lat: at.lat,
    lng: at.lng,
    place_id: placeId,
    name: null,
    address: null,
    ...extra,
  };
}

function match(tripId: string, stop: 'start' | 'end', at: TimelineVisit): StopMatch {
  return { trip: { id: tripId } as Trip, stop, visit: at, distance_m: 30, gap_min: 2 };
}

const place = (at: { lat: number; lng: number }): Place => ({
  id: 'p1',
  name: 'Library',
  lat: at.lat,
  lng: at.lng,
  radius_m: 150,
  address: '1 Library Sq, Springfield, CO',
  suggested_category: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});

describe('suggestPlaces', () => {
  const marketVisits = [1, 2, 3].map((day) => visit(MARKET, 'ChIJmarket', day));
  const libraryVisits = [4, 5].map((day) => visit(LIBRARY, 'ChIJlibrary', day));
  const cafeVisit = visit(CAFE, 'ChIJcafe', 6);
  const matches = [
    match('t1', 'end', marketVisits[0]),
    match('t2', 'start', marketVisits[0]),
    match('t3', 'end', marketVisits[1]),
    // A drive that both starts and ends at the market counts once.
    match('t3', 'start', marketVisits[2]),
    match('t4', 'end', libraryVisits[0]),
    match('t5', 'end', libraryVisits[1]),
    match('t6', 'end', cafeVisit),
  ];
  const visits = [...marketVisits, ...libraryVisits, cafeVisit, visit(MARKET, 'ChIJmarket', 9)];

  it('ranks places by drives, counts visits, and drops one-off stops', () => {
    const suggestions = suggestPlaces(matches, visits, []);
    expect(suggestions.map((item) => [item.key, item.drive_count, item.visit_count])).toEqual([
      ['ChIJmarket', 3, 4],
      ['ChIJlibrary', 2, 2],
    ]);
    expect(suggestions[0].last_visit_at).toBe('2026-12-09T18:00:00.000Z');
  });

  it('leaves out places a saved place already covers', () => {
    const suggestions = suggestPlaces(matches, visits, [place({ lat: LIBRARY.lat + 0.0005, lng: LIBRARY.lng })]);
    expect(suggestions.map((item) => item.key)).toEqual(['ChIJmarket']);
  });

  it('takes the name and address the export gives', () => {
    const takeout = [1, 2].map((day) =>
      visit(CAFE, 'ChIJcafe', day, { name: 'Corner Cafe', address: '20 Cafe Ln, Springfield, CO', semantic_type: 'TYPE_WORK' }),
    );
    const [suggestion] = suggestPlaces([match('a', 'end', takeout[0]), match('b', 'end', takeout[1])], takeout, []);
    expect(suggestion.timeline_name).toBe('Corner Cafe');
    expect(suggestion.timeline_address).toBe('20 Cafe Ln, Springfield, CO');

    const work = [1, 2].map((day) => visit(CAFE, 'ChIJwork', day, { semantic_type: 'INFERRED_WORK' }));
    const [marked] = suggestPlaces([match('a', 'end', work[0]), match('b', 'end', work[1])], work, []);
    expect(marked.timeline_name).toBe('Work');
  });
});

describe('proposedName and proposedAddress', () => {
  const bare: PlaceSuggestion = {
    key: 'ChIJmarket',
    visit: visit(MARKET, 'ChIJmarket', 1),
    drive_count: 6,
    visit_count: 9,
    last_visit_at: '2026-12-01T18:00:00.000Z',
    timeline_name: null,
    timeline_address: null,
  };

  it('is empty until a lookup or an export says something', () => {
    expect(proposedName(bare, new Map(), new Map())).toBe('');
    expect(proposedAddress(bare, new Map())).toBe('');
    expect(needsLookup(bare, new Map())).toBe(true);
  });

  it('prefers the looked-up place name, else the street line', () => {
    const looked = new Map([['ChIJmarket', '500 Example Blvd, Springfield, CO 80301']]);
    expect(proposedAddress(bare, looked)).toBe('500 Example Blvd, Springfield, CO 80301');
    expect(proposedName(bare, looked, new Map())).toBe('500 Example Blvd');
    expect(proposedName(bare, looked, new Map([['ChIJmarket', 'Harbor Market']]))).toBe('Harbor Market');
    expect(needsLookup(bare, looked)).toBe(false);
  });

  it('keeps the export’s own name first', () => {
    const named = { ...bare, timeline_name: 'Home', timeline_address: '12 Elm St, Springfield, CO' };
    expect(proposedName(named, new Map(), new Map([['ChIJmarket', 'Harbor Market']]))).toBe('Home');
    expect(needsLookup(named, new Map())).toBe(false);
  });
});
