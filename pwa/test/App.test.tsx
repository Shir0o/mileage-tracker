import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { createTrip, fetchExportSummary, listPlaceSuggestions, listTrips, type Trip } from '../src/api';
import { NOTICE_DISMISSED_KEY, PRIVACY_POLICY_URL } from '../src/privacy';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    listPlaces: vi.fn().mockResolvedValue([]),
    listPlaceSuggestions: vi.fn(),
    dismissPlaceSuggestion: vi.fn(),
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
    fetchTempoStatus: vi.fn().mockResolvedValue({ configured: false }),
    listTempoRecords: vi.fn().mockResolvedValue([]),
    syncTempo: vi.fn(),
    updateTrip: vi.fn(),
    createTrip: vi.fn(),
    fetchExportCsv: vi.fn(),
    fetchExportSummary: vi.fn(),
  };
});

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    vehicle_name: 'Blue Subaru',
    started_at: '2026-11-24T08:15:00.000Z',
    ended_at: '2026-11-24T08:45:00.000Z',
    start_lat: 37.7749,
    start_lng: -122.4194,
    end_lat: 37.8044,
    end_lng: -122.2712,
    start_address: 'Home',
    end_address: 'Office',
    distance_miles: 12.4,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-11-24T08:50:00.000Z',
    reviewed_at: null,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(fetchExportSummary).mockResolvedValue([]);
});

describe('App', () => {
  it('keeps a typed draft when switching to Ledger and back', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<App />);

    const review = screen.getByRole('region', { name: 'Review' });
    await user.type(await within(review).findByLabelText('Purpose note'), 'Parking permit run');

    await user.click(screen.getByRole('button', { name: 'Ledger' }));
    expect(screen.getByRole('heading', { name: 'Ledger' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Review/ }));

    expect(within(review).getByLabelText('Purpose note')).toHaveValue('Parking permit run');
    // The queue loaded once; the desktop Ledger's reviewed-drive table reads its own list.
    const queueReads = vi
      .mocked(listTrips)
      .mock.calls.filter(([params]) => params?.review_status !== 'reviewed');
    expect(queueReads).toHaveLength(1);
  });

  it('carries the unreviewed count on the Review tab', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip(), makeTrip({ id: 'trip-2' })],
      next_cursor: null,
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Review, 2 to review' })).toBeInTheDocument();
  });

  it('offers Review, Ledger and Add trip tabs and shows the add screen on demand', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });

    render(<App />);

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Review',
      'Ledger',
      'Add trip',
    ]);
    expect(screen.getByRole('button', { name: 'Review' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('heading', { name: 'Add a missed drive' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add trip' }));

    expect(screen.getByRole('button', { name: 'Add trip' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: 'Add a missed drive' })).toBeInTheDocument();
  });

  it('opens Places from Ledger and goes back', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });
    vi.mocked(listPlaceSuggestions).mockResolvedValue([
      {
        key: '33.7400,-117.8800',
        lat: 33.74,
        lng: -117.88,
        radius_m: 100,
        drive_count: 7,
        unreviewed_count: 0,
        last_at: '2026-12-18T18:00:00.000Z',
        address: '500 Example Blvd, Springfield, CO 80301',
        other_addresses: [],
      },
    ]);

    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Ledger' }));
    await user.click(await screen.findByRole('button', { name: /^Places/ }));

    expect(screen.getByRole('heading', { level: 1, name: 'Places' })).toBeInTheDocument();
    expect(await screen.findByDisplayValue('500 Example Blvd, Springfield, CO 80301')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ledger', current: 'page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ledger', current: false }));
    expect(screen.getByRole('heading', { level: 1, name: 'Ledger' })).toBeInTheDocument();
  });

  it('moves from the caught-up screen to the ledger or the add screen', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });

    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Open ledger' }));
    expect(screen.getByRole('button', { name: 'Ledger' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: /^Review/ }));
    await user.click(screen.getByRole('button', { name: 'Add missed drive' }));
    expect(screen.getByRole('button', { name: 'Add trip' })).toHaveAttribute('aria-current', 'page');
  });

  it('puts a drive added on the Add trip tab into the queue without reloading it', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    vi.mocked(createTrip).mockImplementation((payload) =>
      Promise.resolve(
        makeTrip({
          ...payload,
          id: 'manual-1',
          start_lat: null,
          start_lng: null,
          end_lat: null,
          end_lng: null,
          start_address: payload.start_address ?? null,
          end_address: payload.end_address ?? null,
          purpose_note: payload.purpose_note ?? null,
          distance_source: 'manual',
          trigger_source: 'manual',
        }),
      ),
    );

    render(<App />);

    const review = screen.getByRole('region', { name: 'Review' });
    await user.type(await within(review).findByLabelText('Purpose note'), 'Parking permit run');

    await user.click(screen.getByRole('button', { name: 'Add trip' }));
    const add = screen.getByRole('region', { name: 'Add a missed drive' });
    const scope = within(add);

    // The vehicle starts as the one on the newest drive in the queue.
    expect(scope.getByLabelText('Vehicle')).toHaveValue('Blue Subaru');

    const date = scope.getByLabelText('Date');
    await user.clear(date);
    await user.type(date, '2026-11-20');
    await user.type(scope.getByLabelText('Set off'), '09:00');
    await user.type(scope.getByLabelText('Miles'), '14.26');
    await user.click(scope.getByRole('button', { name: 'Business' }));
    await user.click(scope.getByRole('button', { name: 'Add to review queue' }));

    const card = await within(review).findByRole('article');
    expect(within(card).getByText('14.3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Review/ })).toHaveAttribute('aria-current', 'page');
    // One call from the queue, one from the Add trip tab's vehicle list; none after saving.
    expect(listTrips).toHaveBeenCalledTimes(2);

    // The draft typed on the other drive survived.
    await user.click(within(review).getByRole('button', { name: 'Skip' }));
    expect(within(review).getByLabelText('Purpose note')).toHaveValue('Parking permit run');
  });

  it('shows the Notice at Collection on first use and remembers dismissal', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });

    const { unmount } = render(<App />);

    const notice = screen.getByRole('region', { name: 'Notice at Collection' });
    expect(notice).toHaveTextContent(
      'Mileage Tracker collects the street addresses, category, purpose note, mileage, and vehicle you enter here',
    );
    const link = within(notice).getByRole('link', { name: 'Read the privacy policy' });
    expect(link).toHaveAttribute('href', PRIVACY_POLICY_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));

    await user.click(within(notice).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region', { name: 'Notice at Collection' })).not.toBeInTheDocument();
    expect(localStorage.getItem(NOTICE_DISMISSED_KEY)).toBe('1');

    unmount();
    render(<App />);
    expect(screen.queryByRole('region', { name: 'Notice at Collection' })).not.toBeInTheDocument();
  });

  it('links to the published privacy policy from every tab', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });

    render(<App />);

    const link = screen.getByRole('link', { name: 'Privacy Policy' });
    expect(link).toHaveAttribute('href', PRIVACY_POLICY_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));

    await user.click(screen.getByRole('button', { name: 'Ledger' }));
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Add trip' }));
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toBeVisible();
  });

  it('keeps one primary nav, and review shortcuts stay quiet on other tabs', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<App />);

    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    const review = screen.getByRole('region', { name: 'Review' });
    await within(review).findByLabelText('Purpose note');

    await user.click(screen.getByRole('button', { name: /Ledger/ }));
    await user.keyboard('b');
    await user.click(screen.getByRole('button', { name: /^Review/ }));

    expect(within(review).getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    await user.keyboard('b');
    expect(within(review).getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
