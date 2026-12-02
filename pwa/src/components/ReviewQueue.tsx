import { useEffect, useRef, useState } from 'react';
import {
  SessionExpiredError,
  describeFailure,
  listTrips,
  updateTrip,
  type ListTripsParams,
  type Trip,
  type TripCategory,
  type UpdateTripPayload,
} from '../api';

type Filter = 'unreviewed' | 'all';

type SavingAction = 'confirm' | 'unreview';

type FocusTarget = { id: string } | 'heading';

interface TripDraft {
  category: TripCategory;
  start_address: string;
  end_address: string;
  purpose_note: string;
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

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeFormatter.format(date);
}

function formatMiles(value: number): string {
  return value.toFixed(1);
}

function draftFromTrip(trip: Trip): TripDraft {
  return {
    category: trip.category,
    start_address: trip.start_address ?? '',
    end_address: trip.end_address ?? '',
    purpose_note: trip.purpose_note ?? '',
  };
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
    draft.purpose_note.trim() !== (trip.purpose_note ?? '').trim()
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

export default function ReviewQueue() {
  const [filter, setFilter] = useState<Filter>('unreviewed');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TripDraft>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState<{ id: string; action: SavingAction } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusTargetRef = useRef<FocusTarget | null>(null);
  /** Explicit address disclosure choices; unset falls back to the draft. */
  const [addressOpen, setAddressOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;

    listTrips({ ...paramsForFilter(filter), limit: PAGE_LIMIT })
      .then((response) => {
        if (cancelled) {
          return;
        }
        setTrips(response.trips);
        setNextCursor(response.next_cursor);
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
      const group = document.getElementById(`${domId(target.id)}-category`);
      const firstChip = group?.querySelector('button');
      if (firstChip instanceof HTMLElement) {
        firstChip.focus();
        return;
      }
    }

    document.getElementById(HEADING_ID)?.focus();
  });

  function selectFilter(nextFilter: Filter) {
    if (nextFilter === filter) {
      return;
    }
    setLoading(true);
    setError(null);
    setSessionExpired(false);
    setFilter(nextFilter);
  }

  function triggerReload() {
    setLoading(true);
    setError(null);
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
    setError(null);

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
        setError(describeFailure('loadMore'));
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

    const index = trips.findIndex((item) => item.id === trip.id);
    const nextTrip = index >= 0 ? (trips[index + 1] ?? null) : null;

    setSaving({ id: trip.id, action: 'confirm' });
    setError(null);

    try {
      const updated = await updateTrip(trip.id, payload);
      const reviewed: Trip = { ...trip, ...payload, ...updated };

      if (filter === 'unreviewed') {
        setTrips((current) => current.filter((item) => item.id !== trip.id));
        setDrafts((current) => {
          const next = { ...current };
          delete next[trip.id];
          return next;
        });
      } else {
        setTrips((current) =>
          current.map((item) => (item.id === trip.id ? reviewed : item)),
        );
        setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(reviewed) }));
      }

      const label = formatDateTime(trip.started_at);
      if (isCorrection) {
        setAnnouncement(`Drive updated: ${label}.`);
        // The save control disappears once the draft is clean again, so focus
        // stays in the card rather than falling back to the document.
        focusTargetRef.current = { id: trip.id };
      } else {
        setAnnouncement(
          filter === 'unreviewed' && nextCursor === null
            ? `Drive reviewed: ${label}. ${describeDrives(trips.length - 1)} left.`
            : `Drive reviewed: ${label}.`,
        );
        focusTargetRef.current = nextTrip === null ? 'heading' : { id: nextTrip.id };
      }
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setError(describeFailure('save'));
      }
    } finally {
      setSaving(null);
    }
  }

  async function handleMarkUnreviewed(trip: Trip) {
    setSaving({ id: trip.id, action: 'unreview' });
    setError(null);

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
      setDrafts((current) => ({ ...current, [trip.id]: draftFromTrip(unreviewed) }));
      setAnnouncement(`Drive marked unreviewed: ${formatDateTime(trip.started_at)}.`);
      focusTargetRef.current = { id: trip.id };
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setError(describeFailure('save'));
      }
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="review" aria-labelledby={HEADING_ID}>
      <div className="review__head">
        <h2 id={HEADING_ID} tabIndex={-1}>
          Trips
        </h2>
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
        {trips.length > 0 ? (
          <p className="chip-hint" id={CATEGORY_DEFS_ID}>
            Business — a drive for a client, job site, or work errand. Commuting — your regular
            trip to your usual workplace. Personal — any other drive.
          </p>
        ) : null}
      </div>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {sessionExpired ? (
        <div className="state state--session" role="alert">
          <h3>Session expired</h3>
          <p>Your Cloudflare Access session has ended. Reload the page to sign in again.</p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => window.location.reload()}
          >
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
          <button
            type="button"
            className="btn btn--primary"
            onClick={triggerReload}
          >
            Try again
          </button>
        </div>
      ) : trips.length === 0 && nextCursor === null ? (
        <p className="state state--empty">
          {filter === 'unreviewed'
            ? "You're all caught up. No unreviewed trips. Reviewed drives stay under All if you need to change one."
            : 'No trips have been captured yet. Drives appear here once your phone syncs them.'}
        </p>
      ) : (
        <>
          {error ? (
            <div className="state state--error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={triggerReload}
              >
                Reload trips
              </button>
            </div>
          ) : null}

          <div className="trip-list">
            {trips.map((trip) => {
              const draft = drafts[trip.id] ?? draftFromTrip(trip);
              const isSaving = saving?.id === trip.id;
              const isConfirming = isSaving && saving?.action === 'confirm';
              const isUnreviewing = isSaving && saving?.action === 'unreview';
              const needsCategory = draft.category === 'unassigned';
              const tripDomId = domId(trip.id);
              const timeId = `${tripDomId}-time`;
              const metaId = `${tripDomId}-meta`;
              const hintId = `${tripDomId}-category-hint`;
              const addressesId = `${tripDomId}-addresses`;
              const label = formatDateTime(trip.started_at);
              const isReviewed = trip.review_status === 'reviewed';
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

              return (
                <article
                  className="trip-card"
                  key={trip.id}
                  aria-labelledby={`${timeId} ${metaId}`}
                >
                  <header className="trip-card__head">
                    <div>
                      <time className="trip-card__time" id={timeId} dateTime={trip.started_at}>
                        {label}
                      </time>
                      <p className="trip-card__meta" id={metaId}>
                        <span className="trip-card__miles">
                          {formatMiles(trip.distance_miles)}
                        </span>
                        {` mi · ${trip.vehicle_name}`}
                      </p>
                    </div>
                    <span className={`badge badge--${trip.review_status}`}>
                      {trip.review_status === 'reviewed' ? 'Reviewed' : 'Unreviewed'}
                    </span>
                  </header>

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
                              className={`addr__place addr__place--start${
                                hasStart ? '' : ' addr__place--missing'
                              }`}
                            >
                              {hasStart ? startAddress : 'Add start'}
                            </span>
                            <span className="addr__arrow" aria-hidden="true">
                              →
                            </span>
                            <span
                              className={`addr__place addr__place--end${
                                hasEnd ? '' : ' addr__place--missing'
                              }${hasStart && hasEnd ? ' addr__place--wins' : ''}`}
                            >
                              {hasEnd ? endAddress : 'Add destination'}
                            </span>
                          </>
                        ) : (
                          <span className="addr__place">Add addresses</span>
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
                          onChange={(event) =>
                            updateDraft(trip, { start_address: event.target.value })
                          }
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
                          onChange={(event) =>
                            updateDraft(trip, { end_address: event.target.value })
                          }
                          placeholder="Add destination"
                        />
                      </label>
                    </div>
                  </div>

                  <label className="field">
                    <span className="field__label">Purpose note</span>
                    <input
                      type="text"
                      enterKeyHint="done"
                      value={draft.purpose_note}
                      onChange={(event) =>
                        updateDraft(trip, { purpose_note: event.target.value })
                      }
                      placeholder="e.g. Client site visit"
                    />
                  </label>

                  {isReviewed ? (
                    <>
                      {/* A reviewed record has nothing left to confirm. Only a
                          real edit earns a commit, so the reversible action is
                          the action at rest. */}
                      {canSaveChanges ? (
                        <button
                          type="button"
                          className="btn btn--primary btn--block"
                          disabled={isSaving}
                          aria-label={`Save changes, ${label}`}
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
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--primary btn--block"
                      disabled={isSaving}
                      aria-disabled={needsCategory ? 'true' : undefined}
                      aria-describedby={needsCategory ? hintId : undefined}
                      aria-label={`Confirm this drive, ${label}`}
                      onClick={() => {
                        if (!needsCategory) {
                          void handleConfirm(trip);
                        }
                      }}
                    >
                      {isConfirming ? 'Saving…' : 'Confirm this drive'}
                    </button>
                  )}
                </article>
              );
            })}
          </div>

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
