import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TimelineAddresses from '../src/components/TimelineAddresses';
import { listTrips, updateTrip, type Trip } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return { ...actual, listTrips: vi.fn(), updateTrip: vi.fn() };
});

const CLINIC = { lat: 33.7455, lng: -117.8677 };

const trip: Trip = {
  id: 'trip-1',
  vehicle_name: 'Accord',
  started_at: '2026-12-10T18:00:00.000Z',
  ended_at: '2026-12-10T18:28:00.000Z',
  start_lat: null,
  start_lng: null,
  end_lat: CLINIC.lat + 0.002,
  end_lng: CLINIC.lng,
  start_address: null,
  end_address: '900 Wrong Ave, Santa Ana, CA',
  distance_miles: 6,
  encoded_polyline: null,
  category: 'business',
  purpose_note: 'Visit',
  review_status: 'reviewed',
  distance_source: 'gps_measured',
  trigger_source: 'cdm_bt',
  captured_at: '2026-12-10T18:30:00.000Z',
  reviewed_at: '2026-12-11T00:00:00.000Z',
  gap_dismissed_reason: null,
  gap_dismissed_prev_trip_id: null,
};

const takeout = {
  timelineObjects: [
    {
      placeVisit: {
        location: {
          latitudeE7: 337455000,
          longitudeE7: -1178677000,
          placeId: 'ChIJclinic',
          address: '1200 Clinic Way, Santa Ana, CA 92705, USA',
        },
        duration: { startTimestamp: '2026-12-10T18:25:00Z', endTimestamp: '2026-12-10T19:40:00Z' },
      },
    },
  ],
};

function timelineFile(json: unknown = takeout): File {
  return new File([JSON.stringify(json)], 'Timeline.json', { type: 'application/json' });
}

describe('TimelineAddresses', () => {
  beforeEach(() => {
    vi.mocked(listTrips).mockReset().mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip).mockReset();
  });

  it('previews the corrected address and saves only that address', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip).mockResolvedValueOnce({ ...trip, end_address: '1200 Clinic Way, Santa Ana, CA 92705, USA' });

    render(<TimelineAddresses />);
    await user.upload(screen.getByLabelText('Choose Timeline file'), timelineFile());

    expect(await screen.findByDisplayValue('1200 Clinic Way, Santa Ana, CA 92705, USA')).toBeInTheDocument();
    expect(screen.getByText('900 Wrong Ave, Santa Ana, CA')).toBeInTheDocument();
    expect(listTrips).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-12-10T17:25:00.000Z', to: '2026-12-10T20:40:00.000Z' }),
    );
    expect(screen.getByRole('checkbox')).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Update 1 address' }));

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith('trip-1', { end_address: '1200 Clinic Way, Santa Ana, CA 92705, USA' }),
    );
    expect(await screen.findByText('Updated addresses on 1 drive.')).toBeInTheDocument();
    expect(screen.getByText('Every matched drive already has the Timeline address.')).toBeInTheDocument();
  });

  it('saves an edited address and puts the old one back on Undo', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip)
      .mockResolvedValueOnce({ ...trip, end_address: 'Clinic, 1200 Clinic Way' })
      .mockResolvedValueOnce(trip);

    render(<TimelineAddresses />);
    await user.upload(screen.getByLabelText('Choose Timeline file'), timelineFile());
    const input = await screen.findByLabelText('New end address');
    await user.clear(input);
    await user.type(input, 'Clinic, 1200 Clinic Way');
    await user.click(screen.getByRole('button', { name: 'Update 1 address' }));
    await screen.findByText('Updated addresses on 1 drive.');

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(updateTrip).toHaveBeenLastCalledWith('trip-1', { end_address: '900 Wrong Ave, Santa Ana, CA' }),
    );
    expect(await screen.findByText('Put back the earlier addresses on 1 drive.')).toBeInTheDocument();
    expect(updateTrip).toHaveBeenNthCalledWith(1, 'trip-1', { end_address: 'Clinic, 1200 Clinic Way' });
  });

  it('changes nothing for unticked rows', async () => {
    const user = userEvent.setup();
    render(<TimelineAddresses />);
    await user.upload(screen.getByLabelText('Choose Timeline file'), timelineFile());
    await user.click(await screen.findByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Update 0 addresses' })).toBeDisabled();
    expect(updateTrip).not.toHaveBeenCalled();
  });

  it('offers an OpenStreetMap lookup when the export has no addresses', async () => {
    const user = userEvent.setup();
    render(<TimelineAddresses />);
    await user.upload(
      screen.getByLabelText('Choose Timeline file'),
      timelineFile({
        semanticSegments: [
          {
            startTime: '2026-12-10T18:25:00Z',
            endTime: '2026-12-10T19:40:00Z',
            visit: { topCandidate: { placeId: 'ChIJclinic', placeLocation: { latLng: '33.7455°, -117.8677°' } } },
          },
        ],
      }),
    );
    expect(await screen.findByRole('button', { name: 'Look up 1 address' })).toBeInTheDocument();
    expect(screen.getByText('Look up the addresses to see which drives differ.')).toBeInTheDocument();
  });

  it('says so when the file is not a Timeline export', async () => {
    const user = userEvent.setup();
    render(<TimelineAddresses />);
    await user.upload(screen.getByLabelText('Choose Timeline file'), timelineFile({ hello: 'world' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("doesn't look like a Google Timeline export");
    expect(listTrips).not.toHaveBeenCalled();
  });
});
