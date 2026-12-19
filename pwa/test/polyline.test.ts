import { describe, expect, it } from 'vitest';
import { decodePolyline } from '../src/polyline';

describe('decodePolyline', () => {
  it("decodes Google's example", () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });
  it('returns [] for empty and tolerates truncation', () => {
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline('_p~iF~ps|U_ulL')).toEqual([[38.5, -120.2]]);
  });
});
