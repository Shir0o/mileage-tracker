import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExportView from '../src/components/ExportView';
import {
  SessionExpiredError,
  fetchExportCsv,
  fetchExportSummary,
  type ExportYearSummary,
} from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    fetchExportCsv: vi.fn(),
    fetchExportSummary: vi.fn(),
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

  it('still offers the download when the totals cannot be read', async () => {
    vi.mocked(fetchExportSummary).mockRejectedValue(new Error('Request failed (500)'));

    render(<ExportView />);

    expect(
      await screen.findByText("Couldn't load this year's totals. You can still download the CSV."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` })).toBeEnabled();
    expect(screen.getByRole('button', { name: String(CURRENT_YEAR - 4) })).toBeInTheDocument();
  });
});
