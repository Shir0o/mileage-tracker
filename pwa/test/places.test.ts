import { describe, expect, it } from 'vitest';
import type { Place } from '../src/api';
import { haversineMeters, labelFor, placeFor, shortAddress } from '../src/places';

function makePlace(overrides: Partial<Place> = {}): Place {
  return {
    id: 'place-1',
    name: 'Home',
    lat: 47.6062,
    lng: -122.3321,
    radius_m: 150,
    address: null,
    suggested_category: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** ~111 m per 0.001° of latitude. */
const NORTH_100M = 0.0009;

describe('haversineMeters', () => {
  it('is zero for the same point and symmetric', () => {
    expect(haversineMeters(47.6, -122.3, 47.6, -122.3)).toBe(0);
    const ab = haversineMeters(47.6, -122.3, 47.7, -122.4);
    expect(haversineMeters(47.7, -122.4, 47.6, -122.3)).toBeCloseTo(ab, 6);
  });

  it('measures about 111 km per degree of latitude', () => {
    expect(haversineMeters(0, 0, 1, 0)).toBeGreaterThan(111_000);
    expect(haversineMeters(0, 0, 1, 0)).toBeLessThan(111_400);
  });
});

describe('placeFor', () => {
  const home = makePlace();

  it('matches inside the radius and not outside it', () => {
    expect(placeFor(home.lat + NORTH_100M, home.lng, [home])).toBe(home);
    expect(placeFor(home.lat + NORTH_100M * 2, home.lng, [home])).toBeNull();
  });

  it('honours each place radius', () => {
    const wide = makePlace({ id: 'wide', radius_m: 500 });
    expect(placeFor(home.lat + NORTH_100M * 3, home.lng, [wide])).toBe(wide);
  });

  it('picks the nearest of several matches', () => {
    const near = makePlace({ id: 'near', name: 'Near' });
    const far = makePlace({ id: 'far', name: 'Far', lat: home.lat + 0.0005, radius_m: 1000 });
    expect(placeFor(home.lat, home.lng, [far, near])).toBe(near);
  });

  it('matches any spot of a place that holds more than one', () => {
    const campus = makePlace({
      id: 'campus',
      name: 'Campus',
      extra_pins: [{ id: 'lot', lat: home.lat + 0.004, lng: home.lng, radius_m: 150 }],
    });
    expect(placeFor(home.lat + 0.004, home.lng, [campus])).toBe(campus);
    expect(placeFor(home.lat, home.lng, [campus])).toBe(campus);
    expect(placeFor(home.lat + 0.002, home.lng, [campus])).toBeNull();
  });

  it('returns null without coordinates or places', () => {
    expect(placeFor(null, null, [home])).toBeNull();
    expect(placeFor(undefined, 1, [home])).toBeNull();
    expect(placeFor(home.lat, home.lng, [])).toBeNull();
  });
});

describe('labelFor', () => {
  const home = makePlace();
  const trip = {
    start_lat: home.lat,
    start_lng: home.lng,
    start_address: '1420 Alder Ave, Seattle',
    end_lat: 1,
    end_lng: 1,
    end_address: '9 Elm St',
  };

  it('names a matched stop and keeps its address', () => {
    expect(labelFor(trip, 'start', [home])).toEqual({
      name: 'Home',
      address: '1420 Alder Ave, Seattle',
      place: home,
    });
  });

  it('falls back to the address when nothing matches', () => {
    expect(labelFor(trip, 'end', [home])).toEqual({ name: '9 Elm St', address: null, place: null });
  });

  it('has no name when there is neither a place nor an address', () => {
    expect(labelFor({ ...trip, end_address: null }, 'end', [home])).toEqual({
      name: null,
      address: null,
      place: null,
    });
  });

  it('prefers an edited address and drops an address equal to the name', () => {
    expect(labelFor(trip, 'start', [home], '  ')).toMatchObject({ name: 'Home', address: null });
    expect(labelFor(trip, 'start', [home], 'Home')).toMatchObject({ name: 'Home', address: null });
    expect(labelFor(trip, 'end', [home], 'Edited')).toMatchObject({ name: 'Edited' });
  });
});

describe('shortAddress', () => {
  it('keeps the street line as the name and the town as the detail', () => {
    expect(shortAddress('815 N Bristol St, Santa Ana, CA 92703, USA')).toEqual({
      name: '815 N Bristol St',
      detail: 'Santa Ana',
    });
  });

  it('drops a state, ZIP or country that follows the street line', () => {
    expect(shortAddress('1 Main St, CA 92703, USA')).toEqual({ name: '1 Main St', detail: null });
    expect(shortAddress('1 Main St, 92703')).toEqual({ name: '1 Main St', detail: null });
    expect(shortAddress('1 Main St, United States')).toEqual({ name: '1 Main St', detail: null });
  });

  it('handles a one-part address, stray commas and blanks', () => {
    expect(shortAddress('Home St')).toEqual({ name: 'Home St', detail: null });
    expect(shortAddress(' , 12 Pine Rd ,, Tacoma ,')).toEqual({ name: '12 Pine Rd', detail: 'Tacoma' });
    expect(shortAddress('   ')).toBeNull();
    expect(shortAddress(null)).toBeNull();
  });
});
