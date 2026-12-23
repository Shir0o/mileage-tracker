import { useEffect, useState } from 'react';
import {
  SessionExpiredError,
  describeFailure,
  listTrips,
  type Trip,
  type TripCategory,
} from '../api';
import { labelFor } from '../places';
import { usePlaces } from '../placesContext';
import { CATEGORY_LABELS, formatMiles } from './reviewFormat';

const PAGE_SIZE = 50;

const FILTERS: ReadonlyArray<{ id: TripCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'business', label: 'Business' },
  { id: 'commuting', label: 'Commute' },
  { id: 'personal', label: 'Personal' },
];

const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

/** The street-address route, kept as the cell's title when place names replace it. */
function streetRoute(trip: Trip): string {
  return `${trip.start_address || 'Unknown start'} → ${trip.end_address || 'Unknown end'}`;
}

/** Each result remembers the query it answers, so a new year or filter reads as loading. */
type DrivesState =
  | { status: 'loading' }
  | { status: 'ready'; key: string; trips: Trip[]; nextCursor: string | null; loadingMore: boolean }
  | { status: 'failed'; key: string };

interface ReviewedDrivesProps {
  /** The tax year the Ledger shows; the CSV uses the same UTC calendar year. */
  year: number;
  /** Re-read whenever the Ledger tab opens again. */
  active: boolean;
  onSessionExpired: () => void;
}

/** Desktop Ledger: the year's reviewed drives, newest first, as the CSV will hold them. */
export default function ReviewedDrives({ year, active, onSessionExpired }: ReviewedDrivesProps) {
  const { places } = usePlaces();
  const [filter, setFilter] = useState<TripCategory | 'all'>('all');
  const [result, setResult] = useState<DrivesState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  const [moreFailed, setMoreFailed] = useState<string | null>(null);
  const queryKey = `${year}:${filter}`;
  const requestKey = `${queryKey}:${reloadKey}`;
  const state: DrivesState =
    result.status !== 'loading' && result.key === requestKey ? result : { status: 'loading' };

  const params = {
    review_status: 'reviewed' as const,
    from: `${year}-01-01`,
    to: `${year}-12-31`,
    category: filter === 'all' ? undefined : filter,
    limit: PAGE_SIZE,
  };

  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;
    const requested = `${year}:${filter}:${reloadKey}`;
    listTrips({
      review_status: 'reviewed',
      from: `${year}-01-01`,
      to: `${year}-12-31`,
      category: filter === 'all' ? undefined : filter,
      limit: PAGE_SIZE,
    })
      .then((response) => {
        if (!cancelled) {
          setResult({
            status: 'ready',
            key: requested,
            trips: response.trips,
            nextCursor: response.next_cursor,
            loadingMore: false,
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof SessionExpiredError) {
          onSessionExpired();
        } else {
          setResult({ status: 'failed', key: requested });
        }
      });
    return () => {
      cancelled = true;
    };
    // onSessionExpired is a fresh arrow each render; the fetch depends on the query only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, year, filter, reloadKey]);

  function retryLoad() {
    if (state.status !== 'failed') {
      return;
    }
    setMoreFailed(null);
    setReloadKey((value) => value + 1);
  }

  async function loadMore() {
    if (state.status !== 'ready' || state.nextCursor === null || state.loadingMore) {
      return;
    }
    setResult({ ...state, loadingMore: true });
    setMoreFailed(null);
    try {
      const response = await listTrips({ ...params, cursor: state.nextCursor });
      setResult({
        ...state,
        trips: [...state.trips, ...response.trips],
        nextCursor: response.next_cursor,
        loadingMore: false,
      });
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        onSessionExpired();
        return;
      }
      setResult({ ...state, loadingMore: false });
      setMoreFailed(queryKey);
    }
  }

  return (
    <section className="card drives" aria-labelledby="ledger-drives-heading">
      <div className="drives__head">
        <h2 id="ledger-drives-heading">Reviewed drives</h2>
        <div className="drives__filters" role="group" aria-label="Show">
          {FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              className="drives__filter"
              aria-pressed={filter === option.id}
              onClick={() => setFilter(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {state.status === 'loading' ? (
        <p className="drives__note" role="status">
          Loading {year} drives…
        </p>
      ) : null}

      {state.status === 'failed' ? (
        <div className="state state--error" role="alert">
          <p>{describeFailure('load')}</p>
          <button type="button" className="btn btn--primary" onClick={retryLoad}>
            Try again
          </button>
        </div>
      ) : null}

      {state.status === 'ready' && state.trips.length === 0 ? (
        <p className="drives__note">
          No reviewed {filter === 'all' ? '' : `${CATEGORY_LABELS[filter].toLowerCase()} `}
          drives in {year}.
        </p>
      ) : null}

      {state.status === 'ready' && state.trips.length > 0 ? (
        <>
          <div className="drives__scroll">
            <table className="drives__table">
              <caption className="visually-hidden">Reviewed drives in {year}</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Route</th>
                  <th scope="col">Purpose</th>
                  <th scope="col">Category</th>
                  <th scope="col" className="drives__miles">
                    Miles
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.trips.map((trip) => (
                  <tr key={trip.id}>
                    <td className="drives__date">{formatDate(trip.started_at)}</td>
                    <td title={streetRoute(trip)}>
                      {labelFor(trip, 'start', places).name ?? 'Unknown start'} →{' '}
                      {labelFor(trip, 'end', places).name ?? 'Unknown end'}
                    </td>
                    <td className="drives__purpose">{trip.purpose_note || '—'}</td>
                    <td>
                      <span className="drives__category">{CATEGORY_LABELS[trip.category]}</span>
                    </td>
                    <td className="drives__miles">{formatMiles(trip.distance_miles)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {moreFailed === queryKey ? (
            <p className="drives__note" role="alert">
              {describeFailure('loadMore')}
            </p>
          ) : null}
          {state.nextCursor !== null ? (
            <button
              type="button"
              className="btn btn--quiet drives__more"
              disabled={state.loadingMore}
              onClick={() => void loadMore()}
            >
              {state.loadingMore ? 'Loading…' : 'Load older drives'}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
