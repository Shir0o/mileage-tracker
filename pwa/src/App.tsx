import { useState } from 'react';
import ReviewQueue from './components/ReviewQueue';
import SettingsView from './components/SettingsView';

type Tab = 'trips' | 'settings';

export default function App() {
  const [tab, setTab] = useState<Tab>('trips');

  return (
    <div className="app">
      <header className="app-header">
        <h1>Mileage Tracker</h1>
        <p className="app-subtitle">
          {tab === 'trips' ? 'Review captured drives' : 'Tax records and exports'}
        </p>
      </header>

      <main className="app-main">
        {/* Both views stay mounted so switching tabs never discards typed drafts. */}
        <div hidden={tab !== 'trips'}>
          <ReviewQueue />
        </div>
        <div hidden={tab !== 'settings'}>
          <SettingsView />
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
          </button>
          <button
            type="button"
            className="tab-button"
            aria-current={tab === 'settings' ? 'page' : undefined}
            onClick={() => setTab('settings')}
          >
            Settings
          </button>
        </div>
      </nav>
    </div>
  );
}
