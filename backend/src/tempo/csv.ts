/**
 * RFC 4180 CSV parsing and the Tempo export's row mapping.
 *
 * Tempo writes `tempo_records_automatic.csv` with this header:
 *   activity name,time started,time ended,comment,categories,record tags,duration,duration minutes
 * Times are local wall-clock `yyyy-MM-dd HH:mm:ss` with no offset.
 */

import { wallTimeToUtcIso } from './zonedTime';

export class CsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvFormatError';
  }
}

/**
 * Splits CSV text into rows of fields. Handles quoted fields containing
 * commas, doubled quotes and line breaks; CRLF, LF and lone CR row endings;
 * and a leading UTF-8 byte order mark. A trailing line break does not add an
 * empty row. Throws `CsvFormatError` on an unterminated quoted field.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endField = (): void => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
  };

  while (index < text.length) {
    const char = text[index] as string;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"' && !fieldStarted && field.length === 0) {
      inQuotes = true;
      fieldStarted = true;
      index += 1;
    } else if (char === ',') {
      endField();
      index += 1;
    } else if (char === '\r' || char === '\n') {
      endRow();
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
    } else {
      // Characters after a closing quote, or a stray quote mid-field, are kept
      // literally rather than rejected.
      field += char;
      fieldStarted = true;
      index += 1;
    }
  }

  if (inQuotes) {
    throw new CsvFormatError('CSV ends inside a quoted field');
  }
  if (fieldStarted || field.length > 0 || row.length > 0) {
    endRow();
  }
  return rows;
}

/** One Tempo record with times converted to UTC. */
export interface TempoRecord {
  activity: string;
  started_at: string;
  ended_at: string;
  comment: string | null;
  categories: string | null;
}

export interface ParsedTempoCsv {
  records: TempoRecord[];
  /** Data rows dropped because their times were missing or unreadable. */
  skipped: number;
}

const REQUIRED_COLUMNS = {
  activity: 'activity name',
  started: 'time started',
  ended: 'time ended',
  comment: 'comment',
  categories: 'categories',
} as const;

/** Longest comment kept; matches the trip purpose-note limit. */
export const MAX_COMMENT_LENGTH = 2_000;
const MAX_ACTIVITY_LENGTH = 200;
const MAX_CATEGORIES_LENGTH = 500;

function optionalText(value: string | undefined, maxLength: number): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, maxLength);
}

/**
 * Parses a Tempo CSV export. Columns are found by header name (case- and
 * whitespace-insensitive), so extra or reordered columns are fine; a missing
 * required column throws `CsvFormatError`. Blank rows are ignored; rows whose
 * start or end time cannot be read, or that end before they start, are counted
 * in `skipped`.
 */
export function parseTempoCsv(text: string, timeZone: string): ParsedTempoCsv {
  const rows = parseCsv(text);
  const header = rows[0];
  if (header === undefined) {
    throw new CsvFormatError('Tempo CSV is empty');
  }

  const normalized = header.map((name) => name.trim().toLowerCase());
  const columns = {} as Record<keyof typeof REQUIRED_COLUMNS, number>;
  const missing: string[] = [];
  for (const [key, name] of Object.entries(REQUIRED_COLUMNS) as [keyof typeof REQUIRED_COLUMNS, string][]) {
    const position = normalized.indexOf(name);
    if (position === -1) {
      missing.push(name);
    } else {
      columns[key] = position;
    }
  }
  if (missing.length > 0) {
    throw new CsvFormatError(`Tempo CSV header is missing: ${missing.join(', ')}`);
  }

  const records: TempoRecord[] = [];
  let skipped = 0;
  for (const row of rows.slice(1)) {
    if (row.every((cell) => cell.trim().length === 0)) {
      continue;
    }
    const startedAt = wallTimeToUtcIso(row[columns.started] ?? '', timeZone);
    let endedAt = wallTimeToUtcIso(row[columns.ended] ?? '', timeZone);
    if (startedAt !== null && endedAt !== null && endedAt < startedAt) {
      // A record can cross the repeated fall-back hour (e.g. 01:50 PDT to
      // 01:10 PST), where the default earlier-instant end looks reversed.
      endedAt = wallTimeToUtcIso(row[columns.ended] ?? '', timeZone, 'later');
    }
    if (startedAt === null || endedAt === null || endedAt < startedAt) {
      skipped += 1;
      continue;
    }
    records.push({
      activity: (row[columns.activity] ?? '').trim().slice(0, MAX_ACTIVITY_LENGTH),
      started_at: startedAt,
      ended_at: endedAt,
      comment: optionalText(row[columns.comment], MAX_COMMENT_LENGTH),
      categories: optionalText(row[columns.categories], MAX_CATEGORIES_LENGTH),
    });
  }
  return { records, skipped };
}
