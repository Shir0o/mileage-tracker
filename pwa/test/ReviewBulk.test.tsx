import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import {
  SessionExpiredError,
  batchUpdateTrips,
  listTrips,
  restoreTrips,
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
    fetchTempoStatus: vi.fn().mockResolvedValue({ configured: false }),
    listTempoRecords: vi.fn().mockResolvedValue([]),
    syncTempo: vi.fn(),
    batchUpdateTrips: vi.fn(),
    restoreTrips: vi.fn(),
  };
});

/** Obviously fake fixture data: sequential ids, a made-up vehicle, placeholder places. */
function makeTrip(index: number, overrides: Partial<Trip> = {}): Trip {
  const minute = String(59 - index).padStart(2, '0');
  return {
    id: `fixture-trip-${index}`,
    vehicle_name: 'Fixture Car',
    started_at: `2026-01-15T10:${minute}:00.000Z`,
    ended_at: `2026-01-15T10:${minute}:30.000Z`,
    start_lat: null,
    start_lng: null,
    end_lat: null,
    end_lng: null,
    start_address: 'Place A',
    end_address: 'Place B',
    distance_miles: 1 + index,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-01-15T11:00:00.000Z',
    reviewed_at: null,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

const TRIPS = [1, 2, 3, 4, 5].map((index) => makeTrip(index));

function previousOf(trip: Trip) {
  return {
    id: trip.id,
    category: trip.category,
    purpose_note: trip.purpose_note,
    review_status: trip.review_status,
    reviewed_at: trip.reviewed_at,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTrips).mockResolvedValue({ trips: TRIPS, next_cursor: null });
});

async function enterSelectMode(user: ReturnType<typeof userEvent.setup>) {
  // Wait for the current drive card; the desktop Up next rail has its own h2.
  within(await screen.findByRole('article')).getByRole('heading', { level: 2 });
  await user.click(screen.getByRole('button', { name: 'Select' }));
  return screen.getByRole('list', { name: 'Drives to select' });
}

function rowBox(list: HTMLElement, index: number) {
  return within(list).getAllByRole('checkbox')[index - 1];
}

describe('Review select mode', () => {
  it('swaps the queue for a checkbox list and back', async () => {
    const user = userEvent.setup();
    render(<ReviewQueue />);

    const list = await enterSelectMode(user);
    expect(within(list).getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.getByText('None selected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Business' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('list', { name: 'Drives to select' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
  });

  it('selects all loaded drives and supports shift-click ranges', async () => {
    const user = userEvent.setup();
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    await user.click(screen.getByRole('checkbox', { name: 'Select all loaded' }));
    expect(screen.getByText('5 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Clear all' }));
    expect(screen.getByText('None selected')).toBeInTheDocument();

    await user.click(rowBox(list, 2));
    await user.keyboard('{Shift>}');
    await user.click(rowBox(list, 4));
    await user.keyboard('{/Shift}');
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    expect(rowBox(list, 1)).not.toBeChecked();
    expect(rowBox(list, 3)).toBeChecked();
    expect(rowBox(list, 5)).not.toBeChecked();
  });

  it('applies a category to the selection in one request and can undo it', async () => {
    const user = userEvent.setup();
    const updated = [TRIPS[0], TRIPS[1]].map((trip) => ({ ...trip, category: 'business' as const }));
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated,
      previous: [TRIPS[0], TRIPS[1]].map(previousOf),
    });
    vi.mocked(restoreTrips).mockResolvedValue([TRIPS[0], TRIPS[1]]);

    render(<ReviewQueue />);
    const list = await enterSelectMode(user);
    await user.click(rowBox(list, 1));
    await user.click(rowBox(list, 2));
    await user.click(screen.getByRole('button', { name: 'Business' }));

    expect(batchUpdateTrips).toHaveBeenCalledTimes(1);
    expect(batchUpdateTrips).toHaveBeenCalledWith(
      ['fixture-trip-1', 'fixture-trip-2'],
      { category: 'business' },
    );
    await screen.findByText('Category set to Business');
    expect(within(list).getAllByText(/Business · No note/)).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(restoreTrips).toHaveBeenCalledWith([TRIPS[0], TRIPS[1]].map(previousOf));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument());
    expect(within(list).getAllByText(/No category · No note/)).toHaveLength(5);
  });

  it('applies one purpose note to the selected drives', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: [{ ...TRIPS[2], purpose_note: 'Fixture errand' }],
      previous: [previousOf(TRIPS[2])],
    });
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    const applyNote = screen.getByRole('button', { name: 'Apply note' });
    expect(applyNote).toBeDisabled();
    await user.click(rowBox(list, 3));
    await user.type(screen.getByLabelText('Purpose note for selected drives'), '  Fixture errand ');
    await user.click(applyNote);

    expect(batchUpdateTrips).toHaveBeenCalledWith(['fixture-trip-3'], { purpose_note: 'Fixture errand' });
    expect(await within(list).findByText(/Fixture errand/)).toBeInTheDocument();
  });

  it('blocks Mark reviewed until every selected drive has a category', async () => {
    const user = userEvent.setup();
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    await user.click(rowBox(list, 1));
    await user.click(screen.getByRole('button', { name: 'Mark reviewed' }));
    expect(batchUpdateTrips).not.toHaveBeenCalled();
    expect(screen.getByText('1 drive selected has no category. Set a category first.')).toBeInTheDocument();
  });

  it('moves reviewed drives out of the Unreviewed queue and Undo brings them back', async () => {
    const user = userEvent.setup();
    const categorised = TRIPS.map((trip) => ({ ...trip, category: 'business' as const }));
    vi.mocked(listTrips).mockResolvedValue({ trips: categorised, next_cursor: null });
    const reviewed = categorised.slice(0, 2).map((trip) => ({
      ...trip,
      review_status: 'reviewed' as const,
      reviewed_at: '2026-01-16T00:00:00.000Z',
    }));
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: reviewed,
      previous: categorised.slice(0, 2).map(previousOf),
    });
    vi.mocked(restoreTrips).mockResolvedValue(categorised.slice(0, 2));
    const onToReviewChange = vi.fn();

    render(<ReviewQueue onToReviewChange={onToReviewChange} />);
    const list = await enterSelectMode(user);
    await waitFor(() => expect(onToReviewChange).toHaveBeenLastCalledWith('5'));

    await user.click(rowBox(list, 1));
    await user.click(rowBox(list, 2));
    await user.click(screen.getByRole('button', { name: 'Mark reviewed' }));
    await screen.findByText('Marked reviewed');
    await waitFor(() => expect(onToReviewChange).toHaveBeenLastCalledWith('3'));
    expect(within(list).getAllByText('Reviewed')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(onToReviewChange).toHaveBeenLastCalledWith('5'));
  });

  it('reports a failed update without changing the list, and keeps the selection', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockRejectedValue(new Error('Request failed (500)'));
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    await user.click(rowBox(list, 1));
    await user.click(screen.getByRole('button', { name: 'Personal' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't update these drives. Nothing was changed, so try again.",
    );
    expect(rowBox(list, 1)).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('shows the session-expired state when Access rejects the update', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockRejectedValue(new SessionExpiredError());
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    await user.click(rowBox(list, 1));
    await user.click(screen.getByRole('button', { name: 'Personal' }));
    expect(await screen.findByText('Session expired')).toBeInTheDocument();
  });

  it('clears the selection when the filter changes', async () => {
    const user = userEvent.setup();
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);
    await user.click(rowBox(list, 1));
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All' }));
    await screen.findAllByRole('article');
    expect(screen.queryByRole('list', { name: 'Drives to select' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByText('None selected')).toBeInTheDocument();
  });

  it('keeps paging: older drives load into the same selectable list', async () => {
    const user = userEvent.setup();
    const older = [6, 7].map((index) => makeTrip(index));
    vi.mocked(listTrips)
      .mockResolvedValueOnce({ trips: TRIPS, next_cursor: 'cursor-2' })
      .mockResolvedValueOnce({ trips: older, next_cursor: null });
    render(<ReviewQueue />);
    const list = await enterSelectMode(user);

    await user.click(rowBox(list, 1));
    await user.click(screen.getByRole('button', { name: 'Load older drives' }));

    await waitFor(() => expect(within(list).getAllByRole('checkbox')).toHaveLength(7));
    expect(listTrips).toHaveBeenLastCalledWith({
      review_status: 'unreviewed',
      limit: 200,
      cursor: 'cursor-2',
    });
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load older drives' })).not.toBeInTheDocument();
  });
});
