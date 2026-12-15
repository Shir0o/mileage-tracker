import { useEffect, useRef, useState } from 'react';
import AddTripForm from './AddTripForm';
import {
  SessionExpiredError,
  deleteTrip,
  describeFailure,
  listTrips,
  updateTrip,
  type ListTripsParams,
  type Trip,
  type TripCategory,
  type UpdateTripPayload,
} from '../api';

type Filter = 'unreviewed' | 'all';

type SavingAction = 'confirm' | 'unreview' | 'delete';

type FocusTarget = { id: string } | { undo: string } | 'heading';

interface TripDraft {
  category: TripCategory;
  start_address: string;
  end_address: string;
  purpose_note: string;
  /** Miles as typed; a change corrects the recorded distance. */
  miles: string;
}

/** Backend `MAX_LIMIT`; the queue asks for a full page instead of the default 50. */
const PAGE_LIMIT = 200;

const HEADING_ID = 'review-heading';

/** The category glossary is defined once for the whole queue, not per card. */
const CATEGORY_DEFS_ID = 'category-defs';

const CATEGORY_OPTIONS = [
  { value: 'business', label: 'Business' },
  { value: 'commuting', label: 'Commuting' },
  { value: 'personal', label: 'Personal' },
] as const satisfies ReadonlyArray<{ value: TripCategory; label: string }>;

const CATEGORY_LABELS: Record<TripCategory, string> = {
  business: 'Business',
  commuting: 'Commuting',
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

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeFormatter.format(date);
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : timeFormatter.format(date);
}

function formatMiles(value: number): string {
  return value.toFixed(1);
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Today", "Yesterday", or a short weekday date; the year appears only when it differs. */
function formatDay(value: string, now: Date = new Date()): string {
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
  return date.getFullYear() === now.getFullYear()
    ? dayFormatter.format(date)
    : dayWithYearFormatter.format(date);
}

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

interface ReviewQueueProps {
  /** Reports the Unreviewed queue's size so the shell can carry it on the Trips tab. */
  onToReviewChange?: (count: string | null) => void;
}

export default function ReviewQueue({ onToReviewChange }: ReviewQueueProps = {}) {
  const [filter, setFilter] = useState<Filter>('unreviewed');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TripDraft>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  /** Failures are shown in the card that failed, never above the list. */
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [sessionExpired, setSessionExpired] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState<{ id: string; action: SavingAction } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusTargetRef = useRef<FocusTarget | null>(null);
  /** Explicit address disclosure choices; unset falls back to the draft. */
  const [addressOpen, setAddressOpen] = useState<Record<string, boolean>>({});
  /**
   * Drives confirmed in this visit to the Unreviewed queue. They leave the
   * queue but rest in place as a one-line receipt with Undo, so a mis-tap is
   * one tap to reverse and the list never jumps under the thumb.
   */
  const [settled, setSettled] = useState<Record<string, Trip>>({});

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
    const target = focusTargetRef.current;
    if (target === null) {
      return;
    }
    focusTargetRef.current = null;

    if (target !== 'heading') {
      const element =
        'undo' in target
          ? document.getElementById(`${domId(target.undo)}-undo`)
          : document.getElementById(`${domId(target.id)}-category`)?.querySelector('button');
      if (element instanceof HTMLElement) {
        element.focus();
        return;
      }
    }

    document.getElementById(HEADING_ID)?.focus();
  });

  const pending = trips.filter((trip) => settled[trip.id] === undefined);

  function selectFilter(nextFilter: Filter) {
    if (nextFilter === filter) {
      return;
    }
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    setSessionExpired(false);
    setFilter(nextFilter);
  }

  function triggerReload() {
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    setSessionExpired(false);
    setReloadKey((key) => key + 1);
  }

  function updateDraft(trip: Trip, patch: Partial<TripDraft>) {
    setDrafts((current) => ({
      ...current,
      [trip.id]: { ...(current[trip.id] ?? draftFromTrip(trip)), ...patch },
    }));
  }

  async function handleLoadOlder() {
    if (nextCursor === null) {
      return;
    }

    setLoadingMore(true);
    setLoadMoreError(null);

    try {
      const response = await listTrips({
        ...paramsForFilter(filter),
        limit: PAGE_LIMIT,
        cursor: nextCursor,
      });
      setTrips((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...response.trips.filter((item) => !known.has(item.id))];
      });
      setNextCursor(response.next_cursor);
      setDrafts((current) => seedDrafts(current, response.trips));
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setLoadMoreError(describeFailure('loadMore'));
      }
    } finally {
      setLoadingMore(false);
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

    const index = pending.findIndex((item) => item.id === trip.id);
    const nextTrip = index >= 0 ? (pending[index + 1] ?? null) : null;

    setSaving({ id: trip.id, action: 'confirm' });
    setCardErrors((current) => withoutKey(current, trip.id));

    try {
      const updated = await updateTrip(trip.id, payload);
      const reviewed: Trip = { ...trip, ...payload, ...updated };

      setTrips((current) => current.map((item) => (item.id === trip.id ? reviewed : item)));
      setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(reviewed) }));

      const label = formatDateTime(trip.started_at);
      if (isCorrection) {
        setAnnouncement(`Drive updated: ${label}.`);
        // The save control disappears once the draft is clean again, so focus
        // stays in the card rather than falling back to the document.
        focusTargetRef.current = { id: trip.id };
      } else {
        if (filter === 'unreviewed') {
          setSettled((current) => ({ ...current, [trip.id]: reviewed }));
        }
        setAnnouncement(
          filter === 'unreviewed' && nextCursor === null
            ? `Drive reviewed: ${label}. ${describeDrives(pending.length - 1)} left.`
            : `Drive reviewed: ${label}.`,
        );
        if (filter === 'unreviewed') {
          focusTargetRef.current = nextTrip === null ? 'heading' : { id: nextTrip.id };
        } else {
          focusTargetRef.current = { id: trip.id };
        }
      }
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((current) => ({ ...current, [trip.id]: describeFailure('save') }));
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleMarkUnreviewed(trip: Trip) {
    const fromReceipt = settled[trip.id] !== undefined;
    setSaving({ id: trip.id, action: 'unreview' });
    setCardErrors((current) => withoutKey(current, trip.id));

    try {
      const updated = await updateTrip(trip.id, { review_status: 'unreviewed' });
      const unreviewed: Trip = {
        ...trip,
        ...updated,
        review_status: 'unreviewed',
        reviewed_at: null,
      };

      setTrips((current) =>
        current.map((item) => (item.id === trip.id ? unreviewed : item)),
      );
      setSettled((current) => withoutKey(current, trip.id));
      setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(unreviewed) }));
      setAnnouncement(
        fromReceipt
          ? `Undone. Drive back in the queue: ${formatDateTime(trip.started_at)}.`
          : `Drive marked unreviewed: ${formatDateTime(trip.started_at)}.`,
      );
      focusTargetRef.current = { id: trip.id };
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((current) => ({ ...current, [trip.id]: describeFailure('unreview') }));
        if (fromReceipt) {
          focusTargetRef.current = { undo: trip.id };
        }
      }
    } finally {
      setSaving(null);
    }
  }

  function handleCreated(trip: Trip) {
    // Slot the new drive into the newest-first list where it belongs.
    setTrips((current) => {
      const next = [...current, trip];
      next.sort((a, b) =>
        a.started_at === b.started_at ? b.id.localeCompare(a.id) : b.started_at.localeCompare(a.started_at),
      );
      return next;
    });
    setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(trip) }));
    setAnnouncement(`Drive added to the review queue: ${formatDateTime(trip.started_at)}.`);
    focusTargetRef.current = { id: trip.id };
  }

  async function handleDelete(trip: Trip) {
    const label = formatDateTime(trip.started_at);
    if (!window.confirm(`Delete the ${formatMiles(trip.distance_miles)} mi drive on ${label}? This can't be undone.`)) {
      return;
    }
    setSaving({ id: trip.id, action: 'delete' });
    setCardErrors((current) => withoutKey(current, trip.id));
    try {
      await deleteTrip(trip.id);
      setTrips((current) => current.filter((item) => item.id !== trip.id));
      setDrafts((current) => withoutKey(current, trip.id));
      setAnnouncement(`Drive deleted: ${label}.`);
      focusTargetRef.current = 'heading';
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setCardErrors((current) => ({ ...current, [trip.id]: describeFailure('delete') }));
      }
    } finally {
      setSaving(null);
    }
  }

  const pendingMiles = pending.reduce((sum, trip) => sum + trip.distance_miles, 0);
  const countLabel = `${pending.length}${nextCursor !== null ? '+' : ''}`;
  const summary =
    pending.length === 0
      ? null
      : filter === 'unreviewed'
        ? `${countLabel} to review · ${formatMiles(pendingMiles)} mi`
        : `${countLabel} ${pending.length === 1 && nextCursor === null ? 'drive' : 'drives'} · ${formatMiles(pendingMiles)} mi`;
  const queueClear = pending.length === 0 && nextCursor === null;
  // Only the Unreviewed filter knows how many drives are left; under All the
  // tab keeps the last count it was given.
  const toReview = !loading && filter === 'unreviewed' && error === null ? countLabel : null;

  useEffect(() => {
    if (toReview !== null) {
      onToReviewChange?.(toReview);
    }
  }, [toReview, onToReviewChange]);

  function renderCard(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const isSaving = saving?.id === trip.id;
    const isConfirming = isSaving && saving?.action === 'confirm';
    const isUnreviewing = isSaving && saving?.action === 'unreview';
    const isDeleting = isSaving && saving?.action === 'delete';
    const needsCategory = draft.category === 'unassigned';
    const tripDomId = domId(trip.id);
    const timeId = `${tripDomId}-time`;
    const metaId = `${tripDomId}-meta`;
    const hintId = `${tripDomId}-category-hint`;
    const errorId = `${tripDomId}-error`;
    const addressesId = `${tripDomId}-addresses`;
    const label = formatDateTime(trip.started_at);
    const isReviewed = trip.review_status === 'reviewed';
    const cardError = cardErrors[trip.id];
    // Addresses are summarised per field, so a half-known route never
    // claims to have none.
    const startAddress = draft.start_address.trim();
    const endAddress = draft.end_address.trim();
    const hasStart = startAddress !== '';
    const hasEnd = endAddress !== '';
    const hasBothAddresses = hasStart && hasEnd;
    const addressSummary = hasStart
      ? `${startAddress} to ${hasEnd ? endAddress : 'Add destination'}`
      : hasEnd
        ? `Add start to ${endAddress}`
        : 'Add addresses';
    // Captures that already know the route rest collapsed; a drive with
    // a missing address opens straight into the fields it needs.
    const addressOpenNow = addressOpen[trip.id] ?? !hasBothAddresses;
    const canSaveChanges = isReviewed && draftDiffersFromTrip(trip, draft);
    const describedBy =
      [needsCategory ? hintId : null, cardError !== undefined ? errorId : null]
        .filter(Boolean)
        .join(' ') || undefined;

    return (
      <article className="trip-card" key={trip.id} aria-labelledby={`${timeId} ${metaId}`}>
        <header className="trip-card__head">
          <p className="trip-card__meta" id={metaId}>
            <span className="trip-card__miles">{formatMiles(trip.distance_miles)}</span>
            <span className="trip-card__unit"> mi</span>
            <span className="trip-card__vehicle">{` · ${trip.vehicle_name}`}</span>
          </p>
          <time className="trip-card__time" id={timeId} dateTime={trip.started_at}>
            <span className="visually-hidden">{label}</span>
            <span aria-hidden="true">{formatTime(trip.started_at)}</span>
          </time>
          {/* In the Unreviewed queue every card is unreviewed, so the stamp
              only earns its place where the two states mix. */}
          {filter === 'all' ? (
            <span className={`badge badge--${trip.review_status}`}>
              {isReviewed ? 'Reviewed' : 'Unreviewed'}
            </span>
          ) : null}
        </header>

        <div className="addr">
          <button
            type="button"
            className="addr__toggle"
            aria-expanded={addressOpenNow}
            aria-controls={addressesId}
            aria-label={`${addressSummary}, ${addressOpenNow ? 'hide' : 'edit'} addresses`}
            onClick={() =>
              setAddressOpen((current) => ({
                ...current,
                [trip.id]: !addressOpenNow,
              }))
            }
          >
            <span className="addr__summary" aria-hidden="true">
              {hasStart || hasEnd ? (
                <>
                  <span
                    className={`addr__place addr__place--start${hasStart ? '' : ' addr__place--missing'}`}
                  >
                    {hasStart ? startAddress : 'Add start'}
                  </span>
                  <span className="addr__arrow" aria-hidden="true">
                    →
                  </span>
                  <span
                    className={`addr__place addr__place--end${hasEnd ? '' : ' addr__place--missing'}`}
                  >
                    {hasEnd ? endAddress : 'Add destination'}
                  </span>
                </>
              ) : (
                <span className="addr__place addr__place--missing">Add addresses</span>
              )}
            </span>
            <span className="addr__action" aria-hidden="true">
              {addressOpenNow ? 'Hide' : 'Edit'}
            </span>
          </button>

          <div className="addr__panel" id={addressesId} hidden={!addressOpenNow}>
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

        <div
          className="chips"
          role="group"
          aria-label="Category"
          aria-describedby={CATEGORY_DEFS_ID}
          id={`${tripDomId}-category`}
        >
          {CATEGORY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="chip"
              aria-pressed={draft.category === option.value}
              onClick={() => updateDraft(trip, { category: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>

        {needsCategory ? (
          <p className="chip-hint" id={hintId}>
            {isReviewed
              ? 'No category yet. Choose one, then save changes.'
              : 'No category yet. Choose one to confirm this drive.'}
          </p>
        ) : null}

        <label className="field">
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

        {cardError !== undefined ? (
          <p className="card-alert" id={errorId} role="alert">
            {cardError}
          </p>
        ) : null}

        {isReviewed ? (
          <div className="trip-card__actions">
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
          <div className="trip-card__actions">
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

        <button
          type="button"
          className="trip-card__danger"
          disabled={isSaving}
          aria-label={`Delete drive, ${label}`}
          onClick={() => void handleDelete(trip)}
        >
          {isDeleting ? 'Deleting…' : 'Delete drive'}
        </button>
      </article>
    );
  }

  function renderReceipt(trip: Trip) {
    const tripDomId = domId(trip.id);
    const isUndoing = saving?.id === trip.id;
    const cardError = cardErrors[trip.id];
    const label = formatDateTime(trip.started_at);

    return (
      <div className="receipt" key={trip.id}>
        <p className="receipt__text">
          <span className="receipt__stamp">Reviewed</span>
          <span>
            <span className="visually-hidden">{label}, </span>
            <strong>{CATEGORY_LABELS[trip.category]}</strong>
            {` · ${formatMiles(trip.distance_miles)} mi · ${formatTime(trip.started_at)}`}
          </span>
        </p>
        <button
          type="button"
          className="receipt__undo"
          id={`${tripDomId}-undo`}
          disabled={isUndoing}
          aria-label={`Undo review, ${label}`}
          onClick={() => void handleMarkUnreviewed(trip)}
        >
          {isUndoing ? 'Undoing…' : 'Undo'}
        </button>
        {cardError !== undefined ? (
          <p className="card-alert receipt__alert" role="alert">
            {cardError}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <section className="review" aria-labelledby={HEADING_ID}>
      <div className="review__head">
        <div className="review__title">
          <h2 id={HEADING_ID} tabIndex={-1}>
            Trips
          </h2>
          {!loading && summary !== null ? (
            <p className="review__summary">{summary}</p>
          ) : null}
        </div>
        <div className="segmented" role="group" aria-label="Trip filter">
          <button
            type="button"
            aria-pressed={filter === 'unreviewed'}
            onClick={() => selectFilter('unreviewed')}
          >
            Unreviewed
          </button>
          <button type="button" aria-pressed={filter === 'all'} onClick={() => selectFilter('all')}>
            All
          </button>
        </div>
        {pending.length > 0 ? (
          <details className="glossary">
            <summary>What counts as business?</summary>
            <p className="chip-hint" id={CATEGORY_DEFS_ID}>
              Business — a drive for a client, job site, or work errand. Commuting — your regular
              trip to your usual workplace. Personal — any other drive.
            </p>
          </details>
        ) : null}
      </div>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {!sessionExpired && !loading ? (
        <AddTripForm
          defaultVehicle={trips[0]?.vehicle_name ?? ''}
          onCreated={handleCreated}
          onSessionExpired={() => setSessionExpired(true)}
        />
      ) : null}

      {sessionExpired ? (
        <div className="state state--session" role="alert">
          <h3>Session expired</h3>
          <p>Your Cloudflare Access session has ended. Reload the page to sign in again.</p>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      ) : loading ? (
        <p className="state" role="status">
          Loading trips…
        </p>
      ) : error && trips.length === 0 ? (
        <div className="state state--error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={triggerReload}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {trips.length > 0 ? (
            <div className="trip-list">
              {groupByDay(trips).map((group) => (
                <section className="day" key={group.key} aria-label={group.label}>
                  <h3 className="day__head">
                    <span>{group.label}</span>
                    <span className="day__miles">{formatMiles(group.miles)} mi</span>
                  </h3>
                  <div className="day__list">
                    {group.trips.map((trip) =>
                      settled[trip.id] !== undefined ? renderReceipt(trip) : renderCard(trip),
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : null}

          {queueClear ? (
            <p className="state state--empty">
              {filter === 'unreviewed'
                ? "You're all caught up. No unreviewed trips. Reviewed drives stay under All if you need to change one."
                : 'No trips have been captured yet. Drives appear here once your phone syncs them.'}
            </p>
          ) : null}

          {loadMoreError !== null ? (
            <p className="card-alert" role="alert">
              {loadMoreError}
            </p>
          ) : null}

          {nextCursor !== null ? (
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
      )}
    </section>
  );
}
