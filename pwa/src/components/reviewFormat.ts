/** Display formatting shared by the Review queue and bulk select. */

import type { Trip, TripCategory } from '../api';

export const CATEGORY_LABELS: Record<TripCategory, string> = {
  business: 'Business',
  commuting: 'Commute',
  personal: 'Personal',
  unassigned: 'No category',
};

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const timeFormatter = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

const dayFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const dayWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeFormatter.format(date);
}

export function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : timeFormatter.format(date);
}

export function formatMiles(value: number): string {
  return value.toFixed(1);
}

/** "26 min", "1 h 5 min"; null when the end time is missing or not after the start. */
export function formatDuration(start: string, end: string | null): string | null {
  if (end === null) {
    return null;
  }
  const minutes = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * "Today", "Yesterday", or a short weekday date; the year appears only when it
 * differs, unless `year: false` (compact lists such as the Up next rail).
 */
export function formatDay(
  value: string,
  now: Date = new Date(),
  { year = true }: { year?: boolean } = {},
): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  if (localDayKey(date) === localDayKey(now)) {
    return 'Today';
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (localDayKey(date) === localDayKey(yesterday)) {
    return 'Yesterday';
  }
  return !year || date.getFullYear() === now.getFullYear()
    ? dayFormatter.format(date)
    : dayWithYearFormatter.format(date);
}

function place(lat: number | null, lng: number | null, address: string): string | null {
  if (lat !== null && lng !== null) {
    return `${lat},${lng}`;
  }
  const trimmed = address.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Google Maps directions for a drive, from its captured coordinates when it has
 * them and its addresses otherwise; null when neither end is known. Nothing is
 * sent to Google until the owner opens the link.
 */
export function mapsDirectionsUrl(
  trip: Pick<Trip, 'start_lat' | 'start_lng' | 'end_lat' | 'end_lng'>,
  startAddress: string,
  endAddress: string,
): string | null {
  const origin = place(trip.start_lat, trip.start_lng, startAddress);
  const destination = place(trip.end_lat, trip.end_lng, endAddress);
  if (origin === null && destination === null) {
    return null;
  }
  const params = new URLSearchParams({ api: '1' });
  if (origin !== null) {
    params.set('origin', origin);
  }
  if (destination !== null) {
    params.set('destination', destination);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
