import { useState, type ReactNode } from 'react';
import type { Trip } from './api';
import ReviewQueue, { type AddedTrip } from './components/ReviewQueue';
import ExportView from './components/ExportView';
import AddTripScreen from './components/AddTripScreen';
import PlacesScreen from './components/PlacesScreen';
import PlacesProvider from './PlacesProvider';
import NoticeAtCollection from './components/NoticeAtCollection';
import { dismissNotice, isNoticeDismissed, PRIVACY_POLICY_URL } from './privacy';

type Tab = 'trips' | 'export' | 'add';
/** Places opens from Ledger and isn't a tab of its own. */
type View = Tab | 'places';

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
  return (
    <PlacesProvider>
      <AppShell />
    </PlacesProvider>
  );
}

function AppShell() {
  const [tab, setTab] = useState<View>('trips');
  /** Show the first-use Notice at Collection until the owner dismisses it. */
  const [noticeVisible, setNoticeVisible] = useState(() => !isNoticeDismissed());
  /**
   * The add screen mounts on first visit: its form reads the default vehicle
   * once, and by then the queue has usually reported the newest drive's.
   */
  const [addMounted, setAddMounted] = useState(false);
  /** The Unreviewed queue's own count ("5", or "200+" while older pages remain). */
  const [toReview, setToReview] = useState<string | null>(null);
  /** Vehicle of the last drive added by hand, to prefill the next one. */
  const [addedVehicle, setAddedVehicle] = useState('');
  /** Vehicle on the newest drive in the queue, until one has been added by hand. */
  const [queueVehicle, setQueueVehicle] = useState('');
  /** The last drive added from the Add trip tab; the queue slots it in without reloading. */
  const [addedTrip, setAddedTrip] = useState<AddedTrip | null>(null);

  function selectTab(next: Tab) {
    if (next === 'add') {
      setAddMounted(true);
    }
    setTab(next);
  }

  function handleCreated(trip: Trip) {
    setAddedVehicle(trip.vehicle_name);
    setAddedTrip((previous) => ({ trip, nonce: (previous?.nonce ?? 0) + 1 }));
    setTab('trips');
  }

  return (
    <div className="app">
      <main className="app-main">
        {/* On the Add trip tab the form carries its own inline notice. */}
        {noticeVisible && tab !== 'add' ? (
          <NoticeAtCollection
            className="notice-at-collection--first-use"
            onDismiss={() => {
              dismissNotice();
              setNoticeVisible(false);
            }}
          />
        ) : null}
        {/* All views stay mounted so switching tabs never discards typed drafts. */}
        <div className="app-view app-view--review" hidden={tab !== 'trips'}>
          <ReviewQueue
            onToReviewChange={setToReview}
            onDefaultVehicleChange={setQueueVehicle}
            addedTrip={addedTrip}
            onOpenLedger={() => selectTab('export')}
            onAddTrip={() => selectTab('add')}
            active={tab === 'trips'}
          />
        </div>
        <div className="app-view app-view--wide" hidden={tab !== 'export'}>
          <ExportView
            active={tab === 'export'}
            onReviewDrives={() => setTab('trips')}
            onOpenPlaces={() => setTab('places')}
          />
        </div>
        <div className="app-view app-view--wide" hidden={tab !== 'places'}>
          {tab === 'places' ? <PlacesScreen onBack={() => setTab('export')} /> : null}
        </div>
        <div className="app-view app-view--wide" hidden={tab !== 'add'}>
          {addMounted ? (
            <AddTripScreen
              defaultVehicle={addedVehicle || queueVehicle}
              onCreated={handleCreated}
            />
          ) : null}
        </div>

        <footer className="app-footer">
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
            Privacy Policy
          </a>
          <span>Trip data stays in your own accounts.</span>
        </footer>
      </main>

      <nav className="tab-bar" aria-label="Primary">
        {/* Shown only when the bar becomes the desktop sidebar. */}
        <div className="tab-bar__brand" aria-hidden="true">
          <span className="tab-bar__mark">
            <svg {...ICON_PROPS} width={20} height={20} strokeWidth={2.4}>
              <path d="M4 13l5 5L20 6" />
            </svg>
          </span>
          <span className="tab-bar__name">Mileage</span>
        </div>
        <div className="tab-bar__inner">
          {TABS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              className="tab-button"
              aria-current={tab === id || (tab === 'places' && id === 'export') ? 'page' : undefined}
              onClick={() => selectTab(id)}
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
