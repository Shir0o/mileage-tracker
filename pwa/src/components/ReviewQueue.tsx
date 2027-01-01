import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  ApiError,
  SessionExpiredError,
  batchUpdateTrips,
  deleteTrip,
  describeFailure,
  listTrips,
  restoreTrips,
  updateTrip,
  type ListTripsParams,
  type Place,
  type PlaceCategory,
  type Trip,
  type TripCategory,
  type TripReviewState,
  type UpdateTripPayload,
} from '../api';
import { MAX_OUTING_JUMP_METERS, groupOutings, homeAnchors, type HomeAnchor, type Outing } from '../outings';
import { haversineMeters, labelFor, shortAddress, type TripStop } from '../places';
import { addressKey } from '../placeSpots';
import { usePlaces } from '../placesContext';
import { matchTempoRecord, type TempoMatch } from '../tempoMatch';
import { tempoAround, tempoEntries } from '../tempoNeighbors';
import BulkReview from './BulkReview';
import RouteMapSlot from './RouteMapSlot';
import PlaceForm, { nameFromAddress } from './PlaceForm';
import SavePlacePrompt from './SavePlacePrompt';
import { TempoBox, TempoStatusCard } from './TempoPanels';
import { useTempo } from './useTempo';
import {
  CATEGORY_LABELS,
  formatDateTime,
  formatDay,
  formatDuration,
  formatMiles,
  formatTime,
  localDayKey,
  mapsDirectionsUrl,
} from './reviewFormat';
import './ReviewQueue.css';

type Filter = 'unreviewed' | 'all';

type SavingAction = 'confirm' | 'unreview' | 'delete';

/**
 * Where focus goes after the next commit. Each request is a fresh object, so
 * asking for the same place twice still moves focus.
 */
type FocusTarget =
  | { kind: 'drive'; id: string }
  | { kind: 'category'; id: string }
  | { kind: 'undo'; id: string }
  | { kind: 'done' }
  | { kind: 'heading' };

interface TripDraft {
  category: TripCategory;
  start_address: string;
  end_address: string;
  purpose_note: string;
  /** Miles as typed; a change corrects the recorded distance. */
  miles: string;
}

/** A drive created elsewhere (the Add trip tab); a new nonce means a new drive. */
export interface AddedTrip {
  trip: Trip;
  nonce: number;
}

/** Backend `MAX_LIMIT`; the queue asks for a full page instead of the default 50. */
const PAGE_LIMIT = 200;

/** Fetch the next page once this few drives are left after the current one. */
const PREFETCH_WITHIN = 3;

/** Above this many drives the progress strip is one continuous bar. */
const MAX_SEGMENTS = 20;

/** How many drives the desktop "Up next" rail lists, the current one included. */
const UP_NEXT_COUNT = 6;

/** Height of the muted street-address line under a saved place's name, in px. */
const SUB_LINE_PX = 18;

/** Drives shorter than this are GPS blips: shown muted in an outing and left unticked. */
const GPS_BLIP_MILES = 0.1;

/** Most recent purpose notes offered as one-tap chips (not counting "Same as last drive"). */
const RECENT_NOTE_COUNT = 3;

const HEADING_ID = 'review-heading';

const DONE_HEADING_ID = 'review-done-heading';

/** The category glossary is defined once for the whole queue, not per card. */
const CATEGORY_DEFS_ID = 'category-defs';

const ICON_PROPS = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

const CATEGORY_OPTIONS = [
  {
    value: 'business',
    label: 'Business',
    key: 'b',
    icon: (
      <svg {...ICON_PROPS}>
        <rect x="3" y="7" width="18" height="13" rx="2" />
        <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      </svg>
    ),
  },
  {
    value: 'commuting',
    label: 'Commute',
    key: 'c',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M3 12h4l3-8 4 16 3-8h4" />
      </svg>
    ),
  },
  {
    value: 'personal',
    label: 'Personal',
    key: 'p',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
      </svg>
    ),
  },
] as const satisfies ReadonlyArray<{
  value: TripCategory;
  label: string;
  /** Desktop shortcut that picks this category on the current drive. */
  key: string;
  icon: ReactNode;
}>;

interface DayGroup {
  key: string;
  label: string;
  trips: Trip[];
  miles: number;
}

/** Trips arrive newest first; consecutive drives on the same local day share a heading. */
function groupByDay(trips: Trip[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const trip of trips) {
    const date = new Date(trip.started_at);
    const key = Number.isNaN(date.getTime()) ? trip.started_at : localDayKey(date);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.trips.push(trip);
      last.miles += trip.distance_miles;
    } else {
      groups.push({
        key,
        label: formatDay(trip.started_at),
        trips: [trip],
        miles: trip.distance_miles,
      });
    }
  }
  return groups;
}

function draftFromTrip(trip: Trip): TripDraft {
  return {
    category: trip.category,
    start_address: trip.start_address ?? '',
    end_address: trip.end_address ?? '',
    purpose_note: trip.purpose_note ?? '',
    miles: formatMiles(trip.distance_miles),
  };
}

/** The typed distance when it is a valid change from the recorded one, else null. */
function changedMiles(trip: Trip, draft: TripDraft): number | null {
  const miles = Number.parseFloat(draft.miles);
  if (!Number.isFinite(miles) || miles < 0) {
    return null;
  }
  const rounded = Math.round(miles * 10) / 10;
  return formatMiles(rounded) === formatMiles(trip.distance_miles) ? null : rounded;
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * A reviewed record is corrected, not re-reviewed: only a real edit earns a
 * save, so the terminal state never offers a no-op commit.
 */
function draftDiffersFromTrip(trip: Trip, draft: TripDraft): boolean {
  return (
    draft.category !== trip.category ||
    draft.start_address.trim() !== (trip.start_address ?? '').trim() ||
    draft.end_address.trim() !== (trip.end_address ?? '').trim() ||
    draft.purpose_note.trim() !== (trip.purpose_note ?? '').trim() ||
    changedMiles(trip, draft) !== null
  );
}

function paramsForFilter(filter: Filter): ListTripsParams {
  return filter === 'unreviewed' ? { review_status: 'unreviewed' } : {};
}

/** Stable, id-safe DOM ids so `aria-labelledby` can point at a trip's header. */
function domId(id: string): string {
  return `trip-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

function seedDrafts(
  current: Record<string, TripDraft>,
  trips: Trip[],
): Record<string, TripDraft> {
  const next = { ...current };
  for (const trip of trips) {
    if (next[trip.id] === undefined) {
      next[trip.id] = draftFromTrip(trip);
    }
  }
  return next;
}

function describeDrives(count: number): string {
  return count === 1 ? '1 drive' : `${count} drives`;
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record;
  }
  const next = { ...record };
  delete next[key];
  return next;
}

function appendNew(current: Trip[], incoming: Trip[]): Trip[] {
  const known = new Set(current.map((item) => item.id));
  return [...current, ...incoming.filter((item) => !known.has(item.id))];
}

/** Newest first, the order the API returns. */
function insertByStart(current: Trip[], trip: Trip): Trip[] {
  const next = [...current.filter((item) => item.id !== trip.id), trip];
  next.sort((a, b) =>
    a.started_at === b.started_at
      ? b.id.localeCompare(a.id)
      : b.started_at.localeCompare(a.started_at),
  );
  return next;
}

/** The drive after `id` in the queue, wrapping round to skipped ones when nothing older is left to load. */
function nextInQueue(pending: Trip[], id: string, moreToLoad: boolean): Trip | null {
  const index = pending.findIndex((item) => item.id === id);
  const after = pending[index + 1];
  if (after !== undefined) {
    return after;
  }
  if (moreToLoad) {
    return null;
  }
  return pending.find((item) => item.id !== id) ?? null;
}

/** Distinct non-empty notes, most recent first, capped. */
function distinctNotes(notes: ReadonlyArray<string | null | undefined>, skip: string | null): string[] {
  const seen = new Set<string>();
  if (skip !== null) {
    seen.add(skip);
  }
  const result: string[] = [];
  for (const raw of notes) {
    const note = (raw ?? '').trim();
    if (note === '' || seen.has(note)) {
      continue;
    }
    seen.add(note);
    result.push(note);
    if (result.length === RECENT_NOTE_COUNT) {
      break;
    }
  }
  return result;
}

/** A row of the "Up next" rail: one drive, or the drives of one outing. */
interface RailRow {
  key: string;
  trips: Trip[];
  outing: Outing<Trip> | null;
}

/** Collapses consecutive drives that belong to one outing into a single row. */
function railRows(pending: Trip[], outings: Map<string, Outing<Trip>>): RailRow[] {
  const rows: RailRow[] = [];
  for (const trip of pending) {
    const outing = outings.get(trip.id) ?? null;
    const last = rows[rows.length - 1];
    if (outing !== null && last !== undefined && last.outing === outing) {
      last.trips.push(trip);
    } else {
      rows.push({ key: trip.id, trips: [trip], outing });
    }
  }
  return rows;
}

/** A drive under 0.1 mi: almost always the phone settling, not a trip. */
function isGpsBlip(trip: Trip): boolean {
  return trip.distance_miles < GPS_BLIP_MILES;
}

/** Outing drives start ticked, except GPS blips. */
function tickedByDefault(trip: Trip): boolean {
  return !isGpsBlip(trip);
}

/** Whether one end of a drive lies inside a home anchor. */
function isHomeStop(trip: Trip, stop: TripStop, homes: readonly HomeAnchor[]): boolean {
  const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
  const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return false;
  }
  return homes.some((home) => haversineMeters(lat, lng, home.lat, home.lng) <= home.radius_m);
}

/** A stop as a short name and a muted second line. */
interface StopText {
  /** The saved place's name, else the street line of the address. */
  name: string;
  /** The street line under a place name, else the town; null when there is nothing to add. */
  detail: string | null;
}

function stopText(
  trip: Trip,
  stop: TripStop,
  places: readonly Place[],
  addressOverride?: string,
): StopText | null {
  const label = labelFor(trip, stop, places, addressOverride);
  if (label.place !== null) {
    return { name: label.place.name, detail: shortAddress(label.address)?.name ?? null };
  }
  return shortAddress(label.name);
}

/** A stop on the outing timeline. */
interface TimelineStop {
  kind: 'stop';
  key: string;
  text: StopText | null;
  fallback: string;
  /** The ink home circle, an accent ring for a start away from home, or a numbered accent circle. */
  marker: 'home' | 'start' | number;
  /** "left 4:35 PM" for a start; the arrival time for a destination. */
  time: { left: boolean; value: string } | null;
}

/** A drive on the outing timeline, between two stops. */
interface TimelineDrive {
  kind: 'drive';
  item: Trip;
  fromName: string;
  toName: string;
}

/**
 * Whether `next` starts somewhere other than where `previous` ended: farther
 * than an outing allows when both points are known, else a different name.
 */
function startsAway(previous: Trip, previousName: string, next: Trip, nextName: string): boolean {
  const { end_lat, end_lng } = previous;
  const { start_lat, start_lng } = next;
  if (
    typeof end_lat === 'number' &&
    typeof end_lng === 'number' &&
    typeof start_lat === 'number' &&
    typeof start_lng === 'number'
  ) {
    return haversineMeters(end_lat, end_lng, start_lat, start_lng) > MAX_OUTING_JUMP_METERS;
  }
  return previousName !== nextName;
}

interface ProgressStripProps {
  trips: Trip[];
  settled: Record<string, Trip>;
  currentId: string | null;
  more: boolean;
}

/** One segment per drive in the loaded queue; a continuous bar once there are too many to read. */
function ProgressStrip({ trips, settled, currentId, more }: ProgressStripProps) {
  if (trips.length === 0) {
    return null;
  }
  if (!more && trips.length <= MAX_SEGMENTS) {
    return (
      <div
        className="review-progress"
        aria-hidden="true"
        style={{ gridTemplateColumns: `repeat(${trips.length}, minmax(0, 1fr))` }}
      >
        {trips.map((trip) => (
          <span
            key={trip.id}
            className={`review-progress__seg${
              settled[trip.id] !== undefined
                ? ' review-progress__seg--done'
                : trip.id === currentId
                  ? ' review-progress__seg--current'
                  : ''
            }`}
          />
        ))}
      </div>
    );
  }
  const reviewed = trips.filter((trip) => settled[trip.id] !== undefined).length;
  const share = (count: number) => `${(count / trips.length) * 100}%`;
  return (
    <div className="review-progress review-progress--bar" aria-hidden="true">
      <span className="review-progress__fill" style={{ width: share(reviewed) }} />
      {currentId !== null ? (
        <span className="review-progress__marker" style={{ width: share(1) }} />
      ) : null}
    </div>
  );
}

/** Category definitions as an overlay, so opening it never moves the drive controls. */
function CategoryGlossary() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div className="glossary review-glossary" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="glossary__trigger"
        aria-expanded={open}
        aria-controls={CATEGORY_DEFS_ID}
        onClick={() => setOpen((value) => !value)}
      >
        What counts as business?
      </button>
      <div className="glossary__panel" id={CATEGORY_DEFS_ID} hidden={!open}>
        <p>
          Business — a drive for a client, job site, or work errand. Commute — your regular trip
          to your usual workplace. Personal — any other drive.
        </p>
      </div>
    </div>
  );
}

interface ReviewQueueProps {
  /** Reports the Unreviewed queue's size so the shell can carry it on the Review tab. */
  onToReviewChange?: (count: string | null) => void;
  /** Reports the vehicle on the newest loaded drive, to prefill a hand-added one. */
  onDefaultVehicleChange?: (vehicle: string) => void;
  /** A drive added elsewhere; it joins the queue as the current drive without a reload. */
  addedTrip?: AddedTrip | null;
  /** "Open ledger" on the caught-up screen. */
  onOpenLedger?: () => void;
  /** "Add missed drive" on the caught-up screen. */
  onAddTrip?: () => void;
  /** Whether the Review tab is the one on screen; keyboard shortcuts only listen while it is. */
  active?: boolean;
}

export default function ReviewQueue({
  onToReviewChange,
  onDefaultVehicleChange,
  addedTrip = null,
  onOpenLedger,
  onAddTrip,
  active = true,
}: ReviewQueueProps = {}) {
  const [filter, setFilter] = useState<Filter>('unreviewed');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TripDraft>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  /** Failures are shown with the drive that failed, never above the queue. */
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [sessionExpired, setSessionExpired] = useState(false);
  /** Select mode: checkboxes and bulk actions in place of the queue or list. */
  const [selectMode, setSelectMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const savedPlaces = usePlaces();
  /** The one inline place form that is open: which drive and end, and the place when editing. */
  const [placeEditor, setPlaceEditor] = useState<{ tripId: string; stop: TripStop } | null>(null);
  const [placeBusy, setPlaceBusy] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ id: string; action: SavingAction } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  /** Explicit address disclosure choices; unset falls back to the draft. */
  const [addressOpen, setAddressOpen] = useState<Record<string, boolean>>({});
  /**
   * Drives confirmed in this visit to the Unreviewed queue. They leave the
   * queue as a one-line receipt with Undo, so a mis-tap is one tap to reverse.
   */
  const [settled, setSettled] = useState<Record<string, Trip>>({});
  /** The most recent confirm, offered for Undo while the queue is still going. */
  const [lastSettledId, setLastSettledId] = useState<string | null>(null);
  /** The last outing confirm, offered for Undo with the states it replaced. */
  const [lastBatch, setLastBatch] = useState<{
    ids: string[];
    previous: TripReviewState[];
    category: TripCategory;
  } | null>(null);
  /**
   * Outing drives the owner ticked or unticked by hand. The rest follow
   * `tickedByDefault`: ticked, unless the drive is a GPS blip.
   */
  const [tickChoices, setTickChoices] = useState<Record<string, boolean>>({});
  /** Purpose notes confirmed this visit, most recent first. */
  const [sessionNotes, setSessionNotes] = useState<string[]>([]);
  /** The note on the previously confirmed drive, when it had one. */
  const [lastConfirmedNote, setLastConfirmedNote] = useState<string | null>(null);
  /** The drive on screen in the Unreviewed queue; null means the first one waiting. */
  const [currentId, setCurrentId] = useState<string | null>(null);
  /** Bumped whenever the list is replaced, so a slow older page never lands in the wrong list. */
  const generationRef = useRef(0);
  const [handledAddNonce, setHandledAddNonce] = useState<number | null>(
    addedTrip?.nonce ?? null,
  );

  // A drive added from another tab joins the queue in place, as the drive on
  // screen; typed drafts on the other drives survive.
  if (addedTrip !== null && addedTrip.nonce !== handledAddNonce) {
    const { trip } = addedTrip;
    setHandledAddNonce(addedTrip.nonce);
    if (filter === 'all' || trip.review_status === 'unreviewed') {
      setTrips((current) => insertByStart(current, trip));
      setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(trip) }));
      setSettled((current) => withoutKey(current, trip.id));
      setCurrentId(trip.id);
      setAnnouncement(`Drive added to the review queue: ${formatDateTime(trip.started_at)}.`);
      setFocusTarget(filter === 'all' ? { kind: 'category', id: trip.id } : { kind: 'drive', id: trip.id });
    }
  }

  useEffect(() => {
    let cancelled = false;

    listTrips({ ...paramsForFilter(filter), limit: PAGE_LIMIT })
      .then((response) => {
        if (cancelled) {
          return;
        }
        setTrips(response.trips);
        setNextCursor(response.next_cursor);
        setSettled({});
        setLastSettledId(null);
        setLastBatch(null);
        setTickChoices({});
        setCardErrors({});
        setDrafts((current) => seedDrafts(current, response.trips));
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof SessionExpiredError) {
          setSessionExpired(true);
        } else {
          setError(describeFailure('load'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filter, reloadKey]);

  useEffect(() => {
    if (focusTarget === null) {
      return;
    }
    let element: HTMLElement | null = null;
    switch (focusTarget.kind) {
      case 'drive':
        element = document.getElementById(`${domId(focusTarget.id)}-when`);
        break;
      case 'category':
        element =
          document.getElementById(`${domId(focusTarget.id)}-category`)?.querySelector('button') ??
          null;
        break;
      case 'undo':
        element = document.getElementById(`${domId(focusTarget.id)}-undo`);
        break;
      case 'done':
        element = document.getElementById(DONE_HEADING_ID);
        break;
      case 'heading':
        break;
    }
    (element ?? document.getElementById(HEADING_ID))?.focus();
  }, [focusTarget]);

  const pending = trips.filter((trip) => settled[trip.id] === undefined);
  const isQueue = filter === 'unreviewed';
  const current = isQueue
    ? (pending.find((trip) => trip.id === currentId) ?? pending[0] ?? null)
    : null;
  // Home is inferred from every loaded drive, so it holds steady as drives are confirmed.
  const homes = useMemo(() => homeAnchors(savedPlaces.places, trips), [savedPlaces.places, trips]);
  const outings = useMemo(
    () =>
      isQueue
        ? groupOutings(
            trips.filter((trip) => settled[trip.id] === undefined),
            homes,
          )
        : new Map<string, Outing<Trip>>(),
    [isQueue, trips, settled, homes],
  );
  const tempo = useTempo(trips, active && filter === 'unreviewed');
  const [tempoDismissed, setTempoDismissed] = useState<Record<string, true>>({});
  const tempoMatches = useMemo(() => {
    const matches: Record<string, TempoMatch> = {};
    if (tempo.records.length === 0) {
      return matches;
    }
    for (const trip of trips) {
      const match = matchTempoRecord(trip, tempo.records);
      if (match !== null && (match.record.comment ?? '').trim() !== '') {
        matches[trip.id] = match;
      }
    }
    return matches;
  }, [trips, tempo.records]);
  const tempoLog = useMemo(() => tempoEntries(tempo.records), [tempo.records]);
  const currentIndex = current === null ? -1 : pending.indexOf(current);
  const leftAfterCurrent = pending.length - currentIndex - 1;

  // The queue fetches the next page before the owner reaches the end of this one.
  const shouldPrefetch =
    isQueue &&
    !loading &&
    !sessionExpired &&
    error === null &&
    loadMoreError === null &&
    nextCursor !== null &&
    leftAfterCurrent < PREFETCH_WITHIN;

  useEffect(() => {
    if (!shouldPrefetch || nextCursor === null) {
      return;
    }
    let cancelled = false;
    listTrips({ ...paramsForFilter(filter), limit: PAGE_LIMIT, cursor: nextCursor })
      .then((response) => {
        if (cancelled) {
          return;
        }
        setTrips((existing) => appendNew(existing, response.trips));
        setNextCursor(response.next_cursor);
        setDrafts((existing) => seedDrafts(existing, response.trips));
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof SessionExpiredError) {
          setSessionExpired(true);
        } else {
          setLoadMoreError(describeFailure('loadMore'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [shouldPrefetch, nextCursor, filter]);

  function selectFilter(nextFilter: Filter) {
    if (nextFilter === filter) {
      return;
    }
    generationRef.current += 1;
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    setSessionExpired(false);
    setCurrentId(null);
    setSelectMode(false);
    setFilter(nextFilter);
  }

  function triggerReload() {
    generationRef.current += 1;
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    setSessionExpired(false);
    setReloadKey((key) => key + 1);
  }

  /** Server copies of drives changed by a bulk action or its Undo. */
  function handleBulkChanged(updated: Trip[]) {
    const byId = new Map(updated.map((trip) => [trip.id, trip]));
    setTrips((existing) => existing.map((trip) => byId.get(trip.id) ?? trip));
    setDrafts((existing) => {
      const next = { ...existing };
      for (const trip of updated) {
        next[trip.id] = draftFromTrip(trip);
      }
      return next;
    });
    if (isQueue) {
      // Drives reviewed in bulk leave the queue like any confirmed drive; Undo returns them.
      setSettled((existing) => {
        const next = { ...existing };
        for (const trip of updated) {
          if (trip.review_status === 'reviewed') {
            next[trip.id] = trip;
          } else {
            delete next[trip.id];
          }
        }
        return next;
      });
    }
  }

  function openPlaceEditor(trip: Trip, stop: TripStop) {
    setPlaceError(null);
    setPlaceEditor({ tripId: trip.id, stop });
  }

  function closePlaceEditor() {
    setPlaceEditor(null);
    setPlaceError(null);
  }

  /** Runs one place change; failures stay in the form, a lapsed session shows the usual panel. */
  async function runPlaceChange(work: () => Promise<void>, announcement: string) {
    setPlaceBusy(true);
    setPlaceError(null);
    try {
      await work();
      setPlaceEditor(null);
      setAnnouncement(announcement);
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else if (err instanceof ApiError && err.code === 'duplicate_address' && err.detail !== null) {
        setPlaceError(err.detail);
      } else {
        setPlaceError("Couldn't save the place. Try again.");
      }
    } finally {
      setPlaceBusy(false);
    }
  }

  function stopCoordinates(trip: Trip, stop: TripStop): { lat: number; lng: number } | null {
    const lat = stop === 'start' ? trip.start_lat : trip.end_lat;
    const lng = stop === 'start' ? trip.start_lng : trip.end_lng;
    return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null;
  }

  function updateDraft(trip: Trip, patch: Partial<TripDraft>) {
    setDrafts((existing) => ({
      ...existing,
      [trip.id]: { ...(existing[trip.id] ?? draftFromTrip(trip)), ...patch },
    }));
  }

  /** The All list's explicit "Load older drives". */
  async function handleLoadOlder() {
    if (nextCursor === null) {
      return;
    }
    const generation = generationRef.current;

    setLoadingMore(true);
    setLoadMoreError(null);

    try {
      const response = await listTrips({
        ...paramsForFilter(filter),
        limit: PAGE_LIMIT,
        cursor: nextCursor,
      });
      if (generation !== generationRef.current) {
        return;
      }
      setTrips((existing) => appendNew(existing, response.trips));
      setNextCursor(response.next_cursor);
      setDrafts((existing) => seedDrafts(existing, response.trips));
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else if (generation === generationRef.current) {
        setLoadMoreError(describeFailure('loadMore'));
      }
    } finally {
      setLoadingMore(false);
    }
  }

  function moveTo(next: Trip | null) {
    setCurrentId(next?.id ?? null);
    if (next !== null) {
      setFocusTarget({ kind: 'drive', id: next.id });
    } else if (nextCursor === null) {
      setFocusTarget({ kind: 'done' });
    } else {
      setFocusTarget({ kind: 'heading' });
    }
  }

  function handleSkip(trip: Trip) {
    const next = nextInQueue(pending, trip.id, nextCursor !== null);
    if (next === null) {
      setAnnouncement(
        nextCursor !== null ? 'Loading more drives…' : 'This is the only drive left to review.',
      );
      return;
    }
    setCardErrors((existing) => withoutKey(existing, trip.id));
    setAnnouncement('Drive skipped. It stays in the queue.');
    moveTo(next);
  }

  /** Remembers a confirmed drive's note for the recent-note chips. */
  function rememberNote(note: string | null) {
    setLastConfirmedNote(note);
    if (note !== null) {
      setSessionNotes((existing) => [note, ...existing.filter((item) => item !== note)]);
    }
  }

  /** Whether `item` is ticked in the outing shown for the current drive `trip`. */
  function isTicked(item: Trip, trip: Trip): boolean {
    return item.id === trip.id || (tickChoices[item.id] ?? tickedByDefault(item));
  }

  /** Ids ticked in the outing for `trip`; just the drive itself when it is alone or all others are unticked. */
  function tickedIds(trip: Trip): string[] {
    const outing = outings.get(trip.id);
    if (outing === undefined || filter !== 'unreviewed') {
      return [trip.id];
    }
    return outing.trips.filter((item) => isTicked(item, trip)).map((item) => item.id);
  }

  /** Brings a collapsed outing back: the defaults, or every drive when the defaults leave only one. */
  function regroupOuting(trip: Trip, outing: Outing<Trip>) {
    const byDefault = outing.trips.filter((item) => item.id === trip.id || tickedByDefault(item)).length;
    setTickChoices((existing) => {
      const next = { ...existing };
      for (const item of outing.trips) {
        if (byDefault >= 2) {
          delete next[item.id];
        } else {
          next[item.id] = true;
        }
      }
      return next;
    });
  }

  function confirmCurrent(trip: Trip) {
    if (tickedIds(trip).length >= 2) {
      void handleConfirmOuting(trip);
    } else {
      void handleConfirm(trip);
    }
  }

  async function handleConfirmOuting(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const ids = tickedIds(trip);
    if (draft.category === 'unassigned' || ids.length < 2 || saving !== null) {
      return;
    }
    const note = emptyToNull(draft.purpose_note);
    const idSet = new Set(ids);
    const index = pending.findIndex((item) => item.id === trip.id);
    const nextTrip =
      pending.slice(index + 1).find((item) => !idSet.has(item.id)) ??
      (nextCursor !== null ? null : (pending.find((item) => !idSet.has(item.id)) ?? null));

    setSaving({ id: trip.id, action: 'confirm' });
    setCardErrors((existing) => withoutKey(existing, trip.id));
    try {
      // Edits to the current drive's addresses or distance are saved first, so the
      // batch (which only sets category, note and review state) never drops them.
      const edits: UpdateTripPayload = {};
      if (draft.start_address.trim() !== (trip.start_address ?? '').trim()) {
        edits.start_address = emptyToNull(draft.start_address);
      }
      if (draft.end_address.trim() !== (trip.end_address ?? '').trim()) {
        edits.end_address = emptyToNull(draft.end_address);
      }
      const miles = changedMiles(trip, draft);
      if (miles !== null) {
        edits.distance_miles = miles;
      }
      if (Object.keys(edits).length > 0) {
        await updateTrip(trip.id, edits);
      }
      const response = await batchUpdateTrips(ids, {
        category: draft.category,
        purpose_note: note,
        review_status: 'reviewed',
      });
      handleBulkChanged(response.updated);
      setLastBatch({ ids, previous: response.previous, category: draft.category });
      setLastSettledId(null);
      setTickChoices({});
      rememberNote(note);
      setAnnouncement(`${describeDrives(response.updated.length)} reviewed as one outing.`);
      moveTo(nextTrip);
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((existing) => ({ ...existing, [trip.id]: describeFailure('save') }));
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleUndoBatch() {
    if (lastBatch === null || saving !== null) {
      return;
    }
    const { ids, previous } = lastBatch;
    setSaving({ id: ids[0], action: 'unreview' });
    setCardErrors((existing) => withoutKey(existing, ids[0]));
    try {
      const updated = await restoreTrips(previous);
      handleBulkChanged(updated);
      setLastBatch(null);
      setAnnouncement(`Undone. ${describeDrives(updated.length)} back in the queue.`);
      setCurrentId(ids[0]);
      setFocusTarget({ kind: 'drive', id: ids[0] });
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((existing) => ({ ...existing, [ids[0]]: describeFailure('bulkUndo') }));
        setFocusTarget({ kind: 'undo', id: ids[0] });
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleConfirm(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    if (draft.category === 'unassigned') {
      return;
    }

    // Correcting a reviewed record omits the stamp so its original `reviewed_at`
    // survives; a fresh confirm stamps it.
    const isCorrection = trip.review_status === 'reviewed';

    const payload: UpdateTripPayload = {
      category: draft.category,
      start_address: emptyToNull(draft.start_address),
      end_address: emptyToNull(draft.end_address),
      purpose_note: emptyToNull(draft.purpose_note),
      ...(isCorrection ? {} : { review_status: 'reviewed' as const }),
    };
    const miles = changedMiles(trip, draft);
    if (miles !== null) {
      payload.distance_miles = miles;
    }

    const nextTrip = isQueue ? nextInQueue(pending, trip.id, nextCursor !== null) : null;

    setSaving({ id: trip.id, action: 'confirm' });
    setCardErrors((existing) => withoutKey(existing, trip.id));

    try {
      const updated = await updateTrip(trip.id, payload);
      const reviewed: Trip = { ...trip, ...payload, ...updated };

      setTrips((existing) => existing.map((item) => (item.id === trip.id ? reviewed : item)));
      setDrafts((existing) => ({ ...existing, [trip.id]: draftFromTrip(reviewed) }));

      const label = formatDateTime(trip.started_at);
      if (isCorrection) {
        setAnnouncement(`Drive updated: ${label}.`);
        // The save control disappears once the draft is clean again, so focus
        // stays in the card rather than falling back to the document.
        setFocusTarget({ kind: 'category', id: trip.id });
      } else if (isQueue) {
        setSettled((existing) => ({ ...existing, [trip.id]: reviewed }));
        setLastSettledId(trip.id);
        setLastBatch(null);
        rememberNote(emptyToNull(draft.purpose_note));
        setAnnouncement(
          nextCursor === null
            ? `Drive reviewed: ${label}. ${describeDrives(pending.length - 1)} left.`
            : `Drive reviewed: ${label}.`,
        );
        moveTo(nextTrip);
      } else {
        setAnnouncement(`Drive reviewed: ${label}.`);
        setFocusTarget({ kind: 'category', id: trip.id });
      }
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((existing) => ({ ...existing, [trip.id]: describeFailure('save') }));
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleMarkUnreviewed(trip: Trip) {
    const fromReceipt = settled[trip.id] !== undefined;
    setSaving({ id: trip.id, action: 'unreview' });
    setCardErrors((existing) => withoutKey(existing, trip.id));

    try {
      const updated = await updateTrip(trip.id, { review_status: 'unreviewed' });
      const unreviewed: Trip = {
        ...trip,
        ...updated,
        review_status: 'unreviewed',
        reviewed_at: null,
      };

      setTrips((existing) =>
        existing.map((item) => (item.id === trip.id ? unreviewed : item)),
      );
      setSettled((existing) => withoutKey(existing, trip.id));
      setLastSettledId((existing) => (existing === trip.id ? null : existing));
      setLastBatch(null);
      setDrafts((existing) => ({ ...existing, [trip.id]: draftFromTrip(unreviewed) }));
      setAnnouncement(
        fromReceipt
          ? `Undone. Drive back in the queue: ${formatDateTime(trip.started_at)}.`
          : `Drive marked unreviewed: ${formatDateTime(trip.started_at)}.`,
      );
      if (fromReceipt) {
        // The undone drive comes straight back on screen to be fixed.
        setCurrentId(trip.id);
        setFocusTarget({ kind: 'drive', id: trip.id });
      } else {
        setFocusTarget({ kind: 'category', id: trip.id });
      }
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((existing) => ({ ...existing, [trip.id]: describeFailure('unreview') }));
        if (fromReceipt) {
          setFocusTarget({ kind: 'undo', id: trip.id });
        }
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleDelete(trip: Trip) {
    const label = formatDateTime(trip.started_at);
    if (
      !window.confirm(
        `Delete the ${formatMiles(trip.distance_miles)} mi drive on ${label}? This can't be undone.`,
      )
    ) {
      return;
    }
    const nextTrip = isQueue ? nextInQueue(pending, trip.id, nextCursor !== null) : null;
    setSaving({ id: trip.id, action: 'delete' });
    setCardErrors((existing) => withoutKey(existing, trip.id));
    try {
      await deleteTrip(trip.id);
      setTrips((existing) => existing.filter((item) => item.id !== trip.id));
      setDrafts((existing) => withoutKey(existing, trip.id));
      setAnnouncement(`Drive deleted: ${label}.`);
      if (isQueue) {
        moveTo(nextTrip);
      } else {
        setFocusTarget({ kind: 'heading' });
      }
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((existing) => ({ ...existing, [trip.id]: describeFailure('delete') }));
      }
    } finally {
      setSaving(null);
    }
  }

  // Desktop shortcuts for the Unreviewed queue: b / c / p choose the category,
  // Enter confirms, s skips. The handler is re-pointed every render so the one
  // document listener always sees the current drive and draft.
  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    shortcutRef.current = (event) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        current === null ||
        loading ||
        sessionExpired ||
        saving !== null
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      // Typing a purpose note or address must never trigger a shortcut.
      if (
        target?.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
        ) != null
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      const category = CATEGORY_OPTIONS.find((option) => option.key === key);
      if (category !== undefined) {
        event.preventDefault();
        updateDraft(current, { category: category.value });
      } else if (key === 's') {
        event.preventDefault();
        handleSkip(current);
      } else if (key === 'enter') {
        // A focused control keeps its own Enter, so Skip or a tile never confirms.
        if (target?.closest('button, a, summary, [role="button"]') != null) {
          return;
        }
        const draft = drafts[current.id] ?? draftFromTrip(current);
        if (draft.category === 'unassigned') {
          return;
        }
        event.preventDefault();
        confirmCurrent(current);
      }
    };
  });
  const shortcutsOn = active && isQueue;
  useEffect(() => {
    if (!shortcutsOn) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => shortcutRef.current(event);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [shortcutsOn]);

  const settledTrips = trips.filter((trip) => settled[trip.id] !== undefined);
  const settledMiles = settledTrips.reduce((sum, trip) => sum + trip.distance_miles, 0);
  const pendingMiles = pending.reduce((sum, trip) => sum + trip.distance_miles, 0);
  const more = nextCursor !== null;
  const countLabel = `${pending.length}${more ? '+' : ''}`;
  const queueClear = pending.length === 0 && !more;
  // Only the Unreviewed filter knows how many drives are left; under All the
  // tab keeps the last count it was given.
  const toReview = !loading && isQueue && error === null ? countLabel : null;
  const defaultVehicle = trips[0]?.vehicle_name ?? '';

  useEffect(() => {
    if (toReview !== null) {
      onToReviewChange?.(toReview);
    }
  }, [toReview, onToReviewChange]);

  useEffect(() => {
    if (defaultVehicle !== '') {
      onDefaultVehicleChange?.(defaultVehicle);
    }
  }, [defaultVehicle, onDefaultVehicleChange]);

  const ready = !loading && !sessionExpired && !(error !== null && trips.length === 0);

  function renderSummary(): ReactNode {
    if (!ready || selectMode) {
      return null;
    }
    if (!isQueue) {
      return pending.length === 0 ? null : (
        <p className="review__summary">
          {`${countLabel} ${pending.length === 1 && !more ? 'drive' : 'drives'} · ${formatMiles(pendingMiles)} mi`}
        </p>
      );
    }
    const total = `${trips.length}${more ? '+' : ''}`;
    if (current !== null) {
      return (
        <p className="review__summary">
          <span className="visually-hidden">Drive </span>
          <strong>{`${trips.indexOf(current) + 1} of ${total}`}</strong>
          {` · ${formatMiles(pendingMiles)} mi left`}
          <span className="visually-hidden">
            {`, ${settledTrips.length} reviewed this visit`}
          </span>
        </p>
      );
    }
    if (queueClear && settledTrips.length > 0) {
      return (
        <p className="review__summary">
          <strong>{`${total} of ${total}`}</strong> · done
        </p>
      );
    }
    return null;
  }

  function renderGlossary() {
    return <CategoryGlossary />;
  }

  function renderRoute(trip: Trip, draft: TripDraft, withMap = false) {
    const tripDomId = domId(trip.id);
    const addressesId = `${tripDomId}-addresses`;
    // Addresses are summarised per field, so a half-known route never
    // claims to have none.
    const startAddress = draft.start_address.trim();
    const endAddress = draft.end_address.trim();
    const hasStart = startAddress !== '';
    const hasEnd = endAddress !== '';
    // Captures that already know the route rest collapsed; a drive with
    // a missing address opens straight into the fields it needs.
    const openNow = addressOpen[trip.id] ?? !(hasStart && hasEnd);
    const mapsUrl = mapsDirectionsUrl(trip, startAddress, endAddress);
    const startLabel = labelFor(trip, 'start', savedPlaces.places, draft.start_address);
    const endLabel = labelFor(trip, 'end', savedPlaces.places, draft.end_address);
    // A place name adds a muted address line under its stop; the route line stretches to match.
    const startSub = startLabel.address !== null;
    const endSub = endLabel.address !== null;
    const lineHeight = 74 + (startSub ? SUB_LINE_PX : 0);
    const summaryStart = startLabel.place !== null ? `${startLabel.name}, ${startAddress}` : startAddress;
    const summaryEnd = endLabel.place !== null ? `${endLabel.name}, ${endAddress}` : endAddress;
    const addressSummaryNamed = hasStart
      ? `${summaryStart} to ${hasEnd ? summaryEnd : 'Add destination'}`
      : hasEnd
        ? `Add start to ${summaryEnd}`
        : 'Add addresses';

    return (
      <div className="route">
        {withMap ? (
          <RouteMapSlot trip={trip} startLabel={startLabel.name} endLabel={endLabel.name} />
        ) : null}
        <button
          type="button"
          className="route__toggle"
          aria-expanded={openNow}
          aria-controls={addressesId}
          aria-label={`${addressSummaryNamed}, ${openNow ? 'hide' : 'edit'} addresses`}
          onClick={() =>
            setAddressOpen((existing) => ({ ...existing, [trip.id]: !openNow }))
          }
        >
          <svg
            className="route__line"
            width="14"
            height={lineHeight}
            viewBox={`0 0 14 ${lineHeight}`}
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="7" cy="6" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
            <line
              x1="7"
              y1="13"
              x2="7"
              y2={lineHeight - 13}
              stroke="var(--progress-track)"
              strokeWidth="2"
              strokeDasharray="3 4"
            />
            <circle cx="7" cy={lineHeight - 6} r="6" fill="currentColor" />
          </svg>
          <span className="route__places" aria-hidden="true">
            <span className={`route__place route__place--start${hasStart ? '' : ' route__place--missing'}`}>
              {hasStart ? (startLabel.name ?? startAddress) : 'Add start'}
              {startSub ? <span className="route__sub">{startLabel.address}</span> : null}
            </span>
            <span className={`route__place route__place--end${hasEnd ? '' : ' route__place--missing'}`}>
              {hasEnd ? (endLabel.name ?? endAddress) : 'Add destination'}
              {endSub ? <span className="route__sub">{endLabel.address}</span> : null}
            </span>
          </span>
          <span className="route__action" aria-hidden="true">
            {openNow ? 'Hide' : 'Edit'}
          </span>
        </button>

        {mapsUrl !== null ? (
          <a className="route__maps" href={mapsUrl} target="_blank" rel="noopener noreferrer">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />
            </svg>
            Open in Maps<span className="visually-hidden"> (opens Google Maps)</span>
          </a>
        ) : null}

        {(['start', 'end'] as const).map((stop) => renderStopPlace(trip, draft, stop))}

        <div className="route__panel" id={addressesId} hidden={!openNow}>
          <label className="field">
            <span className="field__label">Start address</span>
            <input
              type="text"
              autoComplete="street-address"
              enterKeyHint="next"
              value={draft.start_address}
              onChange={(event) => updateDraft(trip, { start_address: event.target.value })}
              placeholder="Add start address"
            />
          </label>

          <label className="field">
            <span className="field__label">End address</span>
            <input
              type="text"
              autoComplete="street-address"
              enterKeyHint="next"
              value={draft.end_address}
              onChange={(event) => updateDraft(trip, { end_address: event.target.value })}
              placeholder="Add destination"
            />
          </label>

          <label className="field">
            <span className="field__label">Distance (mi)</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.1"
              value={draft.miles}
              onChange={(event) => updateDraft(trip, { miles: event.target.value })}
            />
          </label>
        </div>
      </div>
    );
  }

  /** One end of the drive: its saved-place status, and the inline form when open. */
  function renderStopPlace(trip: Trip, draft: TripDraft, stop: TripStop) {
    const coords = stopCoordinates(trip, stop);
    if (coords === null) {
      return null;
    }
    const label = labelFor(trip, stop, savedPlaces.places, stop === 'start' ? draft.start_address : draft.end_address);
    const place = label.place;
    if (place === null && !savedPlaces.canEdit) {
      return null;
    }
    const tag = stop === 'start' ? 'Start' : 'End';
    const address = (stop === 'start' ? draft.start_address : draft.end_address).trim();
    const editing = placeEditor?.tripId === trip.id && placeEditor.stop === stop;
    const formId = `${domId(trip.id)}-place-${stop}`;
    // A spot can sit outside every saved spot's radius but still have the
    // same address as a saved place. Offer to add it there instead of
    // trying to create a duplicate place (which the API refuses with 409).
    const sameAddressPlace =
      place === null && address !== ''
        ? savedPlaces.places.find(
            (candidate) => candidate.address !== null && addressKey(candidate.address) === addressKey(address),
          ) ?? null
        : null;

    return (
      <div className="route__stop" key={stop}>
        <div className="route__stop-row">
          <span className="route__stop-tag">{tag}</span>
          {place !== null ? <span className="place-pill">Saved place</span> : null}
          {savedPlaces.canEdit && !editing ? (
            sameAddressPlace !== null ? (
              <button
                type="button"
                className="route__stop-btn"
                disabled={placeBusy}
                onClick={() => {
                  void runPlaceChange(
                    async () => {
                      await savedPlaces.addPin(sameAddressPlace.id, {
                        lat: coords.lat,
                        lng: coords.lng,
                      });
                    },
                    `Spot added to ${sameAddressPlace.name}.`,
                  );
                }}
              >
                {`Add spot to ${sameAddressPlace.name}`}
                <span className="visually-hidden">
                  {` (${tag.toLowerCase()}${address !== '' ? `: ${address}` : ''})`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                className="route__stop-btn"
                aria-controls={formId}
                onClick={() => openPlaceEditor(trip, stop)}
              >
                {place !== null ? 'Edit place' : 'Save as place'}
                <span className="visually-hidden">
                  {place !== null ? ` (${place.name})` : ` (${tag.toLowerCase()}${address !== '' ? `: ${address}` : ''})`}
                </span>
              </button>
            )
          ) : null}
        </div>
        {editing ? (
          <div id={formId}>
            <PlaceForm
              key={place?.id ?? 'new'}
              idPrefix={formId}
              mode={place !== null ? 'edit' : 'create'}
              initialName={place !== null ? place.name : nameFromAddress(address)}
              initialCategory={place?.suggested_category ?? null}
              busy={placeBusy}
              error={placeError}
              onCancel={closePlaceEditor}
              onSave={(name, category) => {
                if (place !== null) {
                  void runPlaceChange(
                    async () => {
                      await savedPlaces.update(place.id, { name, suggested_category: category });
                    },
                    `Place updated: ${name}.`,
                  );
                } else {
                  void runPlaceChange(
                    async () => {
                      await savedPlaces.create({
                        name,
                        lat: coords.lat,
                        lng: coords.lng,
                        address: address === '' ? null : address,
                        suggested_category: category,
                      });
                    },
                    `Place saved: ${name}.`,
                  );
                }
              }}
              onDelete={
                place !== null
                  ? () => {
                      if (
                        !window.confirm(
                          `Delete the place "${place.name}"? Drives keep their street addresses.`,
                        )
                      ) {
                        return;
                      }
                      void runPlaceChange(() => savedPlaces.remove(place.id), `Place deleted: ${place.name}.`);
                    }
                  : undefined
              }
            />
          </div>
        ) : null}
      </div>
    );
  }

  /** "Usually Business here": a one-tap suggestion from the end place; never applied on its own. */
  function renderCategoryHint(trip: Trip, draft: TripDraft) {
    if (draft.category !== 'unassigned') {
      return null;
    }
    const place = labelFor(trip, 'end', savedPlaces.places).place;
    const suggested: PlaceCategory | null = place?.suggested_category ?? null;
    if (place === null || suggested === null) {
      return null;
    }
    const categoryLabel = CATEGORY_LABELS[suggested];
    return (
      <button
        type="button"
        className="place-hint"
        onClick={() => updateDraft(trip, { category: suggested })}
      >
        Usually {categoryLabel} here
        <span className="visually-hidden"> ({place.name}). Select {categoryLabel}.</span>
      </button>
    );
  }

  function renderPurpose(trip: Trip, draft: TripDraft, withRecent = false) {
    return (
      <div className="drive-card__purpose-wrap">
        <label className="field drive-card__purpose">
          <span className="field__label">Purpose note</span>
          <input
            type="text"
            enterKeyHint="done"
            value={draft.purpose_note}
            onChange={(event) => updateDraft(trip, { purpose_note: event.target.value })}
            placeholder={
              draft.category === 'business' ? 'Who or what was it for?' : 'e.g. Client site visit'
            }
          />
        </label>
        {withRecent ? renderRecentNotes(trip) : null}
      </div>
    );
  }

  /**
   * One-tap chips for notes used lately, led by the saved place the drive ends
   * at; the row is absent when there is nothing to offer.
   */
  function renderRecentNotes(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const endPlace = labelFor(trip, 'end', savedPlaces.places, draft.end_address).place;
    // Home is where most drives end and never what one was for.
    const placeNote =
      endPlace === null || endPlace.name === lastConfirmedNote || endPlace.name.trim().toLowerCase() === 'home'
        ? null
        : endPlace.name;
    const loadedReviewed = trips
      .filter((item) => item.review_status === 'reviewed' && !sessionNotes.includes((item.purpose_note ?? '').trim()))
      .sort((a, b) => (b.reviewed_at ?? '').localeCompare(a.reviewed_at ?? ''))
      .map((item) => item.purpose_note);
    const recent = distinctNotes([...sessionNotes, ...loadedReviewed], lastConfirmedNote).filter(
      (note) => note !== placeNote,
    );
    if (lastConfirmedNote === null && placeNote === null && recent.length === 0) {
      return null;
    }
    return (
      <div className="recent-notes" role="group" aria-label="Recent purpose notes">
        {placeNote !== null ? (
          <button
            type="button"
            className="recent-notes__chip"
            title={placeNote}
            onClick={() => updateDraft(trip, { purpose_note: placeNote })}
          >
            {placeNote}
            <span className="visually-hidden"> (the place this drive ends at)</span>
          </button>
        ) : null}
        {lastConfirmedNote !== null ? (
          <button
            type="button"
            className="recent-notes__chip recent-notes__chip--last"
            title={lastConfirmedNote}
            onClick={() => updateDraft(trip, { purpose_note: lastConfirmedNote })}
          >
            Same as last drive
          </button>
        ) : null}
        {recent.map((note) => (
          <button
            key={note}
            type="button"
            className="recent-notes__chip"
            title={note}
            onClick={() => updateDraft(trip, { purpose_note: note })}
          >
            {note}
          </button>
        ))}
      </div>
    );
  }

  /** A stop's short name for one-line routes: the place name, else the street line. */
  function stopName(trip: Trip, stop: TripStop): string {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const text = stopText(trip, stop, savedPlaces.places, stop === 'start' ? draft.start_address : draft.end_address);
    return text?.name ?? (stop === 'start' ? 'No start' : 'No destination');
  }

  /** "Home → Northgate": saved-place names where known. */
  function routeText(trip: Trip): string {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const start = labelFor(trip, 'start', savedPlaces.places, draft.start_address);
    const end = labelFor(trip, 'end', savedPlaces.places, draft.end_address);
    return `${start.name ?? 'No start'} → ${end.name ?? 'No destination'}`;
  }

  /** The miles a drive will be confirmed with: the typed distance, else the recorded one. */
  function milesOf(item: Trip): number {
    return changedMiles(item, drafts[item.id] ?? draftFromTrip(item)) ?? item.distance_miles;
  }

  /** The outing takes over the drive card: its span, the ticked total, and a timeline of stops. */
  function renderOutingBody(trip: Trip, outing: Outing<Trip>, ticked: readonly string[]) {
    const tripDomId = domId(trip.id);
    const tickedSet = new Set(ticked);
    const total = outing.trips
      .filter((item) => tickedSet.has(item.id))
      .reduce((sum, item) => sum + milesOf(item), 0);
    const first = outing.trips[0];
    const last = outing.trips[outing.trips.length - 1];
    const roundTrip = isHomeStop(first, 'start', homes) && isHomeStop(last, 'end', homes);
    return (
      <>
        <div className="drive-card__top">
          <h2 className="drive-card__when" id={`${tripDomId}-when`} tabIndex={-1}>
            <time dateTime={outing.firstStart}>
              {`${formatDay(outing.firstStart)} · ${formatTime(outing.firstStart)} – ${formatTime(outing.lastEnd)}`}
            </time>
          </h2>
          <p className="outing-pill" id={`${tripDomId}-meta`}>
            {`Outing · ${ticked.length} drives`}
          </p>
        </div>
        <p className="drive-card__miles">
          <span className="figure drive-card__figure">{formatMiles(total)}</span>
          <span className="drive-card__unit"> mi</span>
        </p>
        <p className="outing-lede">
          {roundTrip
            ? "You left home and came back, so these drives are grouped. Untick any that don't belong."
            : "These drives ran back to back, so they're grouped. Untick any that don't belong."}
        </p>
        {renderStops(trip, outing)}
      </>
    );
  }

  /** One stop on the outing timeline: a marker, the short name over a muted line, and a time. */
  function renderStop(stop: TimelineStop, lead: 'on' | 'off' | null) {
    const { marker, text, fallback, time } = stop;
    return (
      <li className={`stops__stop${lead === null ? '' : ` stops__stop--lead-${lead}`}`} key={stop.key}>
        <span
          className={`stops__marker stops__marker--${marker === 'home' ? 'home' : marker === 'start' ? 'start' : 'numbered'}`}
          aria-hidden="true"
        >
          {marker === 'home' ? (
            <svg {...ICON_PROPS} width={16} height={16} focusable="false">
              <path d="M4 11.5 12 5l8 6.5" />
              <path d="M6.5 10v9h11v-9" />
            </svg>
          ) : typeof marker === 'number' ? (
            marker
          ) : null}
        </span>
        <span className="stops__place">
          <span className="stops__name">
            {typeof marker === 'number' ? <span className="visually-hidden">{`Stop ${marker}: `}</span> : null}
            {text?.name ?? fallback}
          </span>
          {text?.detail ? <span className="stops__detail">{text.detail}</span> : null}
        </span>
        {time !== null ? (
          <span className="stops__time">
            {time.left ? 'left ' : <span className="visually-hidden">arrived </span>}
            {time.value}
          </span>
        ) : null}
      </li>
    );
  }

  /** One drive on the outing timeline: a connector beside a real checkbox row. */
  function renderStopDrive(drive: TimelineDrive, trip: Trip) {
    const { item, fromName, toName } = drive;
    const isCurrent = item.id === trip.id;
    const on = isTicked(item, trip);
    const blip = isGpsBlip(item);
    const time = formatTime(item.started_at);
    const miles = formatMiles(milesOf(item));
    return (
      <li className={`stops__drive${on ? ' stops__drive--on' : ''}`} key={item.id}>
        <span className="stops__line" aria-hidden="true" />
        <label
          className={`stops__row${on ? ' stops__row--ticked' : ''}${isCurrent ? ' stops__row--current' : ''}${blip ? ' stops__row--blip' : ''}`}
        >
          <input
            type="checkbox"
            checked={on}
            disabled={isCurrent || saving !== null}
            onChange={(event) => {
              const checked = event.target.checked;
              setTickChoices((existing) => ({ ...existing, [item.id]: checked }));
            }}
          />
          <span className="stops__row-text">
            {blip ? `${time} · ${miles} mi GPS blip` : `${time} drive${isCurrent ? ' · this one' : ''}`}
            <span className="visually-hidden">{`, ${fromName} to ${toName}${blip ? '' : `, ${miles} mi`}`}</span>
          </span>
          {blip ? null : (
            <span className="figure stops__miles" aria-hidden="true">
              {miles}
              <span className="stops__unit"> mi</span>
            </span>
          )}
        </label>
      </li>
    );
  }

  /**
   * The outing as an ordered timeline: where it left from, then each drive as a
   * tick row followed by where it ended. A GPS blip gets a muted row and no stop;
   * a drive that starts away from the last stop shows its start as a stop of its own.
   */
  function renderStops(trip: Trip, outing: Outing<Trip>) {
    const entries: (TimelineStop | TimelineDrive)[] = [];
    let stopNumber = 0;
    /** The drive whose end is the last stop shown, so a drive that starts there doesn't repeat it. */
    let lastEnd: { trip: Trip; name: string } | null = null;
    for (const item of outing.trips) {
      const draft = drafts[item.id] ?? draftFromTrip(item);
      const from = stopText(item, 'start', savedPlaces.places, draft.start_address);
      const to = stopText(item, 'end', savedPlaces.places, draft.end_address);
      const fromName = from?.name ?? 'Unknown start';
      const toName = to?.name ?? 'Unknown destination';

      if (lastEnd === null || startsAway(lastEnd.trip, lastEnd.name, item, fromName)) {
        entries.push({
          kind: 'stop',
          key: `${item.id}-start`,
          text: from,
          fallback: 'Unknown start',
          marker: isHomeStop(item, 'start', homes) ? 'home' : 'start',
          time: { left: true, value: formatTime(item.started_at) },
        });
        lastEnd = { trip: item, name: fromName };
      }
      entries.push({ kind: 'drive', item, fromName, toName });
      if (!isGpsBlip(item)) {
        const home = isHomeStop(item, 'end', homes);
        if (!home) {
          stopNumber += 1;
        }
        entries.push({
          kind: 'stop',
          key: `${item.id}-end`,
          text: to,
          fallback: 'Unknown destination',
          marker: home ? 'home' : stopNumber,
          time: item.ended_at === null ? null : { left: false, value: formatTime(item.ended_at) },
        });
        lastEnd = { trip: item, name: toName };
      }
    }
    return (
      <ol className="stops" aria-label="Stops and drives">
        {entries.map((entry, index) => {
          if (entry.kind === 'drive') {
            return renderStopDrive(entry, trip);
          }
          // A stop followed by a drive carries that drive's connector down from its marker.
          const next = entries[index + 1];
          const lead = next?.kind === 'drive' ? (isTicked(next.item, trip) ? 'on' : 'off') : null;
          return renderStop(entry, lead);
        })}
      </ol>
    );
  }

  /** A drive whose outing is unticked down to itself: a quiet way back to the grouped view. */
  function renderOutingReturn(trip: Trip, outing: Outing<Trip>) {
    return (
      <p className="outing-return">
        <span>{`Part of an outing of ${outing.ids.length} drives.`}</span>
        <button
          type="button"
          className="outing-return__action"
          disabled={saving !== null}
          onClick={() => regroupOuting(trip, outing)}
        >
          Review together
        </button>
      </p>
    );
  }

  function renderBatchReceipt(batch: { ids: string[]; category: TripCategory }) {
    const first = batch.ids[0];
    const isUndoing = saving?.id === first;
    const cardError = cardErrors[first];
    const miles = trips
      .filter((item) => batch.ids.includes(item.id))
      .reduce((sum, item) => sum + item.distance_miles, 0);
    return (
      <div className="review-receipt review-receipt--inline" key="batch-receipt">
        <p className="review-receipt__text">
          <span className="review-receipt__stamp">Reviewed</span>
          <span className="review-receipt__line">
            <strong>{CATEGORY_LABELS[batch.category]}</strong>
            {` · ${describeDrives(batch.ids.length)} · ${formatMiles(miles)} mi`}
          </span>
        </p>
        <button
          type="button"
          className="review-receipt__undo"
          id={`${domId(first)}-undo`}
          disabled={isUndoing}
          aria-label={`Undo review, ${describeDrives(batch.ids.length)}`}
          onClick={() => void handleUndoBatch()}
        >
          {isUndoing ? 'Undoing…' : 'Undo'}
        </button>
        {cardError !== undefined ? (
          <p className="card-alert review-receipt__alert" role="alert">
            {cardError}
          </p>
        ) : null}
      </div>
    );
  }

  function renderTiles(
    trip: Trip,
    draft: TripDraft,
    labelId: string,
    compact: boolean,
    shortcuts = false,
  ) {
    return (
      <div
        className={`category-tiles review-tiles${compact ? ' review-tiles--compact' : ''}`}
        role="group"
        aria-labelledby={labelId}
        aria-describedby={CATEGORY_DEFS_ID}
        id={`${domId(trip.id)}-category`}
      >
        {CATEGORY_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className="category-tile"
            aria-pressed={draft.category === option.value}
            aria-keyshortcuts={shortcuts ? option.key.toUpperCase() : undefined}
            onClick={() => updateDraft(trip, { category: option.value })}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        ))}
      </div>
    );
  }

  function renderDelete(trip: Trip) {
    const isSaving = saving?.id === trip.id;
    const isDeleting = isSaving && saving?.action === 'delete';
    return (
      <div className="drive-card__foot">
        <button
          type="button"
          className="drive-card__delete"
          disabled={isSaving}
          aria-label={`Delete drive, ${formatDateTime(trip.started_at)}`}
          onClick={() => void handleDelete(trip)}
        >
          {isDeleting ? 'Deleting…' : 'Delete drive'}
        </button>
      </div>
    );
  }

  function renderCardTop(trip: Trip, headingLevel: 'h2' | 'h3', badge: ReactNode) {
    const tripDomId = domId(trip.id);
    const duration = formatDuration(trip.started_at, trip.ended_at);
    const Heading = headingLevel;
    return (
      <div className="drive-card__top">
        <Heading className="drive-card__when" id={`${tripDomId}-when`} tabIndex={-1}>
          <time dateTime={trip.started_at}>
            {`${formatDay(trip.started_at)} · ${formatTime(trip.started_at)}`}
          </time>
        </Heading>
        <p className="drive-card__meta" id={`${tripDomId}-meta`}>
          {duration === null ? trip.vehicle_name : `${trip.vehicle_name} · ${duration}`}
        </p>
        {badge}
      </div>
    );
  }

  function renderMiles(trip: Trip, draft: TripDraft) {
    const miles = changedMiles(trip, draft) ?? trip.distance_miles;
    return (
      <p className="drive-card__miles">
        <span className="figure drive-card__figure">{formatMiles(miles)}</span>
        <span className="drive-card__unit"> mi</span>
      </p>
    );
  }

  function renderReceipt(trip: Trip, inline: boolean) {
    const tripDomId = domId(trip.id);
    const isUndoing = saving?.id === trip.id;
    const cardError = cardErrors[trip.id];
    const label = formatDateTime(trip.started_at);
    const Tag = inline ? 'div' : 'li';

    return (
      <Tag className={`review-receipt${inline ? ' review-receipt--inline' : ''}`} key={trip.id}>
        <p className="review-receipt__text">
          {inline ? <span className="review-receipt__stamp">Reviewed</span> : null}
          <span className="review-receipt__line">
            <span className="visually-hidden">{label}, </span>
            <strong>{CATEGORY_LABELS[trip.category]}</strong>
            {` · ${formatMiles(trip.distance_miles)} mi · ${formatTime(trip.started_at)}`}
          </span>
        </p>
        <button
          type="button"
          className="review-receipt__undo"
          id={`${tripDomId}-undo`}
          disabled={isUndoing}
          aria-label={`Undo review, ${label}`}
          onClick={() => void handleMarkUnreviewed(trip)}
        >
          {isUndoing ? 'Undoing…' : 'Undo'}
        </button>
        {cardError !== undefined ? (
          <p className="card-alert review-receipt__alert" role="alert">
            {cardError}
          </p>
        ) : null}
      </Tag>
    );
  }

  /** The Unreviewed queue: one drive, its category choice under the thumb. */
  function renderFocus(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const tripDomId = domId(trip.id);
    const isSaving = saving?.id === trip.id;
    const isConfirming = isSaving && saving?.action === 'confirm';
    const needsCategory = draft.category === 'unassigned';
    const hintId = `${tripDomId}-category-hint`;
    const errorId = `${tripDomId}-error`;
    const labelId = `${tripDomId}-category-label`;
    const cardError = cardErrors[trip.id];
    const describedBy =
      [needsCategory ? hintId : null, cardError !== undefined ? errorId : null]
        .filter(Boolean)
        .join(' ') || undefined;
    const outing = outings.get(trip.id) ?? null;
    const ticked = tickedIds(trip);
    const multi = ticked.length >= 2;
    // The note goes on every ticked drive, so the log is read around all of them.
    const around =
      tempoDismissed[trip.id] === undefined
        ? tempoAround(
            multi && outing !== null ? outing.trips.filter((item) => ticked.includes(item.id)) : [trip],
            tempoLog,
            tempoMatches[trip.id] ?? null,
          )
        : null;
    const lastReceipt =
      lastSettledId !== null && settled[lastSettledId] !== undefined
        ? (trips.find((item) => item.id === lastSettledId) ?? null)
        : null;

    return (
      <div className="review-focus">
        <article
          className="card drive-card"
          key={trip.id}
          aria-labelledby={`${tripDomId}-when ${tripDomId}-meta`}
        >
          {outing !== null && multi ? (
            renderOutingBody(trip, outing, ticked)
          ) : (
            <>
              {renderCardTop(trip, 'h2', null)}
              {renderMiles(trip, draft)}
              {renderRoute(trip, draft, true)}
              {outing !== null ? renderOutingReturn(trip, outing) : null}
              <SavePlacePrompt
                key={trip.id}
                trip={trip}
                endAddress={draft.end_address}
                onSessionExpired={() => setSessionExpired(true)}
              />
            </>
          )}
          {renderPurpose(trip, draft, true)}
          {renderDelete(trip)}
        </article>

        <div className="review-dock">
          <div className="review-dock__head">
            <p className="label" id={labelId}>
              {multi ? 'These drives were…' : 'This drive was…'}
            </p>
            {renderGlossary()}
          </div>
          {renderCategoryHint(trip, draft)}
          {renderTiles(trip, draft, labelId, false, true)}
          {needsCategory ? (
            <p className="chip-hint review-dock__hint" id={hintId}>
              {`No category yet. Choose one to confirm ${multi ? 'these drives' : 'this drive'}.`}
            </p>
          ) : null}
          {around !== null && (around.match !== null || around.neighbors.length > 0) ? (
            <TempoBox
              match={around.match}
              neighbors={around.neighbors}
              note={draft.purpose_note}
              onUse={(text) => updateDraft(trip, { purpose_note: text })}
              onDismiss={() => setTempoDismissed((existing) => ({ ...existing, [trip.id]: true }))}
            />
          ) : null}
          {cardError !== undefined ? (
            <p className="card-alert review-dock__alert" id={errorId} role="alert">
              {cardError}
            </p>
          ) : null}
          <div className="review-dock__actions">
            <button
              type="button"
              className="btn btn--primary review-dock__confirm"
              disabled={isSaving}
              aria-disabled={needsCategory ? 'true' : undefined}
              aria-describedby={describedBy}
              aria-keyshortcuts="Enter"
              onClick={() => {
                if (!needsCategory) {
                  confirmCurrent(trip);
                }
              }}
            >
              {isConfirming
                ? 'Saving…'
                : cardError !== undefined
                  ? 'Try confirming again'
                  : multi
                    ? `Confirm ${ticked.length} drives${needsCategory ? '' : ` · ${CATEGORY_LABELS[draft.category]}`}`
                    : 'Confirm & next'}
            </button>
            <button
              type="button"
              className="btn btn--ghost review-dock__skip"
              disabled={isSaving}
              aria-keyshortcuts="S"
              onClick={() => handleSkip(trip)}
            >
              Skip
            </button>
          </div>
          {multi ? (
            <p className="review-dock__outing-note">
              Each ticked drive gets this category and note, and keeps its own times and miles.
            </p>
          ) : null}
          <p className="review-dock__keys" aria-hidden="true">
            <span>
              <kbd>B</kbd> <kbd>C</kbd> <kbd>P</kbd> category
            </span>
            <span>
              <kbd>Enter</kbd> confirm
            </span>
            <span>
              <kbd>S</kbd> skip
            </span>
          </p>
          {lastBatch !== null
            ? renderBatchReceipt(lastBatch)
            : lastReceipt !== null
              ? renderReceipt(lastReceipt, true)
              : null}
        </div>
      </div>
    );
  }

  /** Under All: every loaded drive as a compact, editable card. */
  function renderListCard(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const isSaving = saving?.id === trip.id;
    const isConfirming = isSaving && saving?.action === 'confirm';
    const isUnreviewing = isSaving && saving?.action === 'unreview';
    const needsCategory = draft.category === 'unassigned';
    const tripDomId = domId(trip.id);
    const hintId = `${tripDomId}-category-hint`;
    const errorId = `${tripDomId}-error`;
    const labelId = `${tripDomId}-category-label`;
    const label = formatDateTime(trip.started_at);
    const isReviewed = trip.review_status === 'reviewed';
    const cardError = cardErrors[trip.id];
    const canSaveChanges = isReviewed && draftDiffersFromTrip(trip, draft);
    const describedBy =
      [needsCategory ? hintId : null, cardError !== undefined ? errorId : null]
        .filter(Boolean)
        .join(' ') || undefined;

    return (
      <article
        className="card drive-card drive-card--compact"
        key={trip.id}
        aria-labelledby={`${tripDomId}-when ${tripDomId}-meta`}
      >
        {/* Two columns on a wide screen: the drive on the left, the decision on
            the right, as in the Unreviewed queue. Phones read them as one column. */}
        <div className="drive-card__side">
          {renderCardTop(
            trip,
            'h3',
            <span className={`badge badge--${trip.review_status}`}>
              {isReviewed ? 'Reviewed' : 'Unreviewed'}
            </span>,
          )}
          {renderMiles(trip, draft)}
          {renderRoute(trip, draft)}
        </div>

        <div className="drive-card__decide">
          <p className="label drive-card__label" id={labelId}>
            Category
          </p>
          {renderCategoryHint(trip, draft)}
          {renderTiles(trip, draft, labelId, true)}

          {needsCategory ? (
            <p className="chip-hint" id={hintId}>
              {isReviewed
                ? 'No category yet. Choose one, then save changes.'
                : 'No category yet. Choose one to confirm this drive.'}
            </p>
          ) : null}

          {renderPurpose(trip, draft)}

          {cardError !== undefined ? (
            <p className="card-alert" id={errorId} role="alert">
              {cardError}
            </p>
          ) : null}

          {isReviewed ? (
            <div className="drive-card__actions">
              {/* A reviewed record has nothing left to confirm. Only a real edit
                  earns a commit, so the reversible action is the action at rest. */}
              {canSaveChanges ? (
                <button
                  type="button"
                  className="btn btn--primary btn--block"
                  disabled={isSaving}
                  aria-label={`Save changes, ${label}`}
                  aria-describedby={cardError !== undefined ? errorId : undefined}
                  onClick={() => void handleConfirm(trip)}
                >
                  {isConfirming ? 'Saving…' : 'Save changes'}
                </button>
              ) : null}

              <button
                type="button"
                className="btn btn--quiet btn--block"
                disabled={isSaving}
                aria-label={`Mark unreviewed, ${label}`}
                onClick={() => void handleMarkUnreviewed(trip)}
              >
                {isUnreviewing ? 'Marking…' : 'Mark unreviewed'}
              </button>
            </div>
          ) : (
            <div className="drive-card__actions">
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={isSaving}
                aria-disabled={needsCategory ? 'true' : undefined}
                aria-describedby={describedBy}
                aria-label={`Confirm this drive, ${label}`}
                onClick={() => {
                  if (!needsCategory) {
                    void handleConfirm(trip);
                  }
                }}
              >
                {isConfirming
                  ? 'Saving…'
                  : cardError !== undefined
                    ? 'Try confirming again'
                    : 'Confirm this drive'}
              </button>
            </div>
          )}
        </div>

        {renderDelete(trip)}
      </article>
    );
  }

  function renderDone() {
    const reviewedCount = settledTrips.length;
    return (
      <div className="review-done">
        <section className="card review-done__card" aria-labelledby={DONE_HEADING_ID}>
          <svg
            className="review-done__check"
            width="72"
            height="72"
            viewBox="0 0 72 72"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="36" cy="36" r="34" />
            <path d="M22 37l9 9 19-20" />
          </svg>
          <h2 id={DONE_HEADING_ID} tabIndex={-1}>
            All caught up
          </h2>
          <p className="review-done__text">
            {reviewedCount > 0
              ? `${describeDrives(reviewedCount)} reviewed, ${formatMiles(settledMiles)} mi.`
              : 'No drives are waiting for review.'}
            <br />
            Reviewed drives stay under All if you need to change one.
          </p>
        </section>

        {reviewedCount > 0 ? (
          <>
            <p className="label review-done__label" id="review-done-list">
              Just reviewed
            </p>
            <ul className="review-done__list" aria-labelledby="review-done-list">
              {settledTrips.map((trip) => renderReceipt(trip, false))}
            </ul>
          </>
        ) : null}

        {onOpenLedger !== undefined || onAddTrip !== undefined ? (
          <div className="review-done__actions">
            {onOpenLedger !== undefined ? (
              <button type="button" className="btn btn--primary" onClick={onOpenLedger}>
                Open ledger
              </button>
            ) : null}
            {onAddTrip !== undefined ? (
              <button type="button" className="btn btn--quiet" onClick={onAddTrip}>
                Add missed drive
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  /** Desktop rail: the current drive and the ones waiting behind it. */
  function renderUpNext(currentTrip: Trip) {
    const rows = railRows(pending, outings);
    const start = Math.max(
      0,
      rows.findIndex((row) => row.trips.some((trip) => trip.id === currentTrip.id)),
    );
    const upcoming = rows.slice(start, start + UP_NEXT_COUNT);
    if (upcoming.length === 0) {
      return null;
    }
    return (
      <aside className="review-rail card" aria-labelledby="review-rail-heading">
        <div className="review-rail__head">
          <h2 className="review-rail__title" id="review-rail-heading">
            Up next
          </h2>
          <span className="review-rail__count">
            {`${countLabel} ${pending.length === 1 && !more ? 'drive' : 'drives'}`}
          </span>
        </div>
        <ol className="review-rail__list">
          {upcoming.map((row) => {
            const { outing } = row;
            const trip = outing !== null ? outing.trips[0] : row.trips[0];
            const isCurrent = row.trips.some((item) => item.id === currentTrip.id);
            const draft = drafts[trip.id] ?? draftFromTrip(trip);
            if (outing !== null) {
              // Short stop names (place, else street line); a GPS blip adds no stop.
              const names = [stopName(outing.trips[0], 'start')];
              for (const item of outing.trips) {
                const name = isGpsBlip(item) ? null : stopName(item, 'end');
                if (name !== null && name !== names[names.length - 1]) {
                  names.push(name);
                }
              }
              const chain = names.join(' → ');
              const title = `${formatDay(trip.started_at, undefined, { year: false })} · outing of ${outing.ids.length}`;
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    className={`review-rail__item review-rail__item--outing${isCurrent ? ' review-rail__item--current' : ''}`}
                    aria-current={isCurrent ? 'true' : undefined}
                    aria-label={`${title}, ${chain}, ${formatMiles(outing.totalMiles)} miles`}
                    disabled={saving !== null}
                    onClick={() => {
                      if (!isCurrent) {
                        moveTo(trip);
                      }
                    }}
                  >
                    <span className="review-rail__dot" aria-hidden="true" />
                    <span className="review-rail__text">
                      <span className="review-rail__when">{title}</span>
                      <span className="review-rail__route review-rail__route--chain" title={chain}>
                        {chain}
                      </span>
                    </span>
                    <span className="figure review-rail__miles">{formatMiles(outing.totalMiles)}</span>
                  </button>
                </li>
              );
            }
            const route = routeText(trip);
            const streetRoute = `${draft.start_address.trim() || 'No start'} → ${draft.end_address.trim() || 'No destination'}`;
            const tempoComment =
              tempoDismissed[trip.id] === undefined
                ? (tempoMatches[trip.id]?.record.comment?.trim() ?? '')
                : '';
            return (
              <li key={row.key}>
                <button
                  type="button"
                  aria-label={
                    tempoComment !== ''
                      ? `${formatDay(trip.started_at)} · ${formatTime(trip.started_at)}, ${route}, ${formatMiles(changedMiles(trip, draft) ?? trip.distance_miles)} miles`
                      : undefined
                  }
                  className={`review-rail__item${isCurrent ? ' review-rail__item--current' : ''}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  disabled={saving !== null}
                  onClick={() => {
                    if (!isCurrent) {
                      moveTo(trip);
                    }
                  }}
                >
                  <span className="review-rail__dot" aria-hidden="true" />
                  <span className="review-rail__text">
                    <span className="review-rail__when">
                      {`${formatDay(trip.started_at, undefined, { year: false })} · ${formatTime(trip.started_at)}`}
                    </span>
                    <span
                      className="review-rail__route"
                      title={tempoComment === '' && streetRoute !== route ? streetRoute : undefined}
                    >
                      {tempoComment !== '' ? tempoComment : route}
                    </span>
                  </span>
                  <span className="figure review-rail__miles">
                    {formatMiles(changedMiles(trip, draft) ?? trip.distance_miles)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {tempo.status !== null ? (
          <TempoStatusCard
            status={tempo.status}
            syncing={tempo.syncing}
            removing={tempo.removing}
            error={tempo.syncError ?? tempo.removeError}
            onSync={() => void tempo.sync()}
            onRemove={() => void tempo.remove()}
          />
        ) : null}
      </aside>
    );
  }

  function renderQueue() {
    if (current !== null) {
      const rail = renderUpNext(current);
      return (
        <div className={`review-stage${rail !== null ? ' review-stage--rail' : ''}`}>
          {renderFocus(current)}
          {rail}
        </div>
      );
    }
    if (queueClear) {
      return renderDone();
    }
    // Every loaded drive is settled but older ones remain on the server.
    return loadMoreError !== null ? (
      <div className="state state--error" role="alert">
        <p>{loadMoreError}</p>
        <button type="button" className="btn btn--primary" onClick={() => setLoadMoreError(null)}>
          Try again
        </button>
      </div>
    ) : (
      <p className="state" role="status">
        Loading more drives…
      </p>
    );
  }

  function renderList() {
    return (
      <>
        {trips.length > 0 ? (
          <div className="review-list">
            {groupByDay(trips).map((group) => (
              <section className="review-day" key={group.key} aria-label={group.label}>
                <h2 className="review-day__head">
                  <span>{group.label}</span>
                  <span className="review-day__miles">{formatMiles(group.miles)} mi</span>
                </h2>
                <div className="review-day__list">{group.trips.map(renderListCard)}</div>
              </section>
            ))}
          </div>
        ) : null}

        {queueClear ? (
          <p className="state state--empty">
            No trips have been captured yet. Drives appear here once your phone syncs them.
          </p>
        ) : null}

        {loadMoreError !== null ? (
          <p className="card-alert" role="alert">
            {loadMoreError}
          </p>
        ) : null}

        {more ? (
          <button
            type="button"
            className="btn btn--quiet btn--block"
            disabled={loadingMore}
            onClick={() => void handleLoadOlder()}
          >
            {loadingMore ? 'Loading older drives…' : 'Load older drives'}
          </button>
        ) : null}
      </>
    );
  }

  const showStrip = ready && isQueue && !selectMode && (current !== null || (queueClear && settledTrips.length > 0));

  // A mouse/touch click leaves focus on the button. Then the next Enter
  // activates that button again (for example a category tile or hint) instead
  // of confirming the open drive. Pointer clicks don't need to keep focus;
  // keyboard activations (detail === 0) still do.
  function releasePointerFocus(event: ReactMouseEvent<HTMLElement>) {
    if (event.detail === 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const control = target?.closest('button, a, summary, [role="button"]');
    if (control instanceof HTMLElement) control.blur();
  }

  return (
    <section
      className={`review${isQueue && !selectMode ? ' review--queue' : ' review--list'}`}
      aria-labelledby={HEADING_ID}
      onClickCapture={releasePointerFocus}
    >
      <header className="review-head">
        <div className="review-head__title">
          <h1 id={HEADING_ID} tabIndex={-1}>
            Review
          </h1>
          {renderSummary()}
        </div>
        {showStrip ? (
          <ProgressStrip
            trips={trips}
            settled={settled}
            currentId={current?.id ?? null}
            more={more}
          />
        ) : null}
        <div className="review-head__tools">
          <div className="segmented review-head__filter" role="group" aria-label="Trip filter">
            <button
              type="button"
              aria-pressed={filter === 'unreviewed'}
              onClick={() => selectFilter('unreviewed')}
            >
              Unreviewed
            </button>
            <button
              type="button"
              aria-pressed={filter === 'all'}
              onClick={() => selectFilter('all')}
            >
              All
            </button>
          </div>
          {ready && trips.length > 0 && !selectMode ? (
            <button
              type="button"
              className="btn btn--quiet review-head__select"
              onClick={() => setSelectMode(true)}
            >
              Select
            </button>
          ) : null}
          {!isQueue && !selectMode && ready && pending.length > 0 ? renderGlossary() : null}
        </div>
      </header>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {sessionExpired ? (
        <div className="state state--session" role="alert">
          <h2>Session expired</h2>
          <p>Your Cloudflare Access session has ended. Reload the page to sign in again.</p>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      ) : loading ? (
        <p className="state" role="status">
          Loading trips…
        </p>
      ) : error !== null && trips.length === 0 ? (
        <div className="state state--error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={triggerReload}>
            Try again
          </button>
        </div>
      ) : selectMode ? (
        <BulkReview
          trips={trips}
          resetKey={`${filter}:${reloadKey}`}
          more={more}
          loadingMore={loadingMore}
          loadMoreError={loadMoreError}
          onLoadMore={() => void handleLoadOlder()}
          onTripsChanged={handleBulkChanged}
          onSessionExpired={() => setSessionExpired(true)}
          onAnnounce={setAnnouncement}
          onExit={() => {
            setSelectMode(false);
            setFocusTarget({ kind: 'heading' });
          }}
        />
      ) : isQueue ? (
        renderQueue()
      ) : (
        renderList()
      )}
    </section>
  );
}
