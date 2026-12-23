import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import PlacesProvider from '../src/PlacesProvider';
import { formatDay, formatTime } from '../src/components/reviewFormat';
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

/** The big figure on the drive card (the rail repeats totals). */
function cardFigure() {
  return document.querySelector('.drive-card .drive-card__figure')?.textContent;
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

/** Waits for the outing timeline with saved-place names in it (places load after the drives). */
async function findOutingList() {
  await screen.findByRole('checkbox', { name: /Northgate to Harbor Supply/ });
  return screen.getByRole('list', { name: 'Stops and drives' });
}

describe('Review outing card', () => {
  it('takes over the drive card with the span, the total and a stop timeline', async () => {
    renderQueue();
    const list = await findOutingList();

    expect(screen.getByRole('heading', { level: 2, name: `${formatDay(A.started_at)} · ${formatTime(A.started_at)} – ${formatTime(C.ended_at!)}` })).toBeInTheDocument();
    expect(screen.getByText('Outing · 3 drives')).toBeInTheDocument();
    expect(cardFigure()).toBe('12.7');
    expect(
      screen.getByText("You left home and came back, so these drives are grouped. Untick any that don't belong."),
    ).toBeInTheDocument();
    // The route block (and its address fields) gives way to the timeline.
    expect(screen.queryByLabelText('Start address')).not.toBeInTheDocument();

    // Home, drive, Northgate, drive, Harbor Supply, drive, Home.
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(7);
    expect(items[0]).toHaveTextContent(`Home`);
    expect(items[0]).toHaveTextContent(`left ${formatTime(A.started_at)}`);
    expect(items[2]).toHaveTextContent('Stop 1: Northgate');
    expect(items[2]).toHaveTextContent('Northgate Ave');
    expect(items[2]).toHaveTextContent(formatTime(A.ended_at!));
    expect(items[4]).toHaveTextContent('Stop 2: Harbor Supply');
    expect(items[6]).toHaveTextContent('Home');
    expect(items[6]).toHaveTextContent(formatTime(C.ended_at!));

    const boxes = within(list).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(within(items[1]!).getByRole('checkbox', { name: `${formatTime(A.started_at)} drive, Home to Northgate, 5.0 mi` })).toBeChecked();
    expect(within(items[3]!).getByRole('checkbox', { name: /Northgate to Harbor Supply, 3\.5 mi/ })).toBeChecked();
    const current = within(items[5]!).getByRole('checkbox', { name: /drive · this one, Harbor Supply to Home, 4\.2 mi/ });
    expect(current).toBeChecked();
    expect(current).toBeDisabled();
  });

  it('is absent for a drive that is alone', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [D], next_cursor: null });
    renderQueue();
    await screen.findByDisplayValue('Elsewhere Lane');
    expect(screen.queryByRole('list', { name: 'Stops and drives' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Part of an outing/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm & next' })).toBeInTheDocument();
  });

  it('uses short street names and a neutral line when no home is known', async () => {
    vi.mocked(listPlaces).mockResolvedValue([]);
    const first = { ...A, start_address: '815 N Bristol St, Santa Ana, CA 92703, USA', end_address: '12 Pine Rd, Tustin, CA 92780, USA' };
    const second = { ...B, start_address: '12 Pine Rd, Tustin, CA 92780, USA', end_address: '900 Harbor Blvd, Costa Mesa, CA 92627, USA' };
    vi.mocked(listTrips).mockResolvedValue({ trips: [second, first], next_cursor: null });
    renderQueue();

    const list = await screen.findByRole('list', { name: 'Stops and drives' });
    expect(
      screen.getByText("These drives ran back to back, so they're grouped. Untick any that don't belong."),
    ).toBeInTheDocument();
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(within(items[0]!).getByText('815 N Bristol St')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Santa Ana')).toBeInTheDocument();
    expect(items[2]).toHaveTextContent('Stop 1: 12 Pine Rd');
    expect(within(items[2]!).getByText('Tustin')).toBeInTheDocument();

    const rail = screen.getByRole('complementary', { name: 'Up next' });
    expect(rail).toHaveTextContent('815 N Bristol St → 12 Pine Rd → 900 Harbor Blvd');
  });

  it('confirms every ticked drive in one request and advances past them', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    renderQueue();
    await findOutingList();

    expect(screen.getByText('These drives were…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.type(screen.getByLabelText('Purpose note'), 'Supplier run');
    expect(
      screen.getByText('Each ticked drive gets this category and note, and keeps its own times and miles.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm 3 drives · Business' }));

    expect(batchUpdateTrips).toHaveBeenCalledTimes(1);
    expect(batchUpdateTrips).toHaveBeenCalledWith(['trip-a', 'trip-b', 'trip-c'], {
      category: 'business',
      purpose_note: 'Supplier run',
      review_status: 'reviewed',
    });
    expect(updateTrip).not.toHaveBeenCalled();
    expect(await screen.findByDisplayValue('Elsewhere Lane')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Stops and drives' })).not.toBeInTheDocument();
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
    await findOutingList();

    // Unticked down to itself, the drive is a normal card with its address and distance fields.
    await user.click(screen.getByRole('checkbox', { name: /Northgate to Harbor Supply/ }));
    await user.click(screen.getByRole('checkbox', { name: /Home to Northgate/ }));
    await user.click(screen.getByRole('button', { name: /edit addresses/ }));
    const distance = screen.getByLabelText('Distance (mi)');
    await user.clear(distance);
    await user.type(distance, '6.5');

    // Back to the outing: the edited miles count toward the total.
    await user.click(screen.getByRole('button', { name: 'Review together' }));
    expect(screen.getByRole('checkbox', { name: /this one, Harbor Supply to Home, 6\.5 mi/ })).toBeInTheDocument();
    expect(cardFigure()).toBe('15.0');

    await user.click(screen.getByRole('button', { name: 'Business' }));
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
    await findOutingList();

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
    await findOutingList();

    expect(screen.getByText('No category yet. Choose one to confirm these drives.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Confirm 3 drives/ }));
    expect(batchUpdateTrips).not.toHaveBeenCalled();
  });

  it('counts only the ticked drives, and falls back to the single drive card when none are left', async () => {
    const user = userEvent.setup();
    vi.mocked(updateTrip).mockResolvedValue({ ...C, category: 'business', review_status: 'reviewed' });
    renderQueue();
    await findOutingList();
    await user.click(screen.getByRole('button', { name: 'Business' }));

    await user.click(screen.getByRole('checkbox', { name: /Northgate to Harbor Supply/ }));
    expect(screen.getByRole('button', { name: 'Confirm 2 drives · Business' })).toBeInTheDocument();
    expect(screen.getByText('Outing · 2 drives')).toBeInTheDocument();
    expect(cardFigure()).toBe('9.2');
    // The unticked drive stays in the timeline so it can be ticked again.
    expect(screen.getByRole('checkbox', { name: /Northgate to Harbor Supply/ })).not.toBeChecked();

    await user.click(screen.getByRole('checkbox', { name: /Home to Northgate/ }));
    expect(screen.queryByRole('list', { name: 'Stops and drives' })).not.toBeInTheDocument();
    expect(screen.getByText('This drive was…')).toBeInTheDocument();
    expect(screen.getByText('Part of an outing of 3 drives.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Harbor Rd')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm & next' }));

    expect(batchUpdateTrips).not.toHaveBeenCalled();
    expect(updateTrip).toHaveBeenCalledTimes(1);
    expect(updateTrip).toHaveBeenCalledWith('trip-c', expect.objectContaining({ category: 'business' }));
  });

  it('starts a GPS blip unticked, muted and without a stop of its own', async () => {
    const user = userEvent.setup();
    const blip = makeTrip('trip-blip', HARBOR, HARBOR, {
      started_at: '2026-01-15T16:15:00.000Z',
      ended_at: '2026-01-15T16:16:00.000Z',
      start_address: 'Harbor Rd',
      end_address: 'Harbor Rd',
      distance_miles: 0.04,
    });
    vi.mocked(listTrips).mockResolvedValue({ trips: [C, blip, B, A, D], next_cursor: null });
    renderQueue();
    const list = await findOutingList();

    // Home, A, Northgate, B, Harbor Supply, blip, C, Home.
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
    const blipBox = screen.getByRole('checkbox', { name: `${formatTime(blip.started_at)} · 0.0 mi GPS blip, Harbor Supply to Harbor Supply` });
    expect(blipBox).not.toBeChecked();
    expect(screen.getByText('Outing · 3 drives')).toBeInTheDocument();
    expect(cardFigure()).toBe('12.7');

    await user.click(screen.getByRole('button', { name: 'Business' }));
    expect(screen.getByRole('button', { name: 'Confirm 3 drives · Business' })).toBeInTheDocument();
    await user.click(blipBox);
    expect(blipBox).toBeChecked();
    expect(screen.getByRole('button', { name: 'Confirm 4 drives · Business' })).toBeInTheDocument();
  });

  it('ends an outing when a drive arrives home', async () => {
    const after = makeTrip('trip-after', HOME, NORTHGATE, {
      started_at: '2026-01-15T17:20:00.000Z',
      ended_at: '2026-01-15T17:40:00.000Z',
      start_address: 'Home St',
      end_address: 'Northgate Ave',
      distance_miles: 5,
    });
    vi.mocked(listTrips).mockResolvedValue({ trips: [after, C, B, A, D], next_cursor: null });
    renderQueue();

    // Once the saved Home loads, the drive that leaves home again stands alone.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm & next' })).toBeInTheDocument());
    expect(screen.queryByRole('list', { name: 'Stops and drives' })).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('Northgate Ave')).toBeInTheDocument();
    const rail = screen.getByRole('complementary', { name: 'Up next' });
    const items = within(within(rail).getByRole('list')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveTextContent(/outing of 3/);
    expect(items[1]).toHaveTextContent('Home → Northgate → Harbor Supply → Home');
  });

  it('undo puts every drive of the outing back', async () => {
    const user = userEvent.setup();
    vi.mocked(batchUpdateTrips).mockResolvedValue({
      updated: confirmedCopies([A, B, C]),
      previous: [A, B, C].map(previousOf),
    });
    vi.mocked(restoreTrips).mockResolvedValue([A, B, C]);
    renderQueue();
    await findOutingList();
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: 'Confirm 3 drives · Business' }));
    await screen.findByDisplayValue('Elsewhere Lane');

    await user.click(screen.getByRole('button', { name: /^Undo review/ }));

    expect(restoreTrips).toHaveBeenCalledTimes(1);
    expect(restoreTrips).toHaveBeenCalledWith([A, B, C].map(previousOf));
    // The outing is back, starting with its first drive.
    expect(
      await screen.findByRole('checkbox', { name: /this one, Home to Northgate/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Stops and drives' })).toBeInTheDocument();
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
    await findOutingList();
    // The first drive ends at Home, which is never offered as a note.
    expect(screen.queryByRole('group', { name: 'Recent purpose notes' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Northgate to Harbor Supply/ }));
    await user.click(screen.getByRole('checkbox', { name: /Home to Northgate/ }));
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.type(screen.getByLabelText('Purpose note'), 'Supplier run');
    await user.click(screen.getByRole('button', { name: 'Confirm & next' }));

    await screen.findByDisplayValue('Northgate Ave');
    const recent = screen.getByRole('group', { name: 'Recent purpose notes' });
    // The previous drive's note is the "Same as last drive" chip, not repeated beside it;
    // the other chip is the saved place this drive ends at.
    expect(within(recent).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Harbor Supply (the place this drive ends at)',
      'Same as last drive',
    ]);
    await user.click(within(recent).getByRole('button', { name: 'Same as last drive' }));
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Supplier run');
    await user.click(within(recent).getByRole('button', { name: /^Harbor Supply/ }));
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Harbor Supply');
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
    expect(await screen.findByRole('checkbox', { name: /this one, Home to Northgate/ })).toBeInTheDocument();
  });

  it('shows the rail when the only row left is one collapsed outing', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [C, B, A], next_cursor: null });
    renderQueue();
    await findOutingList();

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
