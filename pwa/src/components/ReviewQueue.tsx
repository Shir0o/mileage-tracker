import { useEffect, useState } from 'react';
import {
  SessionExpiredError,
  listTrips,
  updateTrip,
  type Trip,
  type TripCategory,
  type UpdateTripPayload,
} from '../api';

type Filter = 'unreviewed' | 'all';

interface TripDraft {
  category: TripCategory;
  start_address: string;
  end_address: string;
  purpose_note: string;
}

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

export default function ReviewQueue() {
  const [filter, setFilter] = useState<Filter>('unreviewed');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TripDraft>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSessionExpired(false);

    listTrips(filter === 'unreviewed' ? { review_status: 'unreviewed' } : {})
      .then((response) => {
        if (cancelled) {
          return;
        }
        setTrips(response.trips);
        setDrafts(
          Object.fromEntries(response.trips.map((trip) => [trip.id, draftFromTrip(trip)])),
        );
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof SessionExpiredError) {
          setSessionExpired(true);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load trips.');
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

  function updateDraft(trip: Trip, patch: Partial<TripDraft>) {
    setDrafts((current) => ({
      ...current,
      [trip.id]: { ...(current[trip.id] ?? draftFromTrip(trip)), ...patch },
    }));
  }

  async function handleConfirm(trip: Trip) {
    const draft = drafts[trip.id] ?? draftFromTrip(trip);
    const payload: UpdateTripPayload = {
      category: draft.category,
      start_address: emptyToNull(draft.start_address),
      end_address: emptyToNull(draft.end_address),
      purpose_note: emptyToNull(draft.purpose_note),
      review_status: 'reviewed',
    };

    setSavingId(trip.id);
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
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to update this trip.');
      }
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="review" aria-labelledby="review-heading">
      <div className="review__head">
        <h2 id="review-heading">Trips</h2>
        <div className="segmented" role="group" aria-label="Trip filter">
          <button
            type="button"
            aria-pressed={filter === 'unreviewed'}
            onClick={() => setFilter('unreviewed')}
          >
            Unreviewed
          </button>
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            All
          </button>
        </div>
      </div>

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
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Try again
          </button>
        </div>
      ) : trips.length === 0 ? (
        <p className="state state--empty">
          {filter === 'unreviewed'
            ? "You're all caught up. No unreviewed trips."
            : 'No trips have been captured yet.'}
        </p>
      ) : (
        <>
          {error ? (
            <div className="state state--error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                Reload trips
              </button>
            </div>
          ) : null}

          <div className="trip-list">
            {trips.map((trip) => {
              const draft = drafts[trip.id] ?? draftFromTrip(trip);
              const isSaving = savingId === trip.id;

              return (
                <article className="trip-card" key={trip.id}>
                  <header className="trip-card__head">
                    <div>
                      <time className="trip-card__time" dateTime={trip.started_at}>
                        {formatDateTime(trip.started_at)}
                      </time>
                      <p className="trip-card__meta">
                        {trip.vehicle_name} · {formatMiles(trip.distance_miles)} mi
                      </p>
                    </div>
                    <span className={`badge badge--${trip.review_status}`}>
                      {trip.review_status === 'reviewed' ? 'Reviewed' : 'Unreviewed'}
                    </span>
                  </header>

                  <div className="chips" role="group" aria-label="Category">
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

                  <label className="field">
                    <span className="field__label">Start address</span>
                    <input
                      type="text"
                      autoComplete="off"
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
                      autoComplete="off"
                      value={draft.end_address}
                      onChange={(event) =>
                        updateDraft(trip, { end_address: event.target.value })
                      }
                      placeholder="Add destination"
                    />
                  </label>

                  <label className="field">
                    <span className="field__label">Purpose note</span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={draft.purpose_note}
                      onChange={(event) =>
                        updateDraft(trip, { purpose_note: event.target.value })
                      }
                      placeholder="e.g. Client site visit"
                    />
                  </label>

                  <button
                    type="button"
                    className="btn btn--primary btn--block"
                    disabled={isSaving}
                    onClick={() => void handleConfirm(trip)}
                  >
                    {isSaving ? 'Saving…' : 'Confirm Reviewed'}
                  </button>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
