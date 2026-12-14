import { useState } from 'react';
import ReviewQueue from './components/ReviewQueue';
import ExportView from './components/ExportView';

type Tab = 'trips' | 'export';

export default function App() {
  const [tab, setTab] = useState<Tab>('trips');
  /** The Unreviewed queue's own count ("5", or "200+" while older pages remain). */
  const [toReview, setToReview] = useState<string | null>(null);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Mileage Tracker</h1>
      </header>

      <main className="app-main">
        {/* Both views stay mounted so switching tabs never discards typed drafts. */}
        <div hidden={tab !== 'trips'}>
          <ReviewQueue onToReviewChange={setToReview} />
        </div>
        <div hidden={tab !== 'export'}>
          <ExportView active={tab === 'export'} onReviewDrives={() => setTab('trips')} />
        </div>
      </main>

      <nav className="tab-bar" aria-label="Primary">
        <div className="tab-bar__inner">
          <button
            type="button"
            className="tab-button"
            aria-current={tab === 'trips' ? 'page' : undefined}
            onClick={() => setTab('trips')}
          >
            Trips
            {toReview !== null && toReview !== '0' ? (
              <>
                <span className="tab-button__count" aria-hidden="true">
                  {toReview}
                </span>
                <span className="visually-hidden">, {toReview} to review</span>
              </>
            ) : null}
          </button>
          <button
            type="button"
            className="tab-button"
            aria-current={tab === 'export' ? 'page' : undefined}
            onClick={() => setTab('export')}
          >
            Export
          </button>
        </div>
      </nav>
    </div>
  );
}
