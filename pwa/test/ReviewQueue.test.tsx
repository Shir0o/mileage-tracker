import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import { SessionExpiredError, listTrips, updateTrip, type Trip } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    updateTrip: vi.fn(),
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
});

describe('ReviewQueue', () => {
  it('defaults to the Unreviewed filter and refetches when switching to All', async () => {
    const user = userEvent.setup();
    const unreviewedTrip = makeTrip({ id: 'trip-unreviewed', start_address: 'Home' });
    const reviewedTrip = makeTrip({
      id: 'trip-reviewed',
      start_address: 'Gym',
      review_status: 'reviewed',
      category: 'personal',
    });

    vi.mocked(listTrips).mockImplementation((params) =>
      Promise.resolve({
        trips: params?.review_status === 'unreviewed' ? [unreviewedTrip] : [reviewedTrip, unreviewedTrip],
        next_cursor: null,
      }),
    );

    render(<ReviewQueue />);

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    expect(listTrips).toHaveBeenCalledWith({ review_status: 'unreviewed' });
    expect(screen.getByRole('button', { name: 'Unreviewed' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByDisplayValue('Gym')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith({});
    expect(screen.getByRole('button', { name: 'Unreviewed' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('confirms a category, edited addresses and purpose, then removes the trip from Unreviewed', async () => {
    const user = userEvent.setup();
    const trip = makeTrip();
    const reviewedTrip = makeTrip({
      id: trip.id,
      category: 'business',
      start_address: '1 Main St',
      end_address: '2 Market St',
      purpose_note: 'Client site visit',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip).mockResolvedValue(reviewedTrip);

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    await user.click(screen.getByRole('button', { name: 'Business' }));
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    const startInput = screen.getByLabelText('Start address');
    await user.clear(startInput);
    await user.type(startInput, '1 Main St');

    const endInput = screen.getByLabelText('End address');
    await user.clear(endInput);
    await user.type(endInput, '2 Market St');

    await user.type(screen.getByLabelText('Purpose note'), 'Client site visit');
    await user.click(screen.getByRole('button', { name: 'Confirm Reviewed' }));

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith(trip.id, {
        category: 'business',
        start_address: '1 Main St',
        end_address: '2 Market St',
        purpose_note: 'Client site visit',
        review_status: 'reviewed',
      }),
    );

    expect(await screen.findByText(/all caught up/i)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('1 Main St')).not.toBeInTheDocument();
  });

  it('shows a session-expired prompt when Cloudflare Access rejects the request', async () => {
    vi.mocked(listTrips).mockRejectedValue(new SessionExpiredError());

    render(<ReviewQueue />);

    expect(await screen.findByRole('heading', { name: /session expired/i })).toBeInTheDocument();
    expect(screen.getByText(/reload the page to sign in again/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
  });
});
