/**
 * Suggests saved places from a Google Timeline export: the places the owner's
 * drives start or end at most, that no saved place covers yet.
 *
 * Each drive stop is matched to a Timeline visit (see `timelineMatch.ts`), so
 * the place is Timeline's own pin for it, not the phone's fix in the street.
 * Stops at the same Timeline place are counted together, and the busiest come
 * first. Nothing is saved here; the screen saves only what the owner ticks.
 */

import type { Place } from './api';
import { placeFor, shortAddress } from './places';
import { semanticLabel, type TimelineVisit } from './timeline';
import { visitLookupKey, type StopMatch } from './timelineMatch';

/** A place needs at least this many drives to be suggested. */
export const MIN_SUGGESTION_DRIVES = 2;
/** Suggestions with at least this many drives start ticked. */
export const TICKED_AT_DRIVES = 5;
/** Longest name a saved place takes. */
export const MAX_PLACE_NAME = 80;

export interface PlaceSuggestion {
  /** `visitLookupKey` of the Timeline place. */
  key: string;
  /** A visit at the place: its pin, place id, and the Maps link come from it. */
  visit: TimelineVisit;
  /** Distinct drives that start or end here. */
  drive_count: number;
  /** Timeline visits to this place in the whole export, driven to or not. */
  visit_count: number;
  /** When the most recent visit here began. */
  last_visit_at: string;
  /** A name the export itself gives: the Takeout name, or Home or Work. */
  timeline_name: string | null;
  /** A street address the export itself gives (Takeout files only). */
  timeline_address: string | null;
}

function mostCommon(values: Iterable<string | null>): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  let bestCount = 0;
  for (const value of values) {
    if (value === null) continue;
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Ranks Timeline places by how many drives start or end there, busiest first,
 * leaving out places a saved place already covers and places with fewer than
 * `MIN_SUGGESTION_DRIVES` drives.
 */
export function suggestPlaces(
  matches: readonly StopMatch[],
  visits: readonly TimelineVisit[],
  places: readonly Place[],
): PlaceSuggestion[] {
  const drivesByKey = new Map<string, { visit: TimelineVisit; trips: Set<string> }>();
  for (const match of matches) {
    const key = visitLookupKey(match.visit);
    const entry = drivesByKey.get(key) ?? { visit: match.visit, trips: new Set<string>() };
    entry.trips.add(match.trip.id);
    drivesByKey.set(key, entry);
  }

  const visitsByKey = new Map<string, TimelineVisit[]>();
  for (const visit of visits) {
    const key = visitLookupKey(visit);
    if (!drivesByKey.has(key)) continue;
    const list = visitsByKey.get(key) ?? [];
    list.push(visit);
    visitsByKey.set(key, list);
  }

  const suggestions: PlaceSuggestion[] = [];
  for (const [key, { visit, trips }] of drivesByKey) {
    if (trips.size < MIN_SUGGESTION_DRIVES || placeFor(visit.lat, visit.lng, places) !== null) {
      continue;
    }
    const here = visitsByKey.get(key) ?? [visit];
    let last = here[0].started_at;
    for (const item of here) {
      if (item.started_at > last) last = item.started_at;
    }
    const takeoutName = mostCommon(here.map((item) => item.name));
    const semantic = mostCommon(here.map((item) => semanticLabel(item.semantic_type)));
    suggestions.push({
      key,
      visit,
      drive_count: trips.size,
      visit_count: here.length,
      last_visit_at: last,
      timeline_name: takeoutName ?? semantic,
      timeline_address: mostCommon(here.map((item) => item.address)),
    });
  }

  return suggestions.sort(
    (a, b) => b.drive_count - a.drive_count || b.visit_count - a.visit_count || b.last_visit_at.localeCompare(a.last_visit_at),
  );
}

/** The address to propose: the export's own, else one looked up. Empty when neither is known yet. */
export function proposedAddress(suggestion: PlaceSuggestion, looked: ReadonlyMap<string, string>): string {
  return suggestion.timeline_address ?? looked.get(suggestion.key) ?? '';
}

/**
 * The name to propose: the export's own (a Takeout name, or Home or Work),
 * else the name OpenStreetMap gives the spot, else the street line of the
 * address. Empty when none is known yet.
 */
export function proposedName(
  suggestion: PlaceSuggestion,
  looked: ReadonlyMap<string, string>,
  lookedNames: ReadonlyMap<string, string>,
): string {
  const name =
    suggestion.timeline_name ??
    lookedNames.get(suggestion.key) ??
    shortAddress(proposedAddress(suggestion, looked))?.name ??
    '';
  return name.slice(0, MAX_PLACE_NAME);
}

/** Whether a lookup would still add something: an address, or a better name than a street line. */
export function needsLookup(suggestion: PlaceSuggestion, looked: ReadonlyMap<string, string>): boolean {
  if (looked.has(suggestion.key)) {
    return false;
  }
  return suggestion.timeline_address === null || suggestion.timeline_name === null;
}
