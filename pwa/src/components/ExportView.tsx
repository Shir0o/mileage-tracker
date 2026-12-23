import { useEffect, useState } from 'react';
import {
  SessionExpiredError,
  describeFailure,
  fetchExportCsv,
  fetchExportSummary,
  getExportCsvFilename,
  type ExportYearSummary,
  type MileageTally,
} from '../api';
import ReviewedDrives from './ReviewedDrives';
import { useMediaQuery } from '../useMediaQuery';
import { usePlaces } from '../placesContext';
import './ExportView.css';
import './PlaceSuggestions.css';

/** Matches the desktop breakpoint in styles.css. */
const DESKTOP_QUERY = '(min-width: 1024px)';

const CURRENT_YEAR = new Date().getFullYear();
/** Used only when the ledger cannot be read: the current year and four prior. */
const FALLBACK_YEARS = Array.from({ length: 5 }, (_, index) => CURRENT_YEAR - index);
const HEADING_ID = 'export-heading';

const MILES = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const LEDGER_ROWS = [
  { key: 'business', label: 'Business' },
  { key: 'commuting', label: 'Commuting' },
  { key: 'personal', label: 'Personal' },
] as const;

function saveCsv(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

function describeTrips(count: number): string {
  return count === 1 ? '1 reviewed trip' : `${count} reviewed trips`;
}

function formatMiles(miles: number): string {
  return MILES.format(miles);
}

function emptySummary(year: number): ExportYearSummary {
  const zero = (): MileageTally => ({ trips: 0, miles: 0 });
  return {
    year,
    reviewed: {
      ...zero(),
      by_category: {
        business: zero(),
        commuting: zero(),
        personal: zero(),
        unassigned: zero(),
      },
    },
    unreviewed: zero(),
  };
}

type LedgerState =
  | { status: 'loading' }
  | { status: 'ready'; years: ExportYearSummary[] }
  | { status: 'failed' };

interface ExportViewProps {
  /** True while the Export tab is showing; the ledger is re-read each time it opens. */
  active?: boolean;
  /** Sends the owner to the review queue when a year still has drives to review. */
  onReviewDrives?: () => void;
  /** Opens the Places screen; the row is left out without it. */
  onOpenPlaces?: () => void;
}

export default function ExportView({ active = true, onReviewDrives, onOpenPlaces }: ExportViewProps) {
  const savedPlaces = usePlaces();
  const [year, setYear] = useState<number>(CURRENT_YEAR);
  const [ledger, setLedger] = useState<LedgerState>({ status: 'loading' });
  const [summaryAttempt, setSummaryAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  /** The drive table needs a wide screen, so phones never fetch it. */
  const desktop = useMediaQuery(DESKTOP_QUERY);

  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;

    fetchExportSummary()
      .then((years) => {
        if (!cancelled) {
          setLedger({ status: 'ready', years });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof SessionExpiredError) {
          setSessionExpired(true);
        } else {
          setLedger({ status: 'failed' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [active, summaryAttempt]);

  function retrySummary() {
    if (ledger.status !== 'failed' || !active) {
      return;
    }
    setSessionExpired(false);
    setLedger({ status: 'loading' });
    setSummaryAttempt((attempt) => attempt + 1);
  }

  // The years on offer are the years that hold drives, plus the current one.
  const years =
    ledger.status === 'ready'
      ? Array.from(new Set([CURRENT_YEAR, ...ledger.years.map((entry) => entry.year)])).sort(
          (a, b) => b - a,
        )
      : FALLBACK_YEARS;

  const summary =
    ledger.status === 'ready'
      ? (ledger.years.find((entry) => entry.year === year) ?? emptySummary(year))
      : null;

  function selectYear(next: number) {
    setYear(next);
    setError(null);
    setMessage('');
  }

  async function handleDownload() {
    setDownloading(true);
    setMessage('');
    setError(null);
    setSessionExpired(false);

    try {
      const { blob, tripCount } = await fetchExportCsv(year);

      if (tripCount === 0) {
        setMessage(`No reviewed trips for ${year}. There is nothing to export yet.`);
        return;
      }

      saveCsv(blob, getExportCsvFilename(year));
      setMessage(
        tripCount === null
          ? `Downloaded ${year} CSV.`
          : `Downloaded ${year} CSV: ${describeTrips(tripCount)}.`,
      );
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
      } else {
        setError(describeFailure('export'));
      }
    } finally {
      setDownloading(false);
    }
  }

  const reviewed = summary?.reviewed;
  const unassigned = reviewed?.by_category.unassigned;

  return (
    <section className="export" aria-labelledby={HEADING_ID}>
      <div className="export__head">
        <div className="page-head">
          <h1 id={HEADING_ID}>Ledger</h1>
          <p className="page-head__summary">Reviewed drives as a tax-ready CSV</p>
        </div>
        {sessionExpired ? null : (
          <div className="years" role="group" aria-label="Tax year">
            {years.map((option) => (
              <button
                key={option}
                type="button"
                className="chip"
                aria-pressed={option === year}
                onClick={() => selectYear(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </div>

      {onOpenPlaces !== undefined && !sessionExpired ? (
        <button type="button" className="places-row" onClick={onOpenPlaces}>
          <span className="places-row__icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
          </span>
          <span className="places-row__text">
            <span className="places-row__title">Places</span>
            <span className="places-row__detail">
              {savedPlaces.places.length} saved · {savedPlaces.suggestions.length} suggested from your drives
            </span>
          </span>
          {savedPlaces.suggestions.length > 0 ? (
            <span className="places-row__badge" aria-hidden="true">
              {savedPlaces.suggestions.length}
            </span>
          ) : null}
          <svg className="places-row__chevron" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      ) : null}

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
      ) : (
        <>
          <div className="export__grid">
          <div className="card ledger">
            {ledger.status === 'loading' ? (
              <p className="ledger__loading" role="status">
                Adding up {year}…
              </p>
            ) : null}

            {ledger.status === 'failed' ? (
              <div className="ledger__note">
                <p role="status">{describeFailure('exportSummary')}</p>
                <button type="button" className="btn btn--quiet" onClick={retrySummary}>
                  Try again
                </button>
              </div>
            ) : null}

            {summary !== null && reviewed !== undefined ? (
              <>
                <div className="ledger__lead">
                  <p className="label ledger__label">Business miles in {year}</p>
                  <p className="figure ledger__figure">
                    {formatMiles(reviewed.by_category.business.miles)}
                    <span className="ledger__unit">mi</span>
                  </p>
                </div>

                <table className="ledger__table">
                  <caption className="visually-hidden">
                    Reviewed drives in {year} by category
                  </caption>
                  <thead className="visually-hidden">
                    <tr>
                      <th scope="col">Category</th>
                      <th scope="col">Drives</th>
                      <th scope="col">Miles</th>
                    </tr>
                  </thead>
                  <tbody>
                    {LEDGER_ROWS.map((row) => {
                      const tally = reviewed.by_category[row.key];
                      return (
                        <tr key={row.key}>
                          <th scope="row">{row.label}</th>
                          <td className="ledger__count">{plural(tally.trips, 'drive')}</td>
                          <td className="ledger__miles">{formatMiles(tally.miles)} mi</td>
                        </tr>
                      );
                    })}
                    {unassigned !== undefined && unassigned.trips > 0 ? (
                      <tr className="ledger__row--flag">
                        <th scope="row">No category</th>
                        <td className="ledger__count">{plural(unassigned.trips, 'drive')}</td>
                        <td className="ledger__miles">{formatMiles(unassigned.miles)} mi</td>
                      </tr>
                    ) : null}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      <td className="ledger__count">{plural(reviewed.trips, 'drive')}</td>
                      <td className="ledger__miles">{formatMiles(reviewed.miles)} mi</td>
                    </tr>
                  </tfoot>
                </table>

              </>
            ) : null}
          </div>

          <div className="export__side">
          {summary !== null ? (
            <Readiness summary={summary} onReviewDrives={onReviewDrives} />
          ) : null}

          <div className="export__actions">

            <button
              type="button"
              className="btn btn--primary btn--block export__download"
              disabled={downloading}
              onClick={() => void handleDownload()}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
              </svg>
              {downloading ? 'Preparing…' : `Download ${year} CSV`}
            </button>
            <p className="export__note">Reviewed drives only, oldest first.</p>

            <p className="panel__status" role="status">
              {message}
            </p>

            {error !== null && (
              <p className="panel__alert panel__alert--error" role="alert">
                {error}
              </p>
            )}

            <details className="disclosure">
              <summary>What’s in the file?</summary>
              <p>
                One row per reviewed drive, oldest first: trip date, vehicle, start and end
                addresses, miles, category, purpose note, distance source, and review timestamp.
                Unreviewed drives are left out.
              </p>
            </details>
          </div>
          </div>
          </div>

          {desktop ? (
            <ReviewedDrives
              year={year}
              active={active}
              onSessionExpired={() => setSessionExpired(true)}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

function Readiness({
  summary,
  onReviewDrives,
}: {
  summary: ExportYearSummary;
  onReviewDrives?: () => void;
}) {
  const { year, unreviewed, reviewed } = summary;
  const unassigned = reviewed.by_category.unassigned.trips;

  if (unreviewed.trips === 0 && reviewed.trips === 0) {
    return <p className="readiness readiness--quiet">No drives recorded in {year}.</p>;
  }

  if (unreviewed.trips === 0 && unassigned === 0) {
    return <p className="readiness readiness--done">Every {year} drive is reviewed.</p>;
  }

  const pending = unreviewed.trips;
  const lead = (
    <>
      <strong>
        {plural(pending, 'drive')} ({formatMiles(unreviewed.miles)} mi)
      </strong>{' '}
      {pending === 1 ? "isn't" : "aren't"} in the CSV yet.
    </>
  );

  return (
    <div className="readiness readiness--todo">
      {pending > 0 && onReviewDrives !== undefined ? (
        <button type="button" className="readiness__action" onClick={onReviewDrives}>
          <span>
            {lead} <strong>Review {pending === 1 ? 'it' : 'them'}</strong>
          </span>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      ) : null}
      {pending > 0 && onReviewDrives === undefined ? (
        <p className="readiness__row">{lead}</p>
      ) : null}
      {unassigned > 0 ? (
        <p className="readiness__note">
          {plural(unassigned, 'reviewed drive')} {unassigned === 1 ? 'has' : 'have'} no category
          and will export as “unassigned”.
        </p>
      ) : null}
    </div>
  );
}
