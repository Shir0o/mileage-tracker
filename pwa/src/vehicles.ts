/** Sentinel select value for "type a vehicle that is not in the list". */
export const OTHER_VEHICLE = '__other__';

/** Trim, collapse inner whitespace and lowercase, so "Subaru " and "subaru" match. */
export function normalizeVehicle(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function tidy(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * Distinct vehicle names from existing trips, most recently driven first.
 * Names that differ only by case or whitespace count as one; the spelling from
 * the most recent trip wins.
 */
export function knownVehicles(trips: ReadonlyArray<{ vehicle_name: string; started_at: string }>): string[] {
  const newestFirst = [...trips].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const seen = new Set<string>();
  const names: string[] = [];
  for (const trip of newestFirst) {
    const key = normalizeVehicle(trip.vehicle_name);
    if (key === '' || seen.has(key)) {
      continue;
    }
    seen.add(key);
    names.push(tidy(trip.vehicle_name));
  }
  return names;
}

/**
 * The select's options plus the initial choice. A default that matches a known
 * vehicle is preselected using the known spelling; an unknown, non-empty
 * default is added to the top so it stays selectable.
 */
export function vehicleChoices(
  known: readonly string[],
  defaultVehicle: string,
): { options: string[]; selected: string } {
  const wanted = normalizeVehicle(defaultVehicle);
  if (wanted === '') {
    return { options: [...known], selected: '' };
  }
  const match = known.find((name) => normalizeVehicle(name) === wanted);
  if (match !== undefined) {
    return { options: [...known], selected: match };
  }
  const added = tidy(defaultVehicle);
  return { options: [added, ...known], selected: added };
}
