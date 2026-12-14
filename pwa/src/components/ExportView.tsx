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
}

export default function ExportView({ active = true, onReviewDrives }: ExportViewProps) {
  const [year, setYear] = useState<number>(CURRENT_YEAR);
  const [ledger, setLedger] = useState<LedgerState>({ status: 'loading' });
  const [downloading, setDownloading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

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
  }, [active]);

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
      <div className="page-head">
        <h2 id={HEADING_ID}>Export</h2>
        <p className="page-head__summary">Reviewed drives as a tax-ready CSV</p>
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
      ) : (
        <>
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

          <div className="panel ledger">
            {ledger.status === 'loading' ? (
              <p className="ledger__loading" role="status">
                Adding up {year}…
              </p>
            ) : null}

            {ledger.status === 'failed' ? (
              <p className="ledger__note">{describeFailure('exportSummary')}</p>
            ) : null}

            {summary !== null && reviewed !== undefined ? (
              <>
                <div className="ledger__lead">
                  <span className="ledger__label">Business miles in {year}</span>
                  <span className="ledger__figure">
                    {formatMiles(reviewed.by_category.business.miles)}
                    <span className="ledger__unit"> mi</span>
                  </span>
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

                <Readiness
                  summary={summary}
                  onReviewDrives={onReviewDrives}
                />
              </>
            ) : null}

            <button
              type="button"
              className="btn btn--primary btn--block"
              disabled={downloading}
              onClick={() => void handleDownload()}
            >
              {downloading ? 'Preparing…' : `Download ${year} CSV`}
            </button>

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

  return (
    <div className="readiness readiness--todo">
      {unreviewed.trips > 0 ? (
        <p>
          <strong>
            {plural(unreviewed.trips, 'drive')} ({formatMiles(unreviewed.miles)} mi)
          </strong>{' '}
          from {year} still {unreviewed.trips === 1 ? 'needs' : 'need'} review. The CSV leaves{' '}
          {unreviewed.trips === 1 ? 'it' : 'them'} out.
        </p>
      ) : null}
      {unassigned > 0 ? (
        <p>
          {plural(unassigned, 'reviewed drive')} {unassigned === 1 ? 'has' : 'have'} no category
          and will export as “unassigned”.
        </p>
      ) : null}
      {unreviewed.trips > 0 && onReviewDrives !== undefined ? (
        <button type="button" className="btn btn--quiet readiness__action" onClick={onReviewDrives}>
          Review {unreviewed.trips === 1 ? 'it' : 'them'} now
        </button>
      ) : null}
    </div>
  );
}
