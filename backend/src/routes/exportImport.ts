/**
 * Tax export endpoint (Phase 1).
 *
 * `GET /api/export.csv?year=2026` or `GET /api/export.csv?from=2026-01-01&to=2026-03-31`
 * returns only reviewed trips, formatted as RFC 4180 CSV with CRLF line endings,
 * quoted fields, and doubled embedded quotes — ready for a tax worksheet.
 */

import { z } from 'zod';
import { apiError } from '../lib/http';
import { normalizeInstant } from '../lib/query';
import type { Env, TripRow } from '../types';

const exportQuerySchema = z.object({
  year: z.string().trim().regex(/^\d{4}$/, 'year must be a four-digit year').optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

const CSV_COLUMNS = [
  'trip_id',
  'started_at',
  'ended_at',
  'vehicle_name',
  'start_address',
  'end_address',
  'distance_miles',
  'category',
  'purpose_note',
  'distance_source',
  'reviewed_at',
] as const;

interface ExportRange {
  start: string;
  end: string;
  label: string;
}

export async function handleExportCsv(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const parsedQuery = exportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsedQuery.success) {
    return apiError(400, 'validation_error', 'Invalid export query parameters', {
      issues: parsedQuery.error.issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        message: issue.message,
      })),
    });
  }

  const range = resolveRange(parsedQuery.data);
  if (typeof range === 'string') {
    return apiError(400, 'validation_error', range);
  }

  const result = await env.DB.prepare(
    `SELECT * FROM trips
     WHERE review_status = 'reviewed' AND started_at >= ? AND started_at <= ?
     ORDER BY started_at ASC, id ASC`,
  )
    .bind(range.start, range.end)
    .all<TripRow>();

  const trips = result.results ?? [];
  const csv = serializeTrips(trips);

  const headers = new Headers({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${range.label}.csv"`,
    'Cache-Control': 'no-store',
    'X-Trip-Count': String(trips.length),
  });

  return new Response(csv, { status: 200, headers });
}

function resolveRange(query: { year?: string; from?: string; to?: string }): ExportRange | string {
  if (query.year !== undefined) {
    const year = Number(query.year);
    const start = `${query.year}-01-01T00:00:00.000Z`;
    const end = `${query.year}-12-31T23:59:59.999Z`;
    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) {
      return 'year must be a valid calendar year';
    }
    return { start, end, label: `mileage-${year}` };
  }

  if (query.from === undefined || query.to === undefined) {
    return 'Provide either `year` or both `from` and `to`';
  }

  const start = normalizeInstant(query.from, 'start');
  if (start === null) {
    return '`from` must be an ISO 8601 date or timestamp';
  }
  const end = normalizeInstant(query.to, 'end');
  if (end === null) {
    return '`to` must be an ISO 8601 date or timestamp';
  }
  if (start > end) {
    return '`from` must be before or equal to `to`';
  }

  return {
    start,
    end,
    label: `mileage-${start.slice(0, 10)}_${end.slice(0, 10)}`,
  };
}

function serializeTrips(trips: readonly TripRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];

  for (const trip of trips) {
    lines.push(
      [
        csvCell(trip.id),
        csvCell(trip.started_at),
        csvCell(trip.ended_at),
        csvCell(trip.vehicle_name),
        csvCell(trip.start_address),
        csvCell(trip.end_address),
        csvCell(trip.distance_miles),
        csvCell(trip.category),
        csvCell(trip.purpose_note),
        csvCell(trip.distance_source),
        csvCell(trip.reviewed_at),
      ].join(','),
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}

function csvCell(value: string | number | null): string {
  if (value === null) {
    return '';
  }
  const text = typeof value === 'number' ? String(value) : value;
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}
