import { useEffect, useRef, useState } from 'react';
import {
  SessionExpiredError,
  batchUpdateTrips,
  describeFailure,
  restoreTrips,
  type BatchTripFields,
  type Trip,
  type TripCategory,
  type TripReviewState,
} from '../api';
import { MAX_SELECTION, isAllSelected, useBulkSelection } from '../bulkSelection';
import {
  CATEGORY_LABELS,
  formatDay,
  formatMiles,
  formatTime,
} from './reviewFormat';

const BULK_CATEGORIES: ReadonlyArray<{ value: TripCategory; label: string }> = [
  { value: 'business', label: CATEGORY_LABELS.business },
  { value: 'commuting', label: CATEGORY_LABELS.commuting },
  { value: 'personal', label: CATEGORY_LABELS.personal },
];

interface BulkReviewProps {
  /** Every loaded drive, newest first; this is the list the checkboxes cover. */
  trips: Trip[];
  /** A new key (filter or reload) starts with nothing selected. */
  resetKey: string;
  more: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  onLoadMore: () => void;
  /** Server copies of the drives a bulk action or Undo just changed. */
  onTripsChanged: (updated: Trip[]) => void;
  onSessionExpired: () => void;
  onAnnounce: (message: string) => void;
  onExit: () => void;
}

interface LastAction {
  label: string;
  previous: TripReviewState[];
}

function describeDrives(count: number): string {
  return count === 1 ? '1 drive' : `${count} drives`;
}

/**
 * Select mode for the Review screen: a checkbox list of the loaded drives with
 * actions that apply to every checked one in a single request, and one Undo
 * for the last action.
 */
export default function BulkReview({
  trips,
  resetKey,
  more,
  loadingMore,
  loadMoreError,
  onLoadMore,
  onTripsChanged,
  onSessionExpired,
  onAnnounce,
  onExit,
}: BulkReviewProps) {
  const orderedIds = trips.map((trip) => trip.id);
  const { selection, selectedIds, toggle, selectAll, clear } = useBulkSelection(
    orderedIds,
    resetKey,
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<LastAction | null>(null);
  const allBox = useRef<HTMLInputElement>(null);

  const count = selectedIds.length;
  const allSelected = isAllSelected(selection, orderedIds);
  const unassigned = trips.filter(
    (trip) => selection.ids.has(trip.id) && trip.category === 'unassigned',
  ).length;
  const noneSelected = count === 0;

  // A checkbox is indeterminate only through the DOM property.
  useEffect(() => {
    if (allBox.current !== null) {
      allBox.current.indeterminate = count > 0 && !allSelected;
    }
  }, [count, allSelected]);

  async function guard(failure: 'bulk' | 'bulkUndo', work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        onSessionExpired();
      } else {
        setError(describeFailure(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  function apply(label: string, fields: BatchTripFields) {
    if (noneSelected || busy) {
      return;
    }
    void guard('bulk', async () => {
      const response = await batchUpdateTrips(selectedIds, fields);
      onTripsChanged(response.updated);
      setLast({ label, previous: response.previous });
      onAnnounce(`${label}: ${describeDrives(response.updated.length)}.`);
    });
  }

  function undo() {
    if (last === null || busy) {
      return;
    }
    const { label, previous } = last;
    void guard('bulkUndo', async () => {
      const updated = await restoreTrips(previous);
      onTripsChanged(updated);
      setLast(null);
      onAnnounce(`Undid "${label}": ${describeDrives(updated.length)}.`);
    });
  }

  function applyNote() {
    const trimmed = note.trim();
    if (trimmed !== '') {
      apply('Purpose note applied', { purpose_note: trimmed });
    }
  }

  const reviewBlocked = unassigned > 0;

  return (
    <div className="bulk">
      <div className="card bulk-bar">
        <div className="bulk-bar__top">
          <label className="bulk-all">
            <input
              ref={allBox}
              type="checkbox"
              checked={allSelected}
              disabled={trips.length === 0 || busy}
              onChange={() => (allSelected ? clear() : selectAll())}
            />
            <span>{allSelected ? 'Clear all' : 'Select all loaded'}</span>
          </label>
          <p className="bulk-bar__count" role="status">
            {noneSelected ? 'None selected' : `${count} selected`}
            {count >= MAX_SELECTION ? ` (limit ${MAX_SELECTION})` : ''}
          </p>
          <button type="button" className="btn btn--ghost bulk-bar__done" onClick={onExit}>
            Done
          </button>
        </div>

        <div className="bulk-bar__group" role="group" aria-label="Set category for selected drives">
          <p className="label bulk-bar__label">Set category</p>
          <div className="category-tiles review-tiles review-tiles--compact">
            {BULK_CATEGORIES.map((option) => (
              <button
                key={option.value}
                type="button"
                className="category-tile"
                disabled={noneSelected || busy}
                onClick={() => apply(`Category set to ${option.label}`, { category: option.value })}
              >
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        </div>

        <form
          className="bulk-bar__note"
          onSubmit={(event) => {
            event.preventDefault();
            applyNote();
          }}
        >
          <label className="field">
            <span className="field__label">Purpose note for selected drives</span>
            <input
              type="text"
              enterKeyHint="done"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="e.g. Client site visit"
            />
          </label>
          <button
            type="submit"
            className="btn btn--quiet"
            disabled={noneSelected || busy || note.trim() === ''}
          >
            Apply note
          </button>
        </form>

        <div className="bulk-bar__actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={noneSelected || busy}
            aria-disabled={reviewBlocked ? 'true' : undefined}
            aria-describedby={reviewBlocked ? 'bulk-review-hint' : undefined}
            onClick={() => {
              if (!reviewBlocked) {
                apply('Marked reviewed', { review_status: 'reviewed' });
              }
            }}
          >
            Mark reviewed
          </button>
          <button
            type="button"
            className="btn btn--quiet"
            disabled={noneSelected || busy}
            onClick={() => apply('Marked unreviewed', { review_status: 'unreviewed' })}
          >
            Mark unreviewed
          </button>
        </div>
        {reviewBlocked ? (
          <p className="chip-hint" id="bulk-review-hint">
            {`${describeDrives(unassigned)} selected ${unassigned === 1 ? 'has' : 'have'} no category. Set a category first.`}
          </p>
        ) : null}

        {error !== null ? (
          <p className="card-alert" role="alert">
            {error}
          </p>
        ) : null}

        {last !== null ? (
          <div className="review-receipt review-receipt--inline bulk-bar__undo">
            <p className="review-receipt__text">
              <span className="review-receipt__line">{last.label}</span>
            </p>
            <button
              type="button"
              className="review-receipt__undo"
              disabled={busy}
              onClick={undo}
            >
              Undo
            </button>
          </div>
        ) : null}
      </div>

      <ul className="bulk-list" aria-label="Drives to select">
        {trips.map((trip) => {
          const checked = selection.ids.has(trip.id);
          const labelId = `bulk-${trip.id}`;
          return (
            <li key={trip.id} className={`bulk-row${checked ? ' bulk-row--checked' : ''}`}>
              <label className="bulk-row__label">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy}
                  aria-labelledby={labelId}
                  onChange={() => undefined}
                  onClick={(event) => toggle(trip.id, { range: event.shiftKey })}
                />
                <span className="bulk-row__body" id={labelId}>
                  <span className="bulk-row__main">
                    <span className="bulk-row__when">
                      {`${formatDay(trip.started_at)} · ${formatTime(trip.started_at)}`}
                    </span>
                    <span className="bulk-row__miles">{`${formatMiles(trip.distance_miles)} mi`}</span>
                  </span>
                  <span className="bulk-row__meta">
                    {[
                      trip.vehicle_name,
                      CATEGORY_LABELS[trip.category],
                      trip.purpose_note ?? 'No note',
                    ].join(' · ')}
                  </span>
                </span>
                <span className={`badge badge--${trip.review_status}`}>
                  {trip.review_status === 'reviewed' ? 'Reviewed' : 'Unreviewed'}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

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
          onClick={onLoadMore}
        >
          {loadingMore ? 'Loading older drives…' : 'Load older drives'}
        </button>
      ) : null}
    </div>
  );
}
