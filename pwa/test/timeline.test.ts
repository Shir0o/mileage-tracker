import { describe, expect, it } from 'vitest';
import {
  parseLatLng,
  parseTimeline,
  parseTimelineText,
  semanticLabel,
  timelineMapsUrl,
  TimelineFormatError,
} from '../src/timeline';

describe('parseLatLng', () => {
  it('reads the device, iOS and plain forms', () => {
    expect(parseLatLng('33.7455°, -117.8677°')).toEqual({ lat: 33.7455, lng: -117.8677 });
    expect(parseLatLng('geo:33.7455,-117.8677')).toEqual({ lat: 33.7455, lng: -117.8677 });
    expect(parseLatLng('33.7455,-117.8677')).toEqual({ lat: 33.7455, lng: -117.8677 });
  });

  it('rejects junk and impossible points', () => {
    expect(parseLatLng('somewhere')).toBeNull();
    expect(parseLatLng('95, 10')).toBeNull();
    expect(parseLatLng('0°, 0°')).toBeNull();
    expect(parseLatLng(42)).toBeNull();
  });
});

describe('parseTimeline', () => {
  it('reads visits from the Android on-device export and skips activities and broader levels', () => {
    const parsed = parseTimeline({
      semanticSegments: [
        {
          startTime: '2026-12-10T10:30:00.000-08:00',
          endTime: '2026-12-10T11:40:00.000-08:00',
          visit: {
            hierarchyLevel: 0,
            probability: 0.9,
            topCandidate: {
              placeId: 'ChIJclinic',
              semanticType: 'UNKNOWN',
              placeLocation: { latLng: '33.7455°, -117.8677°' },
            },
          },
        },
        {
          startTime: '2026-12-10T10:30:00.000-08:00',
          endTime: '2026-12-10T11:40:00.000-08:00',
          visit: {
            hierarchyLevel: 1,
            topCandidate: { placeId: 'ChIJcity', placeLocation: { latLng: '33.7°, -117.8°' } },
          },
        },
        {
          startTime: '2026-12-10T10:00:00.000-08:00',
          endTime: '2026-12-10T10:30:00.000-08:00',
          activity: {
            start: { latLng: '33.8°, -117.9°' },
            end: { latLng: '33.7455°, -117.8677°' },
            distanceMeters: 9000,
            topCandidate: { type: 'IN_PASSENGER_VEHICLE' },
          },
        },
        { startTime: '2026-12-10T09:00:00.000-08:00', endTime: '2026-12-10T10:00:00.000-08:00', timelinePath: [] },
      ],
      rawSignals: [],
    });

    expect(parsed.format).toBe('device');
    expect(parsed.visits).toEqual([
      {
        started_at: '2026-12-10T18:30:00.000Z',
        ended_at: '2026-12-10T19:40:00.000Z',
        lat: 33.7455,
        lng: -117.8677,
        place_id: 'ChIJclinic',
        name: null,
        address: null,
        semantic_type: 'UNKNOWN',
      },
    ]);
  });

  it('reads the iOS export', () => {
    const parsed = parseTimeline([
      {
        startTime: '2026-12-10T10:30:00.000-08:00',
        endTime: '2026-12-10T11:40:00.000-08:00',
        visit: { hierarchyLevel: '0', topCandidate: { placeID: 'ChIJios', placeLocation: 'geo:33.1,-117.2' } },
      },
      { startTime: '2026-12-10T10:00:00.000-08:00', endTime: '2026-12-10T10:30:00.000-08:00', activity: {} },
    ]);
    expect(parsed.format).toBe('ios');
    expect(parsed.visits).toHaveLength(1);
    expect(parsed.visits[0]).toMatchObject({ lat: 33.1, lng: -117.2, place_id: 'ChIJios' });
  });

  it('reads Takeout semantic history, keeping its address and name', () => {
    const parsed = parseTimeline({
      timelineObjects: [
        {
          placeVisit: {
            location: {
              latitudeE7: 337455000,
              longitudeE7: -1178677000,
              placeId: 'ChIJtakeout',
              address: '815 N Bristol St, Santa Ana, CA 92703, USA',
              name: 'Church in Santa Ana',
            },
            duration: { startTimestamp: '2023-04-02T17:00:00Z', endTimestamp: '2023-04-02T19:00:00Z' },
          },
        },
        { activitySegment: { distance: 1000 } },
      ],
    });
    expect(parsed.format).toBe('takeout');
    expect(parsed.visits[0]).toMatchObject({
      lat: 33.7455,
      lng: -117.8677,
      address: '815 N Bristol St, Santa Ana, CA 92703, USA',
      name: 'Church in Santa Ana',
    });
  });

  it('sorts visits oldest first', () => {
    const segment = (start: string, end: string, id: string) => ({
      startTime: start,
      endTime: end,
      visit: { topCandidate: { placeId: id, placeLocation: { latLng: '33.1°, -117.1°' } } },
    });
    const parsed = parseTimeline({
      semanticSegments: [
        segment('2026-12-11T10:00:00Z', '2026-12-11T11:00:00Z', 'b'),
        segment('2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z', 'a'),
      ],
    });
    expect(parsed.visits.map((visit) => visit.place_id)).toEqual(['a', 'b']);
  });

  it('refuses files that are not a Timeline export', () => {
    expect(() => parseTimeline({ trips: [] })).toThrow(TimelineFormatError);
    expect(() => parseTimelineText('not json')).toThrow(TimelineFormatError);
  });
});

describe('timelineMapsUrl', () => {
  it('opens the exact place when there is a place id', () => {
    expect(timelineMapsUrl({ lat: 33.1, lng: -117.2, place_id: 'ChIJx' })).toBe(
      'https://www.google.com/maps/search/?api=1&query=33.1%2C-117.2&query_place_id=ChIJx',
    );
  });
});

describe('semanticLabel', () => {
  it('reads Home and Work in every export spelling', () => {
    expect(semanticLabel('HOME')).toBe('Home');
    expect(semanticLabel('INFERRED_HOME')).toBe('Home');
    expect(semanticLabel('TYPE_WORK')).toBe('Work');
    expect(semanticLabel('Work')).toBe('Work');
    expect(semanticLabel('UNKNOWN')).toBeNull();
    expect(semanticLabel('SEARCHED_ADDRESS')).toBeNull();
    expect(semanticLabel(null)).toBeNull();
  });

  it('is carried on Takeout visits', () => {
    const parsed = parseTimeline({
      timelineObjects: [
        {
          placeVisit: {
            location: { latitudeE7: 337455000, longitudeE7: -1178677000, semanticType: 'TYPE_HOME' },
            duration: { startTimestamp: '2026-12-10T18:25:00Z', endTimestamp: '2026-12-10T19:40:00Z' },
          },
        },
      ],
    });
    expect(parsed.visits[0].semantic_type).toBe('TYPE_HOME');
  });
});
