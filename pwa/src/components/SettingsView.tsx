import { useState } from 'react';
import {
  SessionExpiredError,
  describeFailure,
  fetchExportCsv,
  getExportCsvFilename,
} from '../api';

const CURRENT_YEAR = new Date().getFullYear();
const TAX_YEARS = Array.from({ length: 5 }, (_, index) => CURRENT_YEAR - index);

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

function describeTrips(count: number): string {
  return count === 1 ? '1 reviewed trip' : `${count} reviewed trips`;
}

export default function SettingsView() {
  const [year, setYear] = useState<number>(CURRENT_YEAR);
  const [downloading, setDownloading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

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

  return (
    <section className="settings" aria-labelledby="settings-heading">
      <h2 id="settings-heading">Settings</h2>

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
        <div className="panel">
          <h3>Tax export</h3>
          <p className="panel__intro">
            Download reviewed trips for a tax year as a CSV file.
          </p>

          <label className="field">
            <span className="field__label">Tax year</span>
            <select
              value={year}
              onChange={(event) => {
                setYear(Number(event.target.value));
                setError(null);
                setMessage('');
              }}
            >
              {TAX_YEARS.map((taxYear) => (
                <option key={taxYear} value={taxYear}>
                  {taxYear}
                </option>
              ))}
            </select>
          </label>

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

          <p className="hint">
            Each row includes the trip date, vehicle, start and end addresses, miles, category,
            purpose note, distance source, and review timestamp for your tax records.
          </p>
        </div>
      )}
    </section>
  );
}
