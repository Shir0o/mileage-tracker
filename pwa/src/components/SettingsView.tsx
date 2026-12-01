import { useState } from 'react';
import { getExportCsvUrl } from '../api';

const CURRENT_YEAR = new Date().getFullYear();
const TAX_YEARS = Array.from({ length: 5 }, (_, index) => CURRENT_YEAR - index);

export default function SettingsView() {
  const [year, setYear] = useState<number>(CURRENT_YEAR);

  return (
    <section className="settings" aria-labelledby="settings-heading">
      <h2 id="settings-heading">Settings</h2>

      <div className="panel">
        <h3>Tax export</h3>
        <p className="panel__intro">
          Download reviewed trips for a tax year as a CSV file.
        </p>

        <label className="field">
          <span className="field__label">Tax year</span>
          <select value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {TAX_YEARS.map((taxYear) => (
              <option key={taxYear} value={taxYear}>
                {taxYear}
              </option>
            ))}
          </select>
        </label>

        <a className="btn btn--primary btn--block" href={getExportCsvUrl(year)} download>
          Download {year} CSV
        </a>

        <p className="hint">
          Each row includes the trip date, vehicle, start and end addresses, miles, category,
          purpose note, distance source, and review timestamp for your tax records.
        </p>
      </div>
    </section>
  );
}
