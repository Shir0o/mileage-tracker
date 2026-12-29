import type { ReactNode } from 'react';
import type { TempoRecord, TempoStatus } from '../api';
import type { TempoMatch } from '../tempoMatch';
import type { TempoNeighbor, TempoPosition } from '../tempoNeighbors';
import { formatDateTime, formatDuration, formatTime } from './reviewFormat';

const POSITION_LABELS: Record<TempoPosition, string> = {
  before: 'Before',
  during: 'During',
  between: 'Between',
  after: 'After',
};

interface TempoBoxProps {
  /** The noted entry for the drive itself, when there is one. */
  match: TempoMatch | null;
  /** What was logged around it, oldest first. */
  neighbors: readonly TempoNeighbor[];
  /** The purpose note currently in the draft. */
  note: string;
  onUse: (comment: string) => void;
  onDismiss: () => void;
}

function timeRange(record: TempoRecord): string {
  return `${formatTime(record.started_at)}–${formatTime(record.ended_at)}`;
}

/**
 * The Tempo log around the current drive, in time order: what came before it,
 * the drive's own entry when it has a note, and what came after. Offered as
 * purpose notes only.
 */
export function TempoBox({ match, neighbors, note, onUse, onDismiss }: TempoBoxProps) {
  const rows: Array<{ record: TempoRecord; row: ReactNode }> = neighbors.map(({ record, position }) => ({
    record,
    row: <NeighborRow record={record} position={position} note={note} onUse={onUse} />,
  }));
  if (match !== null) {
    const ownStart = Date.parse(match.record.started_at);
    const next = rows.findIndex(({ record }) => Date.parse(record.started_at) > ownStart);
    rows.splice(next === -1 ? rows.length : next, 0, {
      record: match.record,
      row: <OwnRow match={match} note={note} onUse={onUse} onDismiss={onDismiss} />,
    });
  }
  return (
    <section className="tempo-box" aria-label="From your Tempo log">
      <p className="tempo-box__title">
        <svg
          className="tempo-box__icon"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        From your Tempo log
      </p>
      <ol className="tempo-box__list">
        {rows.map(({ record, row }) => (
          <li key={`${record.started_at} ${record.ended_at} ${record.activity}`} className="tempo-box__row">
            {row}
          </li>
        ))}
      </ol>
      {match !== null ? (
        <p className="tempo-box__note">
          {`Tempo labels driving as ${match.record.activity}. Choose the tax category yourself.`}
        </p>
      ) : null}
    </section>
  );
}

/** The drive's own entry, with its full actions. */
function OwnRow({
  match,
  note,
  onUse,
  onDismiss,
}: Pick<TempoBoxProps, 'note' | 'onUse' | 'onDismiss'> & { match: TempoMatch }) {
  const { record, coverage } = match;
  const comment = (record.comment ?? '').trim();
  const line = [record.activity, timeRange(record), formatDuration(record.started_at, record.ended_at)]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <span className="tempo-box__when">This drive</span>
      <div className="tempo-box__entry tempo-box__entry--own">
        <p className="tempo-box__meta">{line}</p>
        <p className="tempo-box__comment">{`“${comment}”`}</p>
        <span className={`tempo-box__pill${coverage === 'covers' ? ' tempo-box__pill--covers' : ''}`}>
          {coverage === 'covers' ? 'Covers the whole drive' : 'Overlaps this drive'}
        </span>
      </div>
      <div className="tempo-box__actions">
        {note.trim() === comment ? null : (
          <button type="button" className="btn btn--quiet tempo-box__btn" onClick={() => onUse(comment)}>
            Use as purpose note
          </button>
        )}
        <button type="button" className="btn btn--ghost tempo-box__btn" onClick={onDismiss}>
          Not this drive
        </button>
      </div>
    </>
  );
}

/** One entry around the drive. Without a note, its activity name is what Use fills in. */
function NeighborRow({
  record,
  position,
  note,
  onUse,
}: TempoNeighbor & Pick<TempoBoxProps, 'note' | 'onUse'>) {
  const comment = (record.comment ?? '').trim();
  const text = comment !== '' ? comment : record.activity.trim();
  const used = note.trim() === text;
  return (
    <>
      <span className="tempo-box__when">{POSITION_LABELS[position]}</span>
      <div className="tempo-box__entry">
        <p className="tempo-box__meta">
          <span className="tempo-box__activity">{record.activity}</span>
          {` · ${timeRange(record)}`}
        </p>
        {comment !== '' ? <p className="tempo-box__comment">{`“${comment}”`}</p> : null}
      </div>
      {/* Stays in place once used, so the rows don't shift under the thumb and focus isn't lost. */}
      <button
        type="button"
        className="tempo-box__use"
        aria-disabled={used ? 'true' : undefined}
        aria-label={used ? `“${text}” is the purpose note` : `Use “${text}” as purpose note`}
        onClick={() => {
          if (!used) {
            onUse(text);
          }
        }}
      >
        {used ? 'Used' : 'Use'}
      </button>
    </>
  );
}

interface TempoStatusCardProps {
  status: TempoStatus;
  syncing: boolean;
  removing: boolean;
  error: string | null;
  onSync: () => void;
  onRemove: () => void;
}

/** Sync health for the Tempo log, at the foot of the desktop Up next rail. */
export function TempoStatusCard({
  status,
  syncing,
  removing,
  error,
  onSync,
  onRemove,
}: TempoStatusCardProps) {
  const busy = syncing || removing;
  return (
    <div className="tempo-status">
      <p className="tempo-status__title">Tempo log</p>
      <p className="tempo-status__meta">
        {status.latest_ended_at !== null
          ? `${status.record_count} records · up to ${formatDateTime(status.latest_ended_at)}`
          : `${status.record_count} records`}
      </p>
      {/* A fresh sync error already names the reason; skip the stored copy. */}
      {status.last_error && error === null ? <p className="tempo-status__error">{status.last_error}</p> : null}
      {error !== null ? (
        <p className="tempo-status__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="tempo-status__actions">
        <button
          type="button"
          className="btn btn--quiet tempo-status__sync"
          disabled={busy}
          onClick={onSync}
        >
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
        <button
          type="button"
          className="tempo-status__remove"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                'Remove all stored Tempo records? The next Tempo sync will download the log again until you delete the GDRIVE_* secrets.',
              )
            ) {
              onRemove();
            }
          }}
        >
          {removing ? 'Removing…' : 'Remove Tempo data'}
        </button>
      </div>
    </div>
  );
}
