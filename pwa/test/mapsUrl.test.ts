import { describe, expect, it } from 'vitest';
import { mapsDirectionsUrl } from '../src/components/reviewFormat';

const none = { start_lat: null, start_lng: null, end_lat: null, end_lng: null };

describe('mapsDirectionsUrl', () => {
  it('prefers captured coordinates', () => {
    const url = mapsDirectionsUrl(
      { start_lat: 37.7749, start_lng: -122.4194, end_lat: 37.8044, end_lng: -122.2712 },
      '1420 Alder Ave',
      'Office',
    );
    expect(url).toBe(
      'https://www.google.com/maps/dir/?api=1&origin=37.7749%2C-122.4194&destination=37.8044%2C-122.2712',
    );
  });

  it('falls back to addresses and skips an unknown end', () => {
    expect(mapsDirectionsUrl(none, '1420 Alder Ave', ' ')).toBe(
      'https://www.google.com/maps/dir/?api=1&origin=1420+Alder+Ave',
    );
  });

  it('returns null when neither end is known', () => {
    expect(mapsDirectionsUrl(none, '', '')).toBeNull();
  });
});
