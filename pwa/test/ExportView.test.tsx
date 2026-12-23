import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExportView from '../src/components/ExportView';
import {
  SessionExpiredError,
  fetchExportCsv,
  fetchExportSummary,
  listTrips,
  type ExportYearSummary,
  type Trip,
} from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    fetchExportCsv: vi.fn(),
    fetchExportSummary: vi.fn(),
    listTrips: vi.fn(),
  };
});

const CURRENT_YEAR = new Date().getFullYear();

function makeYear(overrides: Partial<ExportYearSummary> = {}): ExportYearSummary {
  return {
    year: CURRENT_YEAR,
    reviewed: {
      trips: 4,
      miles: 1250.5,
      by_category: {
        business: { trips: 2, miles: 1204.3 },
        commuting: { trips: 1, miles: 30 },
        personal: { trips: 1, miles: 16.2 },
        unassigned: { trips: 0, miles: 0 },
      },
    },
    unreviewed: { trips: 0, miles: 0 },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(fetchExportSummary).mockResolvedValue([]);
  vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });
  Object.defineProperty(URL, 'createObjectURL', {
    value: () => 'blob:mock',
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: () => undefined,
    configurable: true,
    writable: true,
  });
});

describe('ExportView', () => {
  it('downloads through the guarded path and reports the trip count', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    vi.mocked(fetchExportCsv).mockResolvedValue({
      blob: new Blob(['trip_id\r\ntrip-1\r\n'], { type: 'text/csv' }),
      tripCount: 12,
    });

    render(<ExportView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(await screen.findByText(/12 reviewed trips/i)).toBeInTheDocument();
    expect(fetchExportCsv).toHaveBeenCalledWith(CURRENT_YEAR);
    expect(clickSpy).toHaveBeenCalled();
  });

  it('says plainly when the year has no reviewed trips and saves nothing', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    vi.mocked(fetchExportCsv).mockResolvedValue({
      blob: new Blob(['trip_id\r\n'], { type: 'text/csv' }),
      tripCount: 0,
    });

    render(<ExportView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(
      await screen.findByText(new RegExp(`no reviewed trips for ${CURRENT_YEAR}`, 'i')),
    ).toBeInTheDocument();
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('says plainly when the CSV download fails', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchExportCsv).mockRejectedValue(new Error('Request failed (500)'));

    render(<ExportView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(
      await screen.findByText("Couldn't download the CSV. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();
  });

  it('keeps the tax year picker usable after a failure and clears the error on year change', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    vi.mocked(fetchExportSummary).mockResolvedValue([
      makeYear(),
      makeYear({ year: CURRENT_YEAR - 1 }),
    ]);
    vi.mocked(fetchExportCsv).mockRejectedValueOnce(new Error('Request failed (500)'));
    vi.mocked(fetchExportCsv).mockResolvedValueOnce({
      blob: new Blob(['trip_id\r\ntrip-1\r\n'], { type: 'text/csv' }),
      tripCount: 3,
    });

    render(<ExportView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't download the CSV. Try again.",
    );

    const yearPicker = screen.getByRole('button', { name: String(CURRENT_YEAR - 1) });
    expect(yearPicker).toBeEnabled();
    expect(
      screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }),
    ).toBeEnabled();

    await user.click(yearPicker);
    expect(yearPicker).toHaveAttribute('aria-pressed', 'true');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: `Download ${CURRENT_YEAR - 1} CSV` }),
    );

    expect(fetchExportCsv).toHaveBeenLastCalledWith(CURRENT_YEAR - 1);
    expect(await screen.findByText(/3 reviewed trips/i)).toBeInTheDocument();
    expect(clickSpy).toHaveBeenCalled();
  });

  it('shows the session-expired prompt instead of saving a login page', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    vi.mocked(fetchExportCsv).mockRejectedValue(new SessionExpiredError());

    render(<ExportView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(await screen.findByRole('heading', { name: /session expired/i })).toBeInTheDocument();
    await waitFor(() => expect(clickSpy).not.toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
  });

  it('shows the year as a ledger and says when every drive is reviewed', async () => {
    vi.mocked(fetchExportSummary).mockResolvedValue([makeYear()]);

    render(<ExportView />);

    expect(await screen.findByText('Business miles in ' + CURRENT_YEAR)).toBeInTheDocument();
    expect(screen.getByText('1,204.3')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: `Reviewed drives in ${CURRENT_YEAR} by category` });
    expect(table).toHaveTextContent('Commuting1 drive30.0 mi');
    expect(table).toHaveTextContent('Total4 drives1,250.5 mi');
    expect(screen.getByText(`Every ${CURRENT_YEAR} drive is reviewed.`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Ledger' })).toBeInTheDocument();
    expect(screen.getByText('Reviewed drives only, oldest first.')).toBeInTheDocument();
  });

  it('warns before export when the year still has drives to review', async () => {
    const user = userEvent.setup();
    const onReviewDrives = vi.fn();
    vi.mocked(fetchExportSummary).mockResolvedValue([
      makeYear({ unreviewed: { trips: 3, miles: 24.1 } }),
      makeYear({ year: CURRENT_YEAR - 3 }),
    ]);

    render(<ExportView onReviewDrives={onReviewDrives} />);

    expect(await screen.findByText(/3 drives \(24\.1 mi\)/)).toBeInTheDocument();
    expect(screen.getByText(/aren't in the CSV yet/)).toBeInTheDocument();
    // Years come from the ledger, not a fixed window.
    expect(screen.getByRole('button', { name: String(CURRENT_YEAR - 3) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: String(CURRENT_YEAR - 1) })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Review them/ }));
    expect(onReviewDrives).toHaveBeenCalledTimes(1);
  });

  it('still offers the download when the totals cannot be read and retries them', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchExportSummary)
      .mockRejectedValueOnce(new Error('Request failed (500)'))
      .mockResolvedValueOnce([makeYear()]);

    render(<ExportView />);

    const message = await screen.findByText(
      "Couldn't load this year's totals. You can still download the CSV.",
    );
    expect(message).toBeInTheDocument();
    expect(message.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` })).toBeEnabled();
    expect(screen.getByRole('button', { name: String(CURRENT_YEAR - 4) })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(`Business miles in ${CURRENT_YEAR}`)).toBeInTheDocument();
    expect(fetchExportSummary).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText("Couldn't load this year's totals. You can still download the CSV."),
    ).not.toBeInTheDocument();
  });
});

function reviewedTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'r-1',
    vehicle_name: 'Civic',
    started_at: `${CURRENT_YEAR}-03-10T15:00:00.000Z`,
    ended_at: `${CURRENT_YEAR}-03-10T15:30:00.000Z`,
    start_lat: null,
    start_lng: null,
    end_lat: null,
    end_lng: null,
    start_address: 'Home',
    end_address: 'Westfield Depot',
    distance_miles: 22.8,
    encoded_polyline: null,
    category: 'business',
    purpose_note: 'Inventory count',
    review_status: 'reviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: `${CURRENT_YEAR}-03-10T15:31:00.000Z`,
    reviewed_at: `${CURRENT_YEAR}-03-11T09:00:00.000Z`,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

describe('ExportView reviewed drives (desktop)', () => {
  it('shows an accessible alert and retries when reviewed drives fail to load', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips)
      .mockRejectedValueOnce(new Error('Request failed (500)'))
      .mockResolvedValueOnce({ trips: [reviewedTrip()], next_cursor: null });

    render(<ExportView />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load your drives. Try again.");
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    const table = await screen.findByRole('table', {
      name: `Reviewed drives in ${CURRENT_YEAR}`,
    });
    expect(within(table).getByText('Home → Westfield Depot')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(listTrips).toHaveBeenCalledTimes(2);
  });

  it('lists the year\'s reviewed drives and filters by category', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [reviewedTrip()], next_cursor: null });

    render(<ExportView />);

    const table = await screen.findByRole('table', { name: `Reviewed drives in ${CURRENT_YEAR}` });
    expect(within(table).getByText('Home → Westfield Depot')).toBeInTheDocument();
    expect(within(table).getByText('Inventory count')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith(
      expect.objectContaining({
        review_status: 'reviewed',
        from: `${CURRENT_YEAR}-01-01`,
        to: `${CURRENT_YEAR}-12-31`,
        category: undefined,
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Business' }));
    await waitFor(() =>
      expect(listTrips).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'business' })),
    );
  });

  it('loads older drives from the cursor', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips)
      .mockResolvedValueOnce({ trips: [reviewedTrip()], next_cursor: 'c1' })
      .mockResolvedValueOnce({
        trips: [reviewedTrip({ id: 'r-2', end_address: 'Northgate Clinic' })],
        next_cursor: null,
      });

    render(<ExportView />);

    await user.click(await screen.findByRole('button', { name: 'Load older drives' }));
    expect(await screen.findByText('Home → Northgate Clinic')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c1' }));
    expect(screen.queryByRole('button', { name: 'Load older drives' })).not.toBeInTheDocument();
  });

  it('skips the table on a phone', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      render(<ExportView />);
      await screen.findByRole('heading', { name: 'Ledger' });
      expect(screen.queryByRole('heading', { name: 'Reviewed drives' })).not.toBeInTheDocument();
      expect(listTrips).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = original;
    }
  });
});
