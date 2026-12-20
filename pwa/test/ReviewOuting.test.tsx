import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import PlacesProvider from '../src/PlacesProvider';
import {
  batchUpdateTrips,
  listPlaces,
  listTrips,
  restoreTrips,
  updateTrip,
  type Place,
  type Trip,
} from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    updateTrip: vi.fn(),
    deleteTrip: vi.fn(),
    listPlaces: vi.fn(),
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

const HOME = { lat: 47.6062, lng: -122.3321 };
const NORTHGATE = { lat: 47.7, lng: -122.33 };
const HARBOR = { lat: 47.58, lng: -122.35 };
const ELSEWHERE = { lat: 47.3, lng: -122.1 };

function makePlace(id: string, name: string, at: { lat: number; lng: number }): Place {
  return {
    id,
    name,
    lat: at.lat,
    lng: at.lng,
    radius_m: 150,
    address: null,
    suggested_category: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function makeTrip(
  id: string,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  overrides: Partial<Trip>,
): Trip {
  return {
    id,
    vehicle_name: 'Fixture Car',
    started_at: '2026-01-15T15:00:00.000Z',
    ended_at: '2026-01-15T15:20:00.000Z',
    start_lat: from.lat,
    start_lng: from.lng,
    end_lat: to.lat,
    end_lng: to.lng,
    start_address: null,
    end_address: null,
    distance_miles: 1,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    distance_source: 'gps_measured',
    trigger_source: 'cdm_bt',
    captured_at: '2026-01-15T18:00:00.000Z',
    reviewed_at: null,
    gap_dismissed_reason: null,
    gap_dismissed_prev_trip_id: null,
    ...overrides,
  };
}

// One outing (Home → Northgate → Harbor Supply → Home), then a lone drive on another day.
const A = makeTrip('trip-a', HOME, NORTHGATE, {
  started_at: '2026-01-15T15:00:00.000Z',
  ended_at: '2026-01-15T15:20:00.000Z',
  start_address: 'Home St',
  end_address: 'Northgate Ave',
  distance_miles: 5,
});
const B = makeTrip('trip-b', NORTHGATE, HARBOR, {
  started_at: '2026-01-15T15:40:00.000Z',
  ended_at: '2026-01-15T16:10:00.000Z',
  start_address: 'Northgate Ave',
  end_address: 'Harbor Rd',
  distance_miles: 3.5,
});
const C = makeTrip('trip-c', HARBOR, HOME, {
  started_at: '2026-01-15T16:30:00.000Z',
  ended_at: '2026-01-15T17:00:00.000Z',
  start_address: 'Harbor Rd',
  end_address: 'Home St',
  distance_miles: 4.2,
});
const D = makeTrip('trip-d', ELSEWHERE, ELSEWHERE, {
  started_at: '2026-01-14T15:00:00.000Z',
  ended_at: '2026-01-14T15:30:00.000Z',
  start_address: 'Elsewhere Way',
  end_address: 'Elsewhere Lane',
  distance_miles: 2,
});
// The API returns newest first.
const QUEUE = [C, B, A, D];

function previousOf(trip: Trip) {
  return {
    id: trip.id,
    category: trip.category,
    purpose_note: trip.purpose_note,
    review_status: trip.review_status,
    reviewed_at: trip.reviewed_at,
  };
}

function renderQueue() {
  return render(
    <PlacesProvider>
      <ReviewQueue />
    </PlacesProvider>,
  );
}

function confirmedCopies(trips: Trip[]): Trip[] {
  return trips.map((trip) => ({
    ...trip,
    category: 'business' as const,
    purpose_note: 'Supplier run',
    review_status: 'reviewed' as const,
    reviewed_at: '2026-01-16T09:00:00.000Z',
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTrips).mockResolvedValue({ trips: QUEUE, next_cursor: null });
  vi.mocked(listPlaces).mockResolvedValue([
    makePlace('p1', 'Home', HOME),
    makePlace('p2', 'Northgate', NORTHGATE),
    makePlace('p3', 'Harbor Supply', HARBOR),
  ]);
});

describe('Review outing box', () => {
  it('shows the outing the current drive belongs to', async () => {
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    const box = screen.getByRole('region', { name: /Looks like one outing/ });
    expect(within(box).getByText('Looks like one outing: 3 drives, 12.7 mi')).toBeInTheDocument();
    expect(box).toHaveTextContent(/Left .*, back .*\. The category and note apply to each drive you tick\./);

    const boxes = within(box).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(within(box).getByRole('checkbox', { name: /Home → Northgate · 5\.0 mi/ })).toBeChecked();
    expect(within(box).getByRole('checkbox', { name: /Northgate → Harbor Supply · 3\.5 mi/ })).toBeChecked();
    const current = within(box).getByRole('checkbox', { name: /Harbor Supply → Home · 4\.2 mi/ });
    expect(current).toBeChecked();
    expect(current).toBeDisabled();
  });

  it('is absent for a drive that is alone', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [D], next_cursor: null });
    renderQueue();
    await screen.findByDisplayValue('Elsewhere Lane');
    expect(screen.queryByRole('region', { name: /Looks like one outing/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm & next' })).toBeInTheDocument();
  });

  it('confirms every ticked drive in one request and advances past them', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.type(screen.getByLabelText('Purpose note'), 'Supplier run');
    expect(screen.getByText('Each drive keeps its own times and miles. Undo puts all 3 back.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm 3 drives · Business' }));

    expect(batchUpdateTrips).toHaveBeenCalledTimes(1);
    expect(batchUpdateTrips).toHaveBeenCalledWith(['trip-a', 'trip-b', 'trip-c'], {
      category: 'business',
      purpose_note: 'Supplier run',
      review_status: 'reviewed',
    });
    expect(updateTrip).not.toHaveBeenCalled();
    expect(await screen.findByDisplayValue('Elsewhere Lane')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Looks like one outing/ })).not.toBeInTheDocument();
    expect(screen.getByText(/3 drives · 12\.7 mi/)).toBeInTheDocument();
  });

  it('saves edits to the current drive first, and sends no batch if that fails', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip).mockRejectedValueOnce(new Error('boom'));
    vi.mocked(updateTrip).mockResolvedValue({ ...C, distance_miles: 6.5 });
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    await user.click(screen.getByRole('button', { name: 'Business' }));
    // The address fields are collapsed once a drive's route is known.
    await user.click(screen.getByRole('button', { name: /edit addresses/ }));
    const distance = screen.getByLabelText('Distance (mi)');
    await user.clear(distance);
    await user.type(distance, '6.5');

    await user.click(screen.getByRole('button', { name: 'Confirm 3 drives · Business' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save this drive/);
    expect(batchUpdateTrips).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Try confirming again' }));
    await waitFor(() => expect(batchUpdateTrips).toHaveBeenCalledTimes(1));
    expect(updateTrip).toHaveBeenCalledTimes(2);
    expect(updateTrip).toHaveBeenLastCalledWith('trip-c', { distance_miles: 6.5 });
    expect(batchUpdateTrips).toHaveBeenCalledWith(
      ['trip-a', 'trip-b', 'trip-c'],
      expect.objectContaining({ category: 'business' }),
    );
  });

  it('confirms with Enter like the button does', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    await user.keyboard('b{Enter}');
    await waitFor(() => expect(batchUpdateTrips).toHaveBeenCalledTimes(1));
    expect(batchUpdateTrips).toHaveBeenCalledWith(
      ['trip-a', 'trip-b', 'trip-c'],
      expect.objectContaining({ category: 'business', purpose_note: null }),
    );
  });

  it('stays blocked until a category is chosen', async () => {
    const user = userEvent.setup();
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    await user.click(screen.getByRole('button', { name: /^Confirm 3 drives/ }));
    expect(batchUpdateTrips).not.toHaveBeenCalled();
  });

  it('counts only the ticked drives, and falls back to a single confirm when none are left', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip).mockResolvedValue({ ...C, category: 'business', review_status: 'reviewed' });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');
    await user.click(screen.getByRole('button', { name: 'Business' }));

    await user.click(screen.getByRole('checkbox', { name: /Northgate → Harbor Supply/ }));
    expect(screen.getByRole('button', { name: 'Confirm 2 drives · Business' })).toBeInTheDocument();
    expect(screen.getByText(/Undo puts all 2 back/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Home → Northgate/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm & next' }));

    expect(batchUpdateTrips).not.toHaveBeenCalled();
    expect(updateTrip).toHaveBeenCalledTimes(1);
    expect(updateTrip).toHaveBeenCalledWith('trip-c', expect.objectContaining({ category: 'business' }));
  });

  it('undo puts every drive of the outing back', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    vi.mocked(restoreTrips).mockResolvedValue([A, B, C]);
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: 'Confirm 3 drives · Business' }));
    await screen.findByDisplayValue('Elsewhere Lane');

    await user.click(screen.getByRole('button', { name: /^Undo review/ }));

    expect(restoreTrips).toHaveBeenCalledTimes(1);
    expect(restoreTrips).toHaveBeenCalledWith([A, B, C].map(previousOf));
    // The outing is back, starting with its first drive.
    expect(await screen.findByDisplayValue('Home St')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Looks like one outing/ })).toBeInTheDocument();
  });
});

describe('Review recent notes', () => {
  it('offers the last confirmed note and fills the draft when tapped', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip).mockResolvedValue({
      ...C,
      category: 'business',
      purpose_note: 'Supplier run',
      review_status: 'reviewed',
    });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');
    expect(screen.queryByRole('group', { name: 'Recent purpose notes' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Northgate → Harbor Supply/ }));
    await user.click(screen.getByRole('checkbox', { name: /Home → Northgate/ }));
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.type(screen.getByLabelText('Purpose note'), 'Supplier run');
    await user.click(screen.getByRole('button', { name: 'Confirm & next' }));

    await screen.findByDisplayValue('Northgate Ave');
    const recent = screen.getByRole('group', { name: 'Recent purpose notes' });
    // The previous drive's note is the "Same as last drive" chip, not repeated beside it.
    expect(within(recent).getAllByRole('button')).toHaveLength(1);
    await user.click(within(recent).getByRole('button', { name: 'Same as last drive' }));
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Supplier run');
  });
});

describe('Review Up next rail with outings', () => {
  it('collapses an outing into one row and selects its first drive', async () => {
    const user = userEvent.setup();
    const later = makeTrip('trip-e', ELSEWHERE, ELSEWHERE, {
      started_at: '2026-01-17T15:00:00.000Z',
      ended_at: '2026-01-17T15:30:00.000Z',
      start_address: 'Later Way',
      end_address: 'Later Lane',
      distance_miles: 2,
    });
    vi.mocked(listTrips).mockResolvedValue({ trips: [later, C, B, A], next_cursor: null });
    renderQueue();
    await screen.findByDisplayValue('Later Lane');

    const rail = screen.getByRole('complementary', { name: 'Up next' });
    const items = within(within(rail).getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole('button')).toHaveAttribute('aria-current', 'true');
    expect(items[1]).toHaveTextContent(/outing of 3/);
    expect(items[1]).toHaveTextContent('Home → Northgate → Harbor Supply → Home');
    expect(items[1]).toHaveTextContent('12.7');

    await user.click(within(items[1]!).getByRole('button'));
    // The outing's first drive (Home → Northgate) is on screen.
    expect(await screen.findByDisplayValue('Home St')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /Looks like one outing/ })).toBeInTheDocument();
  });

  it('shows the rail when the only row left is one collapsed outing', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [C, B, A], next_cursor: null });
    renderQueue();
    await screen.findByDisplayValue('Harbor Rd');

    const rail = screen.getByRole('complementary', { name: 'Up next' });
    const items = within(within(rail).getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(/outing of 3/);
    expect(within(items[0]!).getByRole('button')).toHaveAttribute('aria-current', 'true');
  });

  it('keeps single rows as before when nothing is an outing', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [D, { ...D, id: 'trip-d2', started_at: '2026-01-10T15:00:00.000Z', ended_at: '2026-01-10T15:30:00.000Z' }], next_cursor: null });
    renderQueue();
    await screen.findByDisplayValue('Elsewhere Lane');
    const rail = screen.getByRole('complementary', { name: 'Up next' });
    expect(within(rail).getAllByRole('listitem')).toHaveLength(2);
    expect(rail).not.toHaveTextContent(/outing of/);
  });
});
