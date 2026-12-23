import { useEffect, useMemo, useRef, useState } from 'react';
import { SessionExpiredError, type Place } from '../api';
import { usePlaces } from '../placesContext';
import {
  MAX_PLACE_NAME,
  needsLookup,
  proposedAddress,
  proposedName,
  suggestPlaces,
  TICKED_AT_DRIVES,
} from '../placeSuggestions';
import { MAX_LOOKUPS_PER_RUN } from '../reverseGeocode';
import { timelineMapsUrl, type TimelineVisit } from '../timeline';
import type { StopMatch } from '../timelineMatch';

/** Suggestions shown at first, and added by each "Show more". */
const PAGE = 20;
const HEADING_ID = 'timeline-places-heading';

export interface LookupState {
  running: boolean;
  done: number;
  total: number;
  failed: number;
}

interface TimelinePlacesProps {
  matches: readonly StopMatch[];
  visits: readonly TimelineVisit[];
  /** Addresses looked up so far, by `visitLookupKey`. */
  looked: ReadonlyMap<string, string>;
  /** Names OpenStreetMap gave for those places, by `visitLookupKey`. */
  lookedNames: ReadonlyMap<string, string>;
  lookup: LookupState | null;
  /** The rest of the screen is saving or reading. */
  busy: boolean;
  /** Lookups started from the address list are still running. */
  lookupBlocked: boolean;
  onLookUp: (visits: TimelineVisit[]) => void;
  onStopLookup: () => void;
}

const dayFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function plural(count: number, noun: string): string {
  const many = /(s|sh|ch|x)$/.test(noun) ? `${noun}es` : `${noun}s`;
  return `${count} ${count === 1 ? noun : many}`;
}

interface Saved {
  places: Place[];
  failed: number;
  undone: boolean;
}

/**
 * The "Save places you go often" card: Timeline places that many drives start
 * or end at and no saved place covers, each with a proposed name and address
 * the owner can edit, untick, and save.
 */
export default function TimelinePlaces({
  matches,
  visits,
  looked,
  lookedNames,
  lookup,
  busy,
  lookupBlocked,
  onLookUp,
  onStopLookup,
}: TimelinePlacesProps) {
  const { places, canEdit, create, remove } = usePlaces();
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [addresses, setAddresses] = useState<ReadonlyMap<string, string>>(new Map());
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seededRef = useRef<Set<string>>(new Set());

  const suggestions = useMemo(() => suggestPlaces(matches, visits, places), [matches, visits, places]);
  const visible = useMemo(() => suggestions.slice(0, shown), [suggestions, shown]);
  const lookupTargets = useMemo(
    () => visible.filter((suggestion) => needsLookup(suggestion, looked)).map((suggestion) => suggestion.visit),
    [visible, looked],
  );

  useEffect(() => {
    const fresh = suggestions.filter((suggestion) => !seededRef.current.has(suggestion.key));
    if (fresh.length === 0) {
      return;
    }
    for (const suggestion of fresh) {
      seededRef.current.add(suggestion.key);
    }
    setSelected((current) => {
      const next = new Set(current);
      for (const suggestion of fresh) {
        if (suggestion.drive_count >= TICKED_AT_DRIVES) next.add(suggestion.key);
      }
      return next;
    });
  }, [suggestions]);

  if (suggestions.length === 0 && saved === null) {
    return null;
  }

  const rows = visible.map((suggestion) => {
    const nameValue = names.get(suggestion.key) ?? proposedName(suggestion, looked, lookedNames);
    const addressValue = addresses.get(suggestion.key) ?? proposedAddress(suggestion, looked);
    return { suggestion, nameValue, addressValue, name: nameValue.trim(), address: addressValue.trim() };
  });
  const chosen = rows.filter((row) => selected.has(row.suggestion.key) && row.name !== '');
  const working = busy || saving !== null || undoing;

  function toggle(key: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function save() {
    const batch = chosen;
    setError(null);
    setSaving({ done: 0, total: batch.length });
    const created: Place[] = [];
    let failed = 0;
    for (const [index, row] of batch.entries()) {
      try {
        created.push(
          await create({
            name: row.name.slice(0, MAX_PLACE_NAME),
            lat: row.suggestion.visit.lat,
            lng: row.suggestion.visit.lng,
            address: row.address === '' ? null : row.address,
          }),
        );
      } catch (caught) {
        if (caught instanceof SessionExpiredError) {
          setError(caught.message);
          break;
        }
        failed += 1;
      }
      setSaving({ done: index + 1, total: batch.length });
    }
    setSaving(null);
    setSaved({ places: created, failed, undone: false });
  }

  async function undo() {
    if (saved === null) {
      return;
    }
    setUndoing(true);
    let failed = 0;
    for (const place of saved.places) {
      try {
        await remove(place.id);
      } catch {
        failed += 1;
      }
    }
    setSaved({ ...saved, undone: true, failed });
    setUndoing(false);
  }

  return (
    <section className="card timeline__card" aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} className="timeline__subhead">
        Save places you go often
      </h2>
      <p className="timeline__note">
        Places your drives start or end at most, from Timeline, that no saved place covers yet. Drives there
        then show the place's name, and new drives take its address.
      </p>

      {lookupTargets.length > 0 || lookup?.running ? (
        <div className="timeline__lookup">
          <p>
            {lookup?.running
              ? `Looking up… ${lookup.done} of ${lookup.total}`
              : `${plural(lookupTargets.length, 'place')} still need${lookupTargets.length === 1 ? 's' : ''} a name or address from OpenStreetMap.`}
          </p>
          {lookup?.running ? (
            <button type="button" className="btn btn--quiet" onClick={onStopLookup}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--quiet"
              disabled={working || lookupBlocked}
              onClick={() => onLookUp(lookupTargets)}
            >
              Look up {plural(Math.min(lookupTargets.length, MAX_LOOKUPS_PER_RUN), 'place')}
            </button>
          )}
        </div>
      ) : null}

      {lookup !== null && !lookup.running && lookup.failed > 0 ? (
        <p className="timeline__note">{plural(lookup.failed, 'lookup')} failed. You can try those again.</p>
      ) : null}

      {saved !== null ? (
        <div className="timeline__applied" role="status">
          <p>
            {saved.undone
              ? `Removed ${plural(saved.places.length - saved.failed, 'place')} again.`
              : `Saved ${plural(saved.places.length, 'place')}.`}
            {saved.failed > 0 ? ` ${plural(saved.failed, 'place')} couldn't be ${saved.undone ? 'removed' : 'saved'}; try again.` : ''}
          </p>
          {!saved.undone && saved.places.length > 0 ? (
            <button type="button" className="btn btn--quiet" disabled={working} onClick={() => void undo()}>
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
      {error !== null ? (
        <p className="card-alert" role="alert">
          {error}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="timeline__note">Every place you drive to often is saved.</p>
      ) : (
        <>
          <p className="timeline__note">
            Ticked rows are places {TICKED_AT_DRIVES} or more of your drives start or end at. Edit a name or
            address before saving; a row needs a name to be saved.
          </p>
          <ul className="timeline__list">
            {rows.map(({ suggestion, nameValue, addressValue }) => {
              const id = `timeline-place-${suggestion.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
              const label = nameValue.trim() || 'this place';
              return (
                <li key={suggestion.key} className="timeline__row">
                  <input
                    type="checkbox"
                    className="timeline__check"
                    checked={selected.has(suggestion.key)}
                    disabled={working}
                    onChange={() => toggle(suggestion.key)}
                    aria-label={`Save ${label} as a place`}
                  />
                  <div className="timeline__body">
                    <p className="timeline__when">
                      {plural(suggestion.drive_count, 'drive')} · {plural(suggestion.visit_count, 'Timeline visit')} ·
                      last {dayFormatter.format(new Date(suggestion.last_visit_at))}
                    </p>
                    <label className="timeline__field-label" htmlFor={`${id}-name`}>
                      Name
                    </label>
                    <input
                      id={`${id}-name`}
                      type="text"
                      className="timeline__new"
                      maxLength={MAX_PLACE_NAME}
                      disabled={working}
                      placeholder="Look up or type a name"
                      value={nameValue}
                      onChange={(event) =>
                        setNames((current) => new Map(current).set(suggestion.key, event.target.value))
                      }
                    />
                    <label className="timeline__field-label" htmlFor={`${id}-address`}>
                      Address
                    </label>
                    <input
                      id={`${id}-address`}
                      type="text"
                      className="timeline__new"
                      maxLength={500}
                      disabled={working}
                      placeholder="Look up or type an address"
                      value={addressValue}
                      onChange={(event) =>
                        setAddresses((current) => new Map(current).set(suggestion.key, event.target.value))
                      }
                    />
                    <p className="timeline__meta">
                      <a href={timelineMapsUrl(suggestion.visit)} target="_blank" rel="noopener noreferrer">
                        Open place in Maps
                      </a>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          {suggestions.length > shown ? (
            <button type="button" className="btn btn--quiet" onClick={() => setShown((count) => count + PAGE)}>
              Show {Math.min(PAGE, suggestions.length - shown)} more
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn--primary btn--block"
            disabled={working || !canEdit || chosen.length === 0}
            onClick={() => void save()}
          >
            {saving !== null ? `Saving… ${saving.done} of ${saving.total}` : `Save ${plural(chosen.length, 'place')}`}
          </button>
        </>
      )}
    </section>
  );
}
