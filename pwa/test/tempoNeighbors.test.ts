import { describe, expect, it } from 'vitest';
import type { TempoRecord } from '../src/api';
import { matchTempoRecord, type TempoTripWindow } from '../src/tempoMatch';
import { tempoAround, tempoEntries } from '../src/tempoNeighbors';

function at(time: string): string {
  // "+07:10" is the next day.
  return time.startsWith('+') ? `2026-11-25T${time.slice(1)}:00.000Z` : `2026-11-24T${time}:00.000Z`;
}

function rec(activity: string, start: string, end: string, comment: string | null = null): TempoRecord {
  return { activity, started_at: at(start), ended_at: at(end), comment, categories: null };
}

function drive(start: string, end: string | null): TempoTripWindow {
  return { started_at: at(start), ended_at: end === null ? null : at(end) };
}

/** What the box lists for a drive, as "position: activity". */
function around(trips: TempoTripWindow[], records: TempoRecord[], current = trips[trips.length - 1]) {
  const found = matchTempoRecord(current, records);
  const match = found !== null && (found.record.comment ?? '').trim() !== '' ? found : null;
  const result = tempoAround(trips, tempoEntries(records), match);
  return {
    match: result.match?.record.comment ?? null,
    list: result.neighbors.map(({ record, position }) => `${position}: ${record.activity}`),
    neighbors: result.neighbors,
  };
}

describe('tempoEntries', () => {
  it('joins an activity Tempo split at midnight', () => {
    const [entry, ...rest] = tempoEntries([
      rec('Sleep', '+00:00', '+07:10'),
      rec('Sleep', '23:40', '+00:00'),
    ]);
    expect(rest).toEqual([]);
    expect(entry.record).toMatchObject({ started_at: at('23:40'), ended_at: at('+07:10') });
  });

  it('keeps touching entries of one activity apart when their notes differ', () => {
    expect(
      tempoEntries([rec('Meeting', '08:00', '09:00', 'Acme'), rec('Meeting', '09:00', '10:00', 'Globex')]),
    ).toHaveLength(2);
  });

  it('drops repeated and unreadable records', () => {
    const lunch = rec('Lunch', '12:00', '13:00');
    expect(tempoEntries([lunch, { ...lunch }, { ...lunch, started_at: 'nope' }])).toHaveLength(1);
  });
});

describe('tempoAround', () => {
  const day = [
    rec('Coding', '07:00', '08:12'),
    rec('Commute', '08:12', '08:47'),
    rec('Lunch', '08:47', '10:00', 'with Robin Example'),
  ];

  it('finds the entries before and after a drive without a note', () => {
    expect(around([drive('08:15', '08:45')], day)).toMatchObject({
      match: null,
      list: ['before: Coding', 'after: Lunch'],
    });
  });

  it('allows for GPS and Tempo times a few minutes apart, either way', () => {
    expect(around([drive('08:08', '08:50')], day).list).toEqual(['before: Coding', 'after: Lunch']);
    expect(around([drive('08:20', '08:52')], day).list).toEqual(['before: Coding', 'after: Lunch']);
  });

  it('keeps a noted driving entry as the match, not a neighbor', () => {
    const noted = [day[0], rec('Commute', '08:12', '08:47', 'Depot run'), day[2]];
    expect(around([drive('08:15', '08:45')], noted)).toMatchObject({
      match: 'Depot run',
      list: ['before: Coding', 'after: Lunch'],
    });
  });

  it('lists a noted neighbor that runs into the drive once, as a neighbor', () => {
    // Commute was tapped late, so lunch covers most of a short drive.
    const late = [rec('Lunch', '08:00', '08:21', 'with Robin Example'), rec('Commute', '08:21', '08:26')];
    expect(around([drive('08:15', '08:25')], late)).toMatchObject({ match: null, list: ['before: Lunch'] });
  });

  it('shows the entry a drive falls in when it was never logged as driving', () => {
    const forgot = [rec('Coding', '07:00', '08:00'), rec('Errands', '08:00', '09:00'), rec('Nap', '09:00', '10:00')];
    expect(around([drive('08:15', '08:45')], forgot).list).toEqual([
      'before: Coding',
      'during: Errands',
      'after: Nap',
    ]);
  });

  it('does not take the tail of an earlier drive for this one', () => {
    const forgot = [rec('Lunch', '07:00', '08:00'), rec('Commute', '08:00', '08:16'), rec('Errands', '08:16', '09:00')];
    expect(around([drive('08:15', '08:45')], forgot).list).toEqual(['before: Lunch', 'during: Errands']);
  });

  it('gives both drives in one driving entry the same neighbors', () => {
    expect(around([drive('08:13', '08:20')], day).list).toEqual(['before: Coding', 'after: Lunch']);
    expect(around([drive('08:30', '08:46')], day).list).toEqual(['before: Coding', 'after: Lunch']);
  });

  it('keeps a stop between two drives even when GPS ends a drive late', () => {
    const errands = [
      rec('Coding', '07:00', '08:00'),
      rec('Commute', '08:00', '08:31'),
      rec('Shopping', '08:31', '08:36'),
      rec('Commute', '08:36', '08:50'),
      rec('Cooking', '08:50', '09:30'),
    ];
    expect(around([drive('08:30', '08:49')], errands).list).toEqual(['before: Shopping', 'after: Cooking']);
    expect(around([drive('08:00', '08:37')], errands).list).toEqual(['before: Coding', 'after: Shopping']);
  });

  it('passes over other driving without a note and accidental taps', () => {
    const taps = [
      rec('Lunch', '07:00', '08:00'),
      { ...rec('Errands', '08:00', '08:00'), ended_at: '2026-11-24T08:00:20.000Z' },
      rec('Commute', '08:01', '08:47'),
      { ...rec('Sleep', '08:47', '08:47'), ended_at: '2026-11-24T08:47:30.000Z' },
      rec('Meeting', '08:48', '10:00'),
    ];
    expect(around([drive('08:05', '08:45')], taps).list).toEqual(['before: Lunch', 'after: Meeting']);
  });

  it('leaves out an entry more than two hours away', () => {
    const sparse = [rec('Coding', '05:00', '06:10'), rec('Commute', '08:12', '08:47'), rec('Lunch', '10:40', '11:00')];
    expect(around([drive('08:15', '08:45')], sparse).list).toEqual(['after: Lunch']);
    expect(around([drive('08:15', '08:45')], [])).toMatchObject({ match: null, list: [] });
  });

  it('works from the drive times when no entry holds the drive', () => {
    const gap = [rec('Coding', '07:00', '08:10'), rec('Lunch', '09:00', '10:00')];
    expect(around([drive('08:15', '08:45')], gap).list).toEqual(['before: Coding', 'after: Lunch']);
    expect(around([drive('08:15', null)], gap).list).toEqual(['before: Coding', 'after: Lunch']);
  });

  it('lists what happened around and between the drives of an outing, once each', () => {
    const outing = [
      rec('Coding', '07:00', '08:00'),
      rec('Commute', '08:00', '08:30'),
      rec('Site visit', '08:30', '09:30', 'the Examples'),
      rec('Commute', '09:30', '09:45'),
      rec('Grocery', '09:45', '10:15'),
      rec('Commute', '10:15', '10:40'),
      rec('Cooking', '10:40', '11:30'),
    ];
    const drives = [drive('08:01', '08:29'), drive('09:31', '09:44'), drive('10:16', '10:39')];
    expect(around(drives, outing).list).toEqual([
      'before: Coding',
      'between: Site visit',
      'between: Grocery',
      'after: Cooking',
    ]);
  });
});
