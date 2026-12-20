import { describe, expect, it } from 'vitest';

import { CsvFormatError, parseCsv, parseTempoCsv } from '../src/tempo/csv';
import { isValidTimeZone, wallTimeToUtcIso } from '../src/tempo/zonedTime';

const HEADER =
  'activity name,time started,time ended,comment,categories,record tags,duration,duration minutes';
const LA = 'America/Los_Angeles';

describe('parseCsv', () => {
  it('splits plain rows and ignores a trailing line break', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('keeps commas, doubled quotes and line breaks inside quoted fields', () => {
    const text = 'name,note\r\n"Smith, J","He said ""hi""\r\nthen left"\r\nx,""\r\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'note'],
      ['Smith, J', 'He said "hi"\r\nthen left'],
      ['x', ''],
    ]);
  });

  it('keeps empty fields, including a trailing one', () => {
    expect(parseCsv('a,,c,\n')).toEqual([['a', '', 'c', '']]);
  });

  it('strips a UTF-8 byte order mark and accepts a last row without a line break', () => {
    expect(parseCsv('\uFEFFa,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('accepts lone CR line endings', () => {
    expect(parseCsv('a\rb\r')).toEqual([['a'], ['b']]);
  });

  it('rejects an unterminated quoted field', () => {
    expect(() => parseCsv('a,"open\n')).toThrow(CsvFormatError);
  });

  it('returns no rows for empty text', () => {
    expect(parseCsv('')).toEqual([]);
  });
});

describe('wallTimeToUtcIso', () => {
  it('converts standard and daylight times in Los Angeles', () => {
    expect(wallTimeToUtcIso('2026-01-15 08:30:00', LA)).toBe('2026-01-15T16:30:00.000Z');
    expect(wallTimeToUtcIso('2026-07-04 17:05:09', LA)).toBe('2026-07-05T00:05:09.000Z');
  });

  it('converts in UTC and zones east of UTC', () => {
    expect(wallTimeToUtcIso('2026-07-04 12:00:00', 'UTC')).toBe('2026-07-04T12:00:00.000Z');
    expect(wallTimeToUtcIso('2026-07-04 12:00:00', 'Asia/Kolkata')).toBe('2026-07-04T06:30:00.000Z');
  });

  it('moves a nonexistent spring-forward time forward by the gap', () => {
    // 2026-03-08 02:30 does not exist in Los Angeles; it reads as 03:30 PDT.
    expect(wallTimeToUtcIso('2026-03-08 02:30:00', LA)).toBe('2026-03-08T10:30:00.000Z');
    expect(wallTimeToUtcIso('2026-03-08 01:59:59', LA)).toBe('2026-03-08T09:59:59.000Z');
    expect(wallTimeToUtcIso('2026-03-08 03:00:00', LA)).toBe('2026-03-08T10:00:00.000Z');
  });

  it('picks the earlier instant for an ambiguous fall-back time', () => {
    // 2026-11-01 01:30 happens twice in Los Angeles: PDT (08:30Z) then PST (09:30Z).
    expect(wallTimeToUtcIso('2026-11-01 01:30:00', LA)).toBe('2026-11-01T08:30:00.000Z');
    expect(wallTimeToUtcIso('2026-11-01 02:00:00', LA)).toBe('2026-11-01T10:00:00.000Z');
    expect(wallTimeToUtcIso('2026-11-01 00:59:00', LA)).toBe('2026-11-01T07:59:00.000Z');
  });

  it('can pick the later instant for an ambiguous fall-back time', () => {
    expect(wallTimeToUtcIso('2026-11-01 01:30:00', LA, 'later')).toBe('2026-11-01T09:30:00.000Z');
    expect(wallTimeToUtcIso('2026-11-01 01:30:00', LA, 'earlier')).toBe('2026-11-01T08:30:00.000Z');
    expect(wallTimeToUtcIso('2026-11-01 02:00:00', LA, 'later')).toBe('2026-11-01T10:00:00.000Z');
  });

  it('handles midnight and a missing seconds field', () => {
    expect(wallTimeToUtcIso('2026-01-01 00:00', LA)).toBe('2026-01-01T08:00:00.000Z');
  });

  it('returns null for unreadable or impossible times', () => {
    expect(wallTimeToUtcIso('', LA)).toBeNull();
    expect(wallTimeToUtcIso('yesterday', LA)).toBeNull();
    expect(wallTimeToUtcIso('2026-02-30 10:00:00', LA)).toBeNull();
    expect(wallTimeToUtcIso('2026-01-01 24:00:00', LA)).toBeNull();
  });

  it('recognises valid and invalid zone names', () => {
    expect(isValidTimeZone(LA)).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});

describe('parseTempoCsv', () => {
  it('maps rows to UTC records and keeps the comment as the trip note', () => {
    const csv = [
      HEADER,
      'Commute,2026-12-01 08:00:00,2026-12-01 08:35:00,"Office, then client site",Driving,,00:35,35',
      'Work,2026-12-01 09:00:00,2026-12-01 17:00:00,,,tag,08:00,480',
      '',
    ].join('\n');
    expect(parseTempoCsv(csv, LA)).toEqual({
      records: [
        {
          activity: 'Commute',
          started_at: '2026-12-01T16:00:00.000Z',
          ended_at: '2026-12-01T16:35:00.000Z',
          comment: 'Office, then client site',
          categories: 'Driving',
        },
        {
          activity: 'Work',
          started_at: '2026-12-01T17:00:00.000Z',
          ended_at: '2026-12-02T01:00:00.000Z',
          comment: null,
          categories: null,
        },
      ],
      skipped: 0,
    });
  });

  it('keeps multi-line comments and treats whitespace-only comments as blank', () => {
    const csv = `${HEADER}\nCommute,2026-12-01 08:00:00,2026-12-01 08:30:00,"Line one\nline two",,,,\nCommute,2026-12-02 08:00:00,2026-12-02 08:30:00,"   ",,,,\n`;
    const { records } = parseTempoCsv(csv, LA);
    expect(records.map((record) => record.comment)).toEqual(['Line one\nline two', null]);
  });

  it('finds columns by name regardless of order and case', () => {
    const csv = 'Comment,Time Ended,Activity Name,Time Started,Categories\nHi,2026-12-01 09:00:00,Commute,2026-12-01 08:00:00,\n';
    expect(parseTempoCsv(csv, 'UTC').records).toEqual([
      {
        activity: 'Commute',
        started_at: '2026-12-01T08:00:00.000Z',
        ended_at: '2026-12-01T09:00:00.000Z',
        comment: 'Hi',
        categories: null,
      },
    ]);
  });

  it('keeps a record spanning the fall-back hour by retrying the end with the later offset', () => {
    const csv = [
      HEADER,
      'Commute,2026-11-01 01:50:00,2026-11-01 01:10:00,across fall back,,,00:20,20',
      '',
    ].join('\n');
    expect(parseTempoCsv(csv, LA)).toEqual({
      records: [
        {
          activity: 'Commute',
          started_at: '2026-11-01T08:50:00.000Z',
          ended_at: '2026-11-01T09:10:00.000Z',
          comment: 'across fall back',
          categories: null,
        },
      ],
      skipped: 0,
    });
  });

  it('skips rows with missing, unreadable or reversed times', () => {
    const csv = [
      HEADER,
      'Commute,2026-12-01 08:00:00,,running,,,,',
      'Commute,not a time,2026-12-01 08:00:00,,,,,',
      'Commute,2026-12-01 09:00:00,2026-12-01 08:00:00,,,,,',
      ',,,,,,,',
      'Commute,2026-12-01 10:00:00,2026-12-01 10:30:00,ok,,,,',
    ].join('\n');
    const parsed = parseTempoCsv(csv, LA);
    expect(parsed.skipped).toBe(3);
    expect(parsed.records.map((record) => record.comment)).toEqual(['ok']);
  });

  it('rejects a file without the required header columns', () => {
    expect(() => parseTempoCsv('activity name,comment\nCommute,hi\n', LA)).toThrow(
      /missing: time started, time ended, categories/,
    );
    expect(() => parseTempoCsv('', LA)).toThrow(CsvFormatError);
  });
});
