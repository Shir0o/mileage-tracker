import { useState, type ReactNode } from 'react';
import ReviewQueue from './components/ReviewQueue';
import ExportView from './components/ExportView';
import AddTripScreen from './components/AddTripScreen';

type Tab = 'trips' | 'export' | 'add';

const ICON_PROPS = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

const TABS: ReadonlyArray<{ id: Tab; label: string; icon: ReactNode }> = [
  {
    id: 'trips',
    label: 'Review',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 12l5 5L20 6" />
      </svg>
    ),
  },
  {
    id: 'export',
    label: 'Ledger',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 4h16v16H4z" />
        <path d="M4 10h16M10 10v10" />
      </svg>
    ),
  },
  {
    id: 'add',
    label: 'Add trip',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M12 5v14M5 12h14" />
      </svg>
    ),
  },
];

/*
 * The app's name lives in the document title; each screen owns its page h1.
 */
export default function App() {
  const [tab, setTab] = useState<Tab>('trips');
  /** The Unreviewed queue's own count ("5", or "200+" while older pages remain). */
  const [toReview, setToReview] = useState<string | null>(null);
  /** Vehicle of the last drive added by hand, to prefill the next one. */
  const [addedVehicle, setAddedVehicle] = useState('');
  /**
   * Bumped when a drive is added from the Add trip tab, to remount the queue so
   * it reloads and shows the new drive. (Interim: this discards unsaved drafts
   * in the queue; ReviewQueue should refresh in place instead.)
   */
  const [queueKey, setQueueKey] = useState(0);

  return (
    <div className="app">
      <main className="app-main">
        {/* All views stay mounted so switching tabs never discards typed drafts. */}
        <div hidden={tab !== 'trips'}>
          <ReviewQueue key={queueKey} onToReviewChange={setToReview} />
        </div>
        <div hidden={tab !== 'export'}>
          <ExportView active={tab === 'export'} onReviewDrives={() => setTab('trips')} />
        </div>
        <div hidden={tab !== 'add'}>
          <AddTripScreen
            defaultVehicle={addedVehicle}
            onCreated={(trip) => {
              setAddedVehicle(trip.vehicle_name);
              setQueueKey((key) => key + 1);
              setTab('trips');
            }}
          />
        </div>
      </main>

      <nav className="tab-bar" aria-label="Primary">
        <div className="tab-bar__inner">
          {TABS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              className="tab-button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              {icon}
              {label}
              {id === 'trips' && toReview !== null && toReview !== '0' ? (
                <>
                  <span className="tab-button__count" aria-hidden="true">
                    {toReview}
                  </span>
                  <span className="visually-hidden">, {toReview} to review</span>
                </>
              ) : null}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
