import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import {
  ApiError,
  deleteTempoRecords,
  fetchTempoStatus,
  listTempoRecords,
  listTrips,
  syncTempo,
  type TempoStatus,
  type Trip,
} from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    listPlaces: vi.fn().mockResolvedValue([]),
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
    updateTrip: vi.fn(),
    deleteTrip: vi.fn(),
    fetchTempoStatus: vi.fn(),
    listTempoRecords: vi.fn(),
    syncTempo: vi.fn(),
    deleteTempoRecords: vi.fn(),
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

const STATUS: TempoStatus = {
  configured: true,
  synced_at: '2026-11-24T09:00:00.000Z',
  record_count: 42,
  latest_ended_at: '2026-11-24T08:45:00.000Z',
  last_error: null,
  last_attempt_at: '2026-11-24T09:00:00.000Z',
};

const RECORD = {
  activity: 'Commute',
  started_at: '2026-11-24T08:00:00.000Z',
  ended_at: '2026-11-24T09:00:00.000Z',
  comment: 'Client kickoff at Acme',
  categories: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTrips).mockResolvedValue({
    trips: [makeTrip(), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
    next_cursor: null,
  });
});

describe('Review Tempo match', () => {
  it('shows the Tempo comment and fills the purpose note on request', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([RECORD]);
    render(<ReviewQueue />);

    expect(await screen.findByText('From your Tempo log')).toBeInTheDocument();
    expect(screen.getByText('Covers the whole drive')).toBeInTheDocument();
    expect(screen.getAllByText(/Client kickoff at Acme/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Tempo labels driving as Commute/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use as purpose note' }));
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Client kickoff at Acme');
    expect(screen.queryByRole('button', { name: 'Use as purpose note' })).not.toBeInTheDocument();
    // The category is never set from Tempo.
    expect(screen.getByText(/No category yet/)).toBeInTheDocument();
  });

  it('hides the box for a drive after "Not this drive"', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([RECORD]);
    render(<ReviewQueue />);

    await user.click(await screen.findByRole('button', { name: 'Not this drive' }));
    expect(screen.queryByText('From your Tempo log')).not.toBeInTheDocument();
  });

  it('renders nothing Tempo-related when not configured', async () => {
    vi.mocked(fetchTempoStatus).mockResolvedValue({ ...STATUS, configured: false });
    render(<ReviewQueue />);

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    await waitFor(() => expect(fetchTempoStatus).toHaveBeenCalled());
    expect(listTempoRecords).not.toHaveBeenCalled();
    expect(screen.queryByText('From your Tempo log')).not.toBeInTheDocument();
    expect(screen.queryByText('Tempo log')).not.toBeInTheDocument();
  });

  it('keeps reviewing when the Tempo fetch fails', async () => {
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockRejectedValue(new Error('boom'));
    render(<ReviewQueue />);

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    await waitFor(() => expect(listTempoRecords).toHaveBeenCalled());
    expect(screen.queryByText('From your Tempo log')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the Tempo log reachable when only one drive is left', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([]);
    render(<ReviewQueue />);

    const rail = await screen.findByRole('complementary', { name: 'Up next' });
    expect(await within(rail).findByText('Tempo log')).toBeInTheDocument();
    expect(await within(rail).findByText(/42 records/)).toBeInTheDocument();
  });

  it('syncs from the status card and refetches records', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus)
      .mockResolvedValueOnce(STATUS)
      .mockResolvedValue({ ...STATUS, record_count: 43 });
    vi.mocked(listTempoRecords).mockResolvedValue([RECORD]);
    vi.mocked(syncTempo).mockResolvedValue({ ...STATUS, record_count: 43 });
    render(<ReviewQueue />);

    expect(await screen.findByText(/42 records/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(syncTempo).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/43 records/)).toBeInTheDocument();
    await waitFor(() => expect(listTempoRecords).toHaveBeenCalledTimes(2));
  });

  it('shows a readable error when sync fails', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([]);
    vi.mocked(syncTempo).mockRejectedValue(new Error('502'));
    render(<ReviewQueue />);

    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not sync Tempo/);
  });

  it("names the server's reason when sync fails and reloads the status", async () => {
    const user = userEvent.setup();
    const reason = 'Google no longer accepts the saved Drive sign-in (invalid_grant).';
    vi.mocked(fetchTempoStatus)
      .mockResolvedValueOnce(STATUS)
      .mockResolvedValue({ ...STATUS, last_error: reason });
    vi.mocked(listTempoRecords).mockResolvedValue([]);
    vi.mocked(syncTempo).mockRejectedValue(new ApiError(502, 'Request failed (502)', 'tempo_drive_error', reason));
    render(<ReviewQueue />);

    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`Could not sync Tempo. ${reason}`);
    await waitFor(() => expect(fetchTempoStatus).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText(new RegExp(reason.replace(/[().]/g, '\\$&')))).toHaveLength(1);
  });

  it('removes stored Tempo records after confirmation', async () => {
    const user = userEvent.setup();
    let removed = false;
    vi.mocked(fetchTempoStatus).mockImplementation(async () =>
      removed ? { ...STATUS, synced_at: null, record_count: 0, latest_ended_at: null, last_attempt_at: null } : STATUS,
    );
    vi.mocked(listTempoRecords).mockImplementation(async () => (removed ? [] : [RECORD]));
    vi.mocked(deleteTempoRecords).mockImplementation(async () => {
      removed = true;
      return { ...STATUS, synced_at: null, record_count: 0, latest_ended_at: null, last_attempt_at: null };
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ReviewQueue />);

    await screen.findByText('From your Tempo log');
    await user.click(screen.getByRole('button', { name: 'Remove Tempo data' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deleteTempoRecords).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('0 records')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('From your Tempo log')).not.toBeInTheDocument());
    confirm.mockRestore();
  });

  it('does not remove Tempo records when confirmation is cancelled', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ReviewQueue />);

    await user.click(await screen.findByRole('button', { name: 'Remove Tempo data' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deleteTempoRecords).not.toHaveBeenCalled();
    expect(screen.getByText(/42 records/)).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('shows a readable error when removing Tempo data fails', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchTempoStatus).mockResolvedValue(STATUS);
    vi.mocked(listTempoRecords).mockResolvedValue([]);
    vi.mocked(deleteTempoRecords).mockRejectedValue(new Error('500'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ReviewQueue />);

    await user.click(await screen.findByRole('button', { name: 'Remove Tempo data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not remove Tempo/);
    expect(screen.getByText(/42 records/)).toBeInTheDocument();
    confirm.mockRestore();
  });
});
