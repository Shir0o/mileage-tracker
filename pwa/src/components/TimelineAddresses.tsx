import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { SessionExpiredError, listTrips, updateTrip, type Trip, type UpdateTripPayload } from '../api';
import { usePlaces } from '../placesContext';
import { lookUpAll, MAX_LOOKUPS_PER_RUN } from '../reverseGeocode';
import {
  parseTimelineText,
  timelineMapsUrl,
  TimelineFormatError,
  type ParsedTimeline,
  type TimelineVisit,
} from '../timeline';
import {
  matchTimelineStops,
  proposeChanges,
  timelineRange,
  visitLookupKey,
  visitsNeedingLookup,
  type AddressChange,
  type StopMatch,
} from '../timelineMatch';
import { formatDateTime } from './reviewFormat';
import TimelinePlaces, { type LookupState } from './TimelinePlaces';
import './TimelineAddresses.css';

const HEADING_ID = 'timeline-heading';
/** Most drives read for one file; a few years of driving. */
const MAX_TRIPS = 6_000;
const PAGE_SIZE = 200;

/** Every drive whose start falls in [from, to], newest first. */
async function loadTripsBetween(from: string, to: string): Promise<Trip[]> {
  const trips: Trip[] = [];
  let cursor: string | undefined;
  do {
    const page = await listTrips({ from, to, limit: PAGE_SIZE, cursor });
    trips.push(...page.trips);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined && trips.length < MAX_TRIPS);
  return trips;
}

const FORMAT_LABELS: Record<ParsedTimeline['format'], string> = {
  device: 'Android Timeline export',
  ios: 'iPhone Timeline export',
  takeout: 'Takeout location history',
};

const SOURCE_LABELS: Record<AddressChange['source'], string> = {
  timeline: 'from Timeline',
  saved_place: 'from your saved place',
  openstreetmap: 'looked up on OpenStreetMap',
};

const dayFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function day(iso: string): string {
  return dayFormatter.format(new Date(iso));
}

function plural(count: number, noun: string): string {
  const many = /(s|sh|ch|x)$/.test(noun) ? `${noun}es` : `${noun}s`;
  return `${count} ${count === 1 ? noun : many}`;
}

function describeDistance(meters: number | null): string {
  if (meters === null) {
    return 'Matched by time; this drive has no GPS point.';
  }
  if (meters < 1_000) {
    return `Phone's point was ${Math.round(meters)} m from the place.`;
  }
  return `Phone's point was ${(meters / 1_000).toFixed(1)} km from the place.`;
}

interface Loaded {
  fileName: string;
  timeline: ParsedTimeline;
  tripCount: number;
  matches: StopMatch[];
}

/** What was written, so Undo can put each address back. */
interface Applied {
  previous: Array<{ trip: Trip; payload: UpdateTripPayload }>;
  failed: number;
  undone: boolean;
}

type Phase =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'loaded' }
  | { status: 'applying'; done: number; total: number }
  | { status: 'undoing' };

export default function TimelineAddresses() {
  const { places } = usePlaces();
  const [phase, setPhase] = useState<Phase>({ status: 'idle' });
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  /** Addresses looked up so far, by `visitLookupKey`. */
  const [looked, setLooked] = useState<ReadonlyMap<string, string>>(new Map());
  /** Place names OpenStreetMap gave in those lookups, by `visitLookupKey`. */
  const [lookedNames, setLookedNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [lookup, setLookup] = useState<LookupState | null>(null);
  /** Which card started the lookups, so only that one shows their progress. */
  const [lookupScope, setLookupScope] = useState<'addresses' | 'places'>('addresses');
  /** Keys the owner has ticked; seeded with the suggested ones. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Addresses as edited on screen, by change key. */
  const [edits, setEdits] = useState<ReadonlyMap<string, string>>(new Map());
  const [applied, setApplied] = useState<Applied | null>(null);
  /** Change keys already offered, so new rows from a lookup get their suggestion once. */
  const seededRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const changes = useMemo(
    () => (loaded === null ? [] : proposeChanges(loaded.matches, places, looked)),
    [loaded, places, looked],
  );
  const pendingLookups = useMemo(
    () => (loaded === null ? [] : visitsNeedingLookup(loaded.matches, places, looked)),
    [loaded, places, looked],
  );

  useEffect(() => {
    const fresh = changes.filter((change) => !seededRef.current.has(change.key));
    if (fresh.length === 0) {
      return;
    }
    for (const change of fresh) {
      seededRef.current.add(change.key);
    }
    setSelected((current) => {
      const next = new Set(current);
      for (const change of fresh) {
        if (change.suggested) next.add(change.key);
      }
      return next;
    });
  }, [changes]);

  function reset() {
    abortRef.current?.abort();
    abortRef.current = null;
    seededRef.current = new Set();
    setLoaded(null);
    setLooked(new Map());
    setLookedNames(new Map());
    setLookup(null);
    setSelected(new Set());
    setEdits(new Map());
    setApplied(null);
    setError(null);
  }

  function fail(caught: unknown, fallback: string) {
    setError(caught instanceof SessionExpiredError || caught instanceof TimelineFormatError ? caught.message : fallback);
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    reset();
    setPhase({ status: 'reading' });
    try {
      const timeline = parseTimelineText(await file.text());
      const range = timelineRange(timeline.visits);
      if (range === null) {
        setError('This export has no place visits to check against.');
        setPhase({ status: 'idle' });
        return;
      }
      const trips = await loadTripsBetween(range.from, range.to);
      setLoaded({ fileName: file.name, timeline, tripCount: trips.length, matches: matchTimelineStops(trips, timeline.visits) });
      setPhase({ status: 'loaded' });
    } catch (caught) {
      fail(caught, "Couldn't read your drives. Try again.");
      setPhase({ status: 'idle' });
    }
  }

  async function runLookups(points: readonly TimelineVisit[], scope: 'addresses' | 'places') {
    if (points.length === 0 || lookup?.running) {
      return;
    }
    setLookupScope(scope);
    const controller = new AbortController();
    abortRef.current = controller;
    const total = Math.min(points.length, MAX_LOOKUPS_PER_RUN);
    setLookup({ running: true, done: 0, total, failed: 0 });
    const result = await lookUpAll(
      points,
      (visit, address, name) => {
        if (controller.signal.aborted) {
          return;
        }
        if (address !== null) {
          setLooked((current) => new Map(current).set(visitLookupKey(visit), address));
        }
        if (name !== null) {
          setLookedNames((current) => new Map(current).set(visitLookupKey(visit), name));
        }
        setLookup((current) => (current === null ? current : { ...current, done: current.done + 1 }));
      },
      { signal: controller.signal },
    );
    if (!controller.signal.aborted) {
      setLookup({ running: false, done: result.done, total, failed: result.failed });
      abortRef.current = null;
    }
  }

  function stopLookups() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLookup((current) => (current === null ? current : { ...current, running: false }));
  }

  function toggle(key: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function addressFor(change: AddressChange): string {
    return (edits.get(change.key) ?? change.new_address).trim();
  }

  const chosen = changes.filter((change) => selected.has(change.key) && addressFor(change) !== '');

  async function apply() {
    // One update per drive, carrying only the address fields being changed.
    const byTrip = new Map<string, { trip: Trip; payload: UpdateTripPayload; previous: UpdateTripPayload }>();
    for (const change of chosen) {
      const entry = byTrip.get(change.trip.id) ?? { trip: change.trip, payload: {}, previous: {} };
      if (change.stop === 'start') {
        entry.payload.start_address = addressFor(change);
        entry.previous.start_address = change.trip.start_address;
      } else {
        entry.payload.end_address = addressFor(change);
        entry.previous.end_address = change.trip.end_address;
      }
      byTrip.set(change.trip.id, entry);
    }
    const entries = [...byTrip.values()];
    setError(null);
    setPhase({ status: 'applying', done: 0, total: entries.length });
    const previous: Applied['previous'] = [];
    let failed = 0;
    for (const [index, entry] of entries.entries()) {
      try {
        const updated = await updateTrip(entry.trip.id, entry.payload);
        previous.push({ trip: updated, payload: entry.previous });
      } catch (caught) {
        if (caught instanceof SessionExpiredError) {
          setError(caught.message);
          break;
        }
        failed += 1;
      }
      setPhase({ status: 'applying', done: index + 1, total: entries.length });
    }
    setApplied({ previous, failed, undone: false });
    setPhase({ status: 'loaded' });
    // Rows that were written drop out: their drives now carry the new address.
    replaceTrips(previous.map((item) => item.trip));
  }

  async function undo() {
    if (applied === null) {
      return;
    }
    setPhase({ status: 'undoing' });
    let failed = 0;
    const restored: Trip[] = [];
    for (const item of applied.previous) {
      try {
        restored.push(await updateTrip(item.trip.id, item.payload));
      } catch {
        failed += 1;
      }
    }
    setApplied({ ...applied, undone: true, failed });
    replaceTrips(restored);
    setPhase({ status: 'loaded' });
  }

  function replaceTrips(updated: readonly Trip[]) {
    const byId = new Map(updated.map((trip) => [trip.id, trip]));
    setLoaded((current) =>
      current === null
        ? current
        : {
            ...current,
            matches: current.matches.map((match) => {
              const trip = byId.get(match.trip.id);
              return trip === undefined ? match : { ...match, trip };
            }),
          },
    );
  }

  const busy = phase.status === 'reading' || phase.status === 'applying' || phase.status === 'undoing';
  const addressLookup = lookupScope === 'addresses' ? lookup : null;
  const otherLookupRunning = lookup?.running === true && lookupScope !== 'addresses';
  const matchedDrives = loaded === null ? 0 : new Set(loaded.matches.map((match) => match.trip.id)).size;

  return (
    <section className="timeline" aria-labelledby={HEADING_ID}>
      <div className="page-head">
        <h1 id={HEADING_ID}>Check addresses</h1>
        <p className="page-head__summary">
          Correct drive addresses and save places you go often, from your Google Maps Timeline
        </p>
      </div>

      <div className="card timeline__card">
        <p className="timeline__intro">
          On your phone, open Settings › Location › Location services › Timeline › Export Timeline data, then
          pick that file here. It's read in this browser; only the addresses you choose are saved.
        </p>
        <label className="btn btn--primary timeline__file">
          {phase.status === 'reading' ? 'Reading…' : loaded === null ? 'Choose Timeline file' : 'Choose another file'}
          <input
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            disabled={busy}
            onChange={(event) => void handleFile(event)}
          />
        </label>
        {error !== null ? (
          <p className="card-alert" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {loaded !== null ? (
        <div className="card timeline__card" aria-live="polite">
          <p className="timeline__summary">
            {FORMAT_LABELS[loaded.timeline.format]}: {plural(loaded.timeline.visits.length, 'place visit')}
            {loaded.timeline.visits.length > 0
              ? `, ${day(loaded.timeline.visits[0].started_at)} to ${day(loaded.timeline.visits[loaded.timeline.visits.length - 1].ended_at)}`
              : ''}
            . {plural(matchedDrives, 'drive')} of {loaded.tripCount} in that time matched a visit.
          </p>

          {pendingLookups.length > 0 || addressLookup?.running ? (
            <div className="timeline__lookup">
              <p>
                {addressLookup?.running
                  ? `Looking up addresses… ${addressLookup.done} of ${addressLookup.total}`
                  : `${plural(pendingLookups.length, 'place')} still need${pendingLookups.length === 1 ? 's' : ''} a street address. The export gives only the place's location, so the address is looked up on OpenStreetMap, about one a second.`}
              </p>
              {addressLookup?.running ? (
                <button type="button" className="btn btn--quiet" onClick={stopLookups}>
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--quiet"
                  disabled={busy || otherLookupRunning}
                  onClick={() => void runLookups(pendingLookups, 'addresses')}
                >
                  Look up {plural(Math.min(pendingLookups.length, MAX_LOOKUPS_PER_RUN), 'address')}
                </button>
              )}
            </div>
          ) : null}
          {addressLookup !== null && !addressLookup.running && addressLookup.failed > 0 ? (
            <p className="timeline__note">{plural(addressLookup.failed, 'lookup')} failed. You can try those again.</p>
          ) : null}

          {applied !== null ? (
            <div className="timeline__applied" role="status">
              <p>
                {applied.undone
                  ? `Put back the earlier addresses on ${plural(applied.previous.length - applied.failed, 'drive')}.`
                  : `Updated addresses on ${plural(applied.previous.length, 'drive')}.`}
                {applied.failed > 0 ? ` ${plural(applied.failed, 'drive')} couldn't be changed; try again.` : ''}
              </p>
              {!applied.undone && applied.previous.length > 0 ? (
                <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void undo()}>
                  Undo
                </button>
              ) : null}
            </div>
          ) : null}

          {changes.length === 0 ? (
            <p className="timeline__note">
              {pendingLookups.length > 0
                ? 'Look up the addresses to see which drives differ.'
                : 'Every matched drive already has the Timeline address.'}
            </p>
          ) : (
            <>
              <p className="timeline__note">
                Ticked rows are drives whose phone point was off the place or had no address. Only the
                address changes; category, notes, miles and review status stay as they are.
              </p>
              <ul className="timeline__list">
                {changes.map((change) => {
                  const inputId = `timeline-${change.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
                  return (
                    <li key={change.key} className="timeline__row">
                      <input
                        type="checkbox"
                        className="timeline__check"
                        checked={selected.has(change.key)}
                        disabled={busy}
                        onChange={() => toggle(change.key)}
                        aria-label={`Use the new ${change.stop} address for the drive on ${formatDateTime(change.trip.started_at)}`}
                      />
                      <div className="timeline__body">
                        <p className="timeline__when">
                          {formatDateTime(change.stop === 'start' ? change.trip.started_at : change.trip.ended_at)} ·{' '}
                          {change.stop === 'start' ? 'Start' : 'End'}
                          {change.trip.review_status === 'reviewed' ? ' · Reviewed' : ''}
                        </p>
                        <p className="timeline__old">
                          {change.old_address === null ? 'No address' : <s>{change.old_address}</s>}
                        </p>
                        <label className="visually-hidden" htmlFor={inputId}>
                          New {change.stop} address
                        </label>
                        <input
                          id={inputId}
                          type="text"
                          className="timeline__new"
                          maxLength={500}
                          disabled={busy}
                          value={edits.get(change.key) ?? change.new_address}
                          onChange={(event) =>
                            setEdits((current) => new Map(current).set(change.key, event.target.value))
                          }
                        />
                        <p className="timeline__meta">
                          {SOURCE_LABELS[change.source]} · {describeDistance(change.distance_m)}{' '}
                          <a href={timelineMapsUrl(change.visit)} target="_blank" rel="noopener noreferrer">
                            Open place in Maps
                          </a>
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={busy || chosen.length === 0}
                onClick={() => void apply()}
              >
                {phase.status === 'applying'
                  ? `Updating… ${phase.done} of ${phase.total}`
                  : `Update ${plural(chosen.length, 'address')}`}
              </button>
            </>
          )}
        </div>
      ) : null}

      {loaded !== null ? (
        <TimelinePlaces
          matches={loaded.matches}
          visits={loaded.timeline.visits}
          looked={looked}
          lookedNames={lookedNames}
          lookup={lookupScope === 'places' ? lookup : null}
          busy={busy}
          lookupBlocked={lookup?.running === true && lookupScope !== 'places'}
          onLookUp={(visits) => void runLookups(visits, 'places')}
          onStopLookup={stopLookups}
        />
      ) : null}
    </section>
  );
}
