import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsView from '../src/components/SettingsView';
import { SessionExpiredError, fetchExportCsv } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    fetchExportCsv: vi.fn(),
  };
});

const CURRENT_YEAR = new Date().getFullYear();

beforeEach(() => {
  vi.resetAllMocks();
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

describe('SettingsView', () => {
  it('downloads through the guarded path and reports the trip count', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    vi.mocked(fetchExportCsv).mockResolvedValue({
      blob: new Blob(['trip_id\r\ntrip-1\r\n'], { type: 'text/csv' }),
      tripCount: 12,
    });

    render(<SettingsView />);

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

    render(<SettingsView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(
      await screen.findByText(new RegExp(`no reviewed trips for ${CURRENT_YEAR}`, 'i')),
    ).toBeInTheDocument();
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('says plainly when the CSV download fails', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchExportCsv).mockRejectedValue(new Error('Request failed (500)'));

    render(<SettingsView />);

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

    vi.mocked(fetchExportCsv).mockRejectedValueOnce(new Error('Request failed (500)'));
    vi.mocked(fetchExportCsv).mockResolvedValueOnce({
      blob: new Blob(['trip_id\r\ntrip-1\r\n'], { type: 'text/csv' }),
      tripCount: 3,
    });

    render(<SettingsView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't download the CSV. Try again.",
    );

    const yearPicker = screen.getByRole('combobox', { name: /tax year/i });
    expect(yearPicker).toBeEnabled();
    expect(
      screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }),
    ).toBeEnabled();

    await user.selectOptions(yearPicker, String(CURRENT_YEAR - 1));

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

    render(<SettingsView />);

    await user.click(screen.getByRole('button', { name: `Download ${CURRENT_YEAR} CSV` }));

    expect(await screen.findByRole('heading', { name: /session expired/i })).toBeInTheDocument();
    await waitFor(() => expect(clickSpy).not.toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
  });
});
