import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { fetchExportSummary, listTrips, type Trip } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    updateTrip: vi.fn(),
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
  vi.mocked(fetchExportSummary).mockResolvedValue([]);
});

describe('App', () => {
  it('keeps a typed draft when switching to Export and back', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<App />);

    await user.type(await screen.findByLabelText('Purpose note'), 'Parking permit run');

    await user.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('heading', { name: 'Export' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Trips/ }));

    expect(screen.getByLabelText('Purpose note')).toHaveValue('Parking permit run');
    expect(listTrips).toHaveBeenCalledTimes(1);
  });

  it('carries the unreviewed count on the Trips tab', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip(), makeTrip({ id: 'trip-2' })],
      next_cursor: null,
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Trips, 2 to review' })).toBeInTheDocument();
  });
});
