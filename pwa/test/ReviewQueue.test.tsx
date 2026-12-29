import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import {
  SessionExpiredError,
  deleteTrip,
  listTrips,
  updateTrip,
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

/** Mocks both filters: the Unreviewed queue and the All list. */
function mockFilters(unreviewed: Trip[], all: Trip[]) {
  vi.mocked(listTrips).mockImplementation((params) =>
    Promise.resolve({
      trips: params?.review_status === 'unreviewed' ? unreviewed : all,
      next_cursor: null,
    }),
  );
}

function confirmButton() {
  return screen.getByRole('button', { name: /^(Confirm & next|Try confirming again|Saving…)$/ });
}

describe('ReviewQueue', () => {
  it('asks for a full page and refetches when switching to All', async () => {
    const user = userEvent.setup();
    const unreviewedTrip = makeTrip({ id: 'trip-unreviewed', start_address: 'Home' });
    const reviewedTrip = makeTrip({
      id: 'trip-reviewed',
      start_address: 'Gym',
      review_status: 'reviewed',
      category: 'personal',
    });

    mockFilters([unreviewedTrip], [reviewedTrip, unreviewedTrip]);

    render(<ReviewQueue />);

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    expect(listTrips).toHaveBeenCalledWith({ review_status: 'unreviewed', limit: 200 });
    expect(screen.getByRole('heading', { level: 1, name: 'Review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unreviewed' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByDisplayValue('Gym')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(listTrips).toHaveBeenLastCalledWith({ limit: 200 });
    expect(screen.getByRole('button', { name: 'Unreviewed' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows one drive at a time with its position and a progress strip', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [
        makeTrip({ id: 'trip-1', distance_miles: 12.4 }),
        makeTrip({ id: 'trip-2', start_address: 'Depot', distance_miles: 3.1 }),
      ],
      next_cursor: null,
    });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.queryByDisplayValue('Depot')).not.toBeInTheDocument();

    const card = screen.getByRole('article');
    expect(card).toHaveAccessibleName(/Blue Subaru · 30 min/);
    expect(within(card).getByText('12.4')).toBeInTheDocument();

    const summary = document.querySelector('.review__summary');
    expect(summary).toHaveTextContent('Drive 1 of 2 · 15.5 mi left, 0 reviewed this visit');

    const strip = document.querySelector('.review-progress');
    expect(strip).toHaveAttribute('aria-hidden', 'true');
    const segments = strip?.querySelectorAll('.review-progress__seg') ?? [];
    expect(segments).toHaveLength(2);
    expect(segments[0]).toHaveClass('review-progress__seg--current');
    expect(segments[1]).not.toHaveClass('review-progress__seg--current');
  });

  it('falls back to one continuous progress bar for a long queue', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: Array.from({ length: 25 }, (_, index) => makeTrip({ id: `trip-${index}` })),
      next_cursor: null,
    });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    expect(document.querySelector('.review-progress--bar')).toBeInTheDocument();
    expect(document.querySelectorAll('.review-progress__seg')).toHaveLength(0);
    expect(document.querySelector('.review__summary')).toHaveTextContent('1 of 25');
  });

  it('confirms a category, edited addresses and purpose, then shows the caught-up state', async () => {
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

    // The route rests as a summary when the capture already has both ends;
    // tapping it opens the real fields.
    await user.click(screen.getByRole('button', { name: /edit addresses/i }));

    await user.click(screen.getByRole('button', { name: 'Business' }));
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('Purpose note')).toHaveAttribute(
      'placeholder',
      'Who or what was it for?',
    );

    const startInput = screen.getByLabelText('Start address');
    await user.clear(startInput);
    await user.type(startInput, '1 Main St');

    const endInput = screen.getByLabelText('End address');
    await user.clear(endInput);
    await user.type(endInput, '2 Market St');

    await user.type(screen.getByLabelText('Purpose note'), 'Client site visit');
    await user.click(confirmButton());

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith(trip.id, {
        category: 'business',
        start_address: '1 Main St',
        end_address: '2 Market St',
        purpose_note: 'Client site visit',
        review_status: 'reviewed',
      }),
    );

    const done = await screen.findByRole('heading', { name: 'All caught up' });
    expect(done).toHaveFocus();
    expect(screen.getByText(/1 drive reviewed, 12\.4 mi\./)).toBeInTheDocument();
    expect(screen.getByText(/reviewed drives stay under all/i)).toBeInTheDocument();
    expect(document.querySelector('.review__summary')).toHaveTextContent('1 of 1 · done');
    expect(document.getElementById('category-defs')).toBeNull();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'Just reviewed' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByRole('listitem')).toHaveTextContent(/Business · 12\.4 mi/);
  });

  it('blocks confirm until the drive has a category', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const confirm = confirmButton();
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).toHaveAccessibleDescription(/choose one to confirm/i);
    expect(screen.getByText(/no category yet/i)).toBeInTheDocument();

    await user.click(confirm);
    expect(updateTrip).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Commute' }));

    expect(confirmButton()).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByText(/no category yet/i)).not.toBeInTheDocument();
  });

  it('confirm moves to the next drive, focuses it and announces what is left', async () => {
    const user = userEvent.setup();
    const first = makeTrip({ id: 'trip-1' });
    const second = makeTrip({
      id: 'trip-2',
      start_address: 'Depot',
      started_at: '2026-11-25T17:05:00.000Z',
    });

    vi.mocked(listTrips).mockResolvedValue({ trips: [first, second], next_cursor: null });
    vi.mocked(updateTrip).mockResolvedValue({
      ...first,
      category: 'business',
      review_status: 'reviewed',
    });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(confirmButton());

    expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(within(screen.getByRole('article')).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/drive reviewed/i);
    expect(screen.getByRole('status')).toHaveTextContent(/1 drive left/i);
    expect(document.querySelector('.review__summary')).toHaveTextContent(
      'Drive 2 of 2 · 12.4 mi left, 1 reviewed this visit',
    );

    const segments = document.querySelectorAll('.review-progress__seg');
    expect(segments[0]).toHaveClass('review-progress__seg--done');
    expect(segments[1]).toHaveClass('review-progress__seg--current');

    // The new drive starts with no category chosen.
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // The confirmed drive stays one tap from Undo while the queue goes on.
    expect(screen.getByRole('button', { name: /Undo review/ })).toBeInTheDocument();
  });

  it('skips to the next drive without saving and keeps the skipped draft', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip({ id: 'trip-1' }), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
      next_cursor: null,
    });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.type(screen.getByLabelText('Purpose note'), 'Site survey');
    await user.click(screen.getByRole('button', { name: 'Personal' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));

    expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    expect(updateTrip).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Purpose note')).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent(/skipped/i);
    expect(document.querySelector('.review__summary')).toHaveTextContent('2 of 2');

    // Past the end, the queue comes round to the skipped drive, draft intact.
    await user.click(screen.getByRole('button', { name: 'Skip' }));

    expect(await screen.findByDisplayValue('Site survey')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Personal' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(updateTrip).not.toHaveBeenCalled();
  });

  it('describes the categories on the choice and states the glossary once', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const group = screen.getByRole('group', { name: 'This drive was…' });
    expect(group).toHaveAccessibleDescription(
      /business — a drive for a client, job site, or work errand\./i,
    );
    expect(group).toHaveAccessibleDescription(/commute — your regular trip to your usual workplace\./i);
    expect(group).toHaveAccessibleDescription(/personal — any other drive\./i);
    expect(within(group).getAllByRole('button')).toHaveLength(3);
    expect(document.querySelectorAll('#category-defs')).toHaveLength(1);
  });

  it('opens the category glossary without shifting the drive controls', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const trigger = screen.getByRole('button', { name: /what counts as business/i });
    const panel = document.getElementById('category-defs');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();
    expect(document.querySelector('.review-glossary details')).toBeNull();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();

    await user.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
    expect(panel).not.toBeVisible();

    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Business' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('states the category glossary once for the whole All list', async () => {
    const user = userEvent.setup();
    const first = makeTrip({ id: 'trip-1' });
    const second = makeTrip({ id: 'trip-2', start_address: 'Depot' });

    mockFilters([first, second], [first, second]);

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'All' }));
    await screen.findByDisplayValue('Depot');

    const definitions = document.querySelectorAll('#category-defs');
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toHaveTextContent(/business — a drive for a client, job site/i);
    expect(definitions[0]).toHaveTextContent(/personal — any other drive\./i);

    const groups = screen.getAllByRole('group', { name: 'Category' });
    expect(groups).toHaveLength(2);

    for (const group of groups) {
      expect(group).toHaveAttribute('aria-describedby', 'category-defs');
      expect(group).toHaveAccessibleDescription(/commute — your regular trip/i);
    }
  });

  it('names the failed operation instead of printing an HTTP status', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockRejectedValueOnce(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    expect(
      await screen.findByText("Couldn't load your drives. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();

    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
  });

  it('says the save failed and keeps the typed draft', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    vi.mocked(updateTrip).mockRejectedValue(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.type(screen.getByLabelText('Purpose note'), 'Client site visit');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(confirmButton());

    expect(
      await screen.findByText("Couldn't save this drive. Your edits are still here, so try again."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Client site visit');
    expect(screen.getByRole('button', { name: 'Try confirming again' })).toHaveAccessibleDescription(
      /couldn't save this drive/i,
    );
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();
  });

  it('loads the next page before the queue runs out', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips)
      .mockResolvedValueOnce({
        trips: [makeTrip({ id: 'trip-1' }), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
        next_cursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        trips: [makeTrip({ id: 'trip-3', start_address: 'Yard' })],
        next_cursor: null,
      });

    render(<ReviewQueue />);

    await user.type(await screen.findByLabelText('Purpose note'), 'Site survey');

    await waitFor(() =>
      expect(listTrips).toHaveBeenLastCalledWith({
        review_status: 'unreviewed',
        limit: 200,
        cursor: 'cursor-2',
      }),
    );
    await waitFor(() =>
      expect(document.querySelector('.review__summary')).toHaveTextContent('1 of 3'),
    );
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Site survey');
    expect(listTrips).toHaveBeenCalledTimes(2);
  });

  it('loads older drives under All and appends them without losing drafts', async () => {
    const user = userEvent.setup();
    const first = makeTrip({ id: 'trip-1', review_status: 'reviewed', category: 'business' });
    const older = makeTrip({ id: 'trip-2', start_address: 'Depot' });

    vi.mocked(listTrips)
      .mockResolvedValueOnce({ trips: [], next_cursor: null })
      .mockResolvedValueOnce({ trips: [first], next_cursor: 'cursor-2' })
      .mockResolvedValueOnce({ trips: [older], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByRole('heading', { name: 'All caught up' });
    await user.click(screen.getByRole('button', { name: 'All' }));

    await user.type(await screen.findByLabelText('Purpose note'), 'Site survey');
    await user.click(screen.getByRole('button', { name: 'Load older drives' }));

    expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Site survey')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith({ limit: 200, cursor: 'cursor-2' });
    expect(
      screen.queryByRole('button', { name: 'Load older drives' }),
    ).not.toBeInTheDocument();
  });

  it('does not claim the queue is clear while older drives remain', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips)
      .mockResolvedValueOnce({ trips: [], next_cursor: 'cursor-2' })
      .mockRejectedValueOnce(new Error('Request failed (500)'))
      .mockResolvedValueOnce({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    expect(
      await screen.findByText("Couldn't load older drives. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();
  });

  it('marks a reviewed drive unreviewed from the All filter', async () => {
    const user = userEvent.setup();
    const reviewed = makeTrip({
      id: 'trip-reviewed',
      category: 'business',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    mockFilters([], [reviewed]);
    vi.mocked(updateTrip).mockResolvedValue({
      ...reviewed,
      review_status: 'unreviewed',
      reviewed_at: null,
    });

    render(<ReviewQueue />);

    await screen.findByText(/all caught up/i);
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.click(await screen.findByRole('button', { name: /Mark unreviewed/ }));

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith('trip-reviewed', {
        review_status: 'unreviewed',
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /Mark unreviewed/ }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Unreviewed', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/marked unreviewed/i);
  });

  it('offers only the reversible action on a drive that is already reviewed', async () => {
    const user = userEvent.setup();
    const reviewed = makeTrip({
      id: 'trip-reviewed',
      category: 'business',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    mockFilters([], [reviewed]);

    render(<ReviewQueue />);

    await screen.findByText(/all caught up/i);
    await user.click(screen.getByRole('button', { name: 'All' }));

    const card = (await screen.findAllByRole('article'))[0];

    expect(within(card).getByText('Reviewed', { selector: '.badge' })).toBeInTheDocument();
    expect(
      within(card).queryByRole('button', { name: /Confirm this drive/ }),
    ).not.toBeInTheDocument();

    const actions = Array.from(card.querySelectorAll('.btn'));
    expect(actions).toHaveLength(1);
    expect(actions[0]).toHaveAccessibleName(/^Mark unreviewed/);
    expect(actions[0]).toBeEnabled();
  });

  it('keeps a legacy reviewed drive with no category fixable instead of blocked', async () => {
    const user = userEvent.setup();
    const legacy = makeTrip({
      id: 'trip-legacy',
      category: 'unassigned',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    mockFilters([], [legacy]);
    vi.mocked(updateTrip).mockResolvedValue({ ...legacy, category: 'business' });

    render(<ReviewQueue />);

    await screen.findByText(/all caught up/i);
    await user.click(screen.getByRole('button', { name: 'All' }));

    const card = (await screen.findAllByRole('article'))[0];

    expect(
      within(card).queryByRole('button', { name: /Confirm this drive/ }),
    ).not.toBeInTheDocument();
    expect(card.querySelector('[aria-disabled="true"]')).toBeNull();
    expect(within(card).getByText(/choose one, then save changes/i)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Mark unreviewed/ })).toBeEnabled();
    expect(
      within(card).queryByRole('button', { name: /Save changes/ }),
    ).not.toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Business' }));

    const save = await within(card).findByRole('button', { name: /Save changes/ });
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith('trip-legacy', {
        category: 'business',
        start_address: 'Home',
        end_address: 'Office',
        purpose_note: null,
      }),
    );
    // A correction must not re-stamp the record it is correcting.
    expect(vi.mocked(updateTrip).mock.calls[0][1]).not.toHaveProperty('review_status');
    expect(screen.getByRole('status')).toHaveTextContent(/drive updated/i);
  });

  it('rests complete addresses behind the route and keeps edited values in the payload', async () => {
    const user = userEvent.setup();
    const trip = makeTrip();

    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip).mockResolvedValue({ ...trip, review_status: 'reviewed' });

    render(<ReviewQueue />);

    const toggle = await screen.findByRole('button', { name: /edit addresses/i });
    const panelId = toggle.getAttribute('aria-controls') ?? '';
    const panel = document.getElementById(panelId);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName('Home to Office, edit addresses');
    expect(toggle.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(panel).toHaveAttribute('hidden');

    await user.click(toggle);

    expect(screen.getByRole('button', { name: /hide addresses/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(document.getElementById(panelId)).not.toHaveAttribute('hidden');

    const startInput = screen.getByLabelText('Start address');
    await user.clear(startInput);
    await user.type(startInput, '12 Elm St');
    await user.type(screen.getByLabelText('Purpose note'), 'Parts run');

    const miles = screen.getByLabelText('Distance (mi)');
    await user.clear(miles);
    await user.type(miles, '10');
    // The big figure follows the corrected distance.
    expect(within(screen.getByRole('article')).getByText('10.0')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /hide addresses/i }));
    expect(document.getElementById(panelId)).toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: /edit addresses/i })).toHaveAccessibleName(
      '12 Elm St to Office, edit addresses',
    );

    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(confirmButton());

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith(trip.id, {
        category: 'business',
        start_address: '12 Elm St',
        end_address: 'Office',
        purpose_note: 'Parts run',
        review_status: 'reviewed',
        distance_miles: 10,
      }),
    );
  });

  it.each([
    {
      label: 'both ends',
      start: 'Home',
      end: 'Office',
      openAtRest: false,
      summary: 'Home to Office',
      startText: 'Home',
      endText: 'Office',
    },
    {
      label: 'start only',
      start: '1420 Fulton St',
      end: null,
      openAtRest: true,
      summary: '1420 Fulton St to Add destination',
      startText: '1420 Fulton St',
      endText: 'Add destination',
    },
    {
      label: 'destination only',
      start: null,
      end: '1 Ferry Building',
      openAtRest: true,
      summary: 'Add start to 1 Ferry Building',
      startText: 'Add start',
      endText: '1 Ferry Building',
    },
    {
      label: 'neither',
      start: null,
      end: null,
      openAtRest: true,
      summary: 'Add addresses',
      startText: 'Add start',
      endText: 'Add destination',
    },
  ])(
    'summarises a partial address pair per field: $label',
    async ({ start, end, openAtRest, summary, startText, endText }) => {
      const user = userEvent.setup();

      vi.mocked(listTrips).mockResolvedValue({
        trips: [makeTrip({ start_address: start, end_address: end })],
        next_cursor: null,
      });

      render(<ReviewQueue />);

      const toggle = await screen.findByRole('button', { name: /addresses/i });
      expect(toggle).toHaveAttribute('aria-expanded', String(openAtRest));

      if (openAtRest) {
        expect(toggle).toHaveAccessibleName(`${summary}, hide addresses`);
        await user.click(toggle);
      }

      const collapsed = screen.getByRole('button', { name: `${summary}, edit addresses` });
      expect(collapsed).toHaveAttribute('aria-expanded', 'false');

      const startPlace = collapsed.querySelector('.route__place--start');
      const endPlace = collapsed.querySelector('.route__place--end');

      expect(startPlace?.textContent).toBe(startText);
      expect(endPlace?.textContent).toBe(endText);
      expect(startPlace?.classList.contains('route__place--missing')).toBe(start === null);
      expect(endPlace?.classList.contains('route__place--missing')).toBe(end === null);
      // Collapsing hides the panel but never discards the stored values.
      expect(screen.getByLabelText('Start address')).toHaveValue(start ?? '');
      expect(screen.getByLabelText('End address')).toHaveValue(end ?? '');
    },
  );

  it('opens the address fields when the capture is missing an address', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip({ start_address: null })],
      next_cursor: null,
    });

    render(<ReviewQueue />);

    const toggle = await screen.findByRole('button', { name: /hide addresses/i });

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).not.toHaveAttribute(
      'hidden',
    );
    expect(screen.getByLabelText('Start address')).toBeVisible();
    expect(screen.getByLabelText('Start address')).toHaveValue('');
  });

  it('files drives under All by day with the day total', async () => {
    const user = userEvent.setup();
    const trips = [
      makeTrip({ id: 'trip-1', started_at: '2026-11-25T18:00:00.000Z', distance_miles: 2 }),
      makeTrip({ id: 'trip-2', started_at: '2026-11-25T17:00:00.000Z', distance_miles: 3 }),
      makeTrip({ id: 'trip-3', started_at: '2026-11-20T17:00:00.000Z', distance_miles: 4 }),
    ];
    mockFilters(trips, trips);

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'All' }));

    await waitFor(() => expect(document.querySelectorAll('.review-day')).toHaveLength(2));
    expect(screen.getByText('3 drives · 9.0 mi')).toBeInTheDocument();
    const days = document.querySelectorAll('.review-day');
    expect(within(days[0] as HTMLElement).getAllByRole('article')).toHaveLength(2);
    expect(days[0].querySelector('.review-day__miles')).toHaveTextContent('5.0 mi');
    expect(days[1].querySelector('.review-day__miles')).toHaveTextContent('4.0 mi');
  });

  it('lists receipts with Undo on the caught-up screen, and Undo brings the drive back', async () => {
    const user = userEvent.setup();
    const trip = makeTrip();
    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip)
      .mockResolvedValueOnce({ ...trip, category: 'business', review_status: 'reviewed' })
      .mockResolvedValueOnce({ ...trip, category: 'business', review_status: 'unreviewed' });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(confirmButton());

    const undo = await screen.findByRole('button', { name: /Undo review/ });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument();

    await user.click(undo);

    await waitFor(() =>
      expect(updateTrip).toHaveBeenLastCalledWith(trip.id, { review_status: 'unreviewed' }),
    );
    const card = await screen.findByRole('article');
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(card).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/undone/i);
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();
  });

  it('undoes the last confirm mid-queue and puts that drive back on screen', async () => {
    const user = userEvent.setup();
    const first = makeTrip({ id: 'trip-1' });
    const second = makeTrip({ id: 'trip-2', start_address: 'Depot' });
    vi.mocked(listTrips).mockResolvedValue({ trips: [first, second], next_cursor: null });
    vi.mocked(updateTrip)
      .mockResolvedValueOnce({ ...first, category: 'personal', review_status: 'reviewed' })
      .mockResolvedValueOnce({ ...first, category: 'personal', review_status: 'unreviewed' });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'Personal' }));
    await user.click(confirmButton());
    await screen.findByDisplayValue('Depot');

    expect(document.querySelector('.review-receipt--inline')).toHaveTextContent(
      /Reviewed.*Personal · 12\.4 mi/,
    );
    await user.click(screen.getByRole('button', { name: /Undo review/ }));

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Undo review/ })).not.toBeInTheDocument();
    expect(document.querySelector('.review__summary')).toHaveTextContent('1 of 2');
  });

  it('offers the ledger and a missed drive once the queue is cleared', async () => {
    const user = userEvent.setup();
    const onOpenLedger = vi.fn();
    const onAddTrip = vi.fn();
    vi.mocked(listTrips).mockResolvedValue({ trips: [], next_cursor: null });

    render(<ReviewQueue onOpenLedger={onOpenLedger} onAddTrip={onAddTrip} />);

    expect(await screen.findByRole('heading', { name: 'All caught up' })).toBeInTheDocument();
    expect(screen.getByText(/no drives are waiting for review/i)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Just reviewed' })).not.toBeInTheDocument();
    expect(document.querySelector('.review-progress')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Open ledger' }));
    expect(onOpenLedger).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Add missed drive' }));
    expect(onAddTrip).toHaveBeenCalledTimes(1);
  });

  it('states a failure inside the card that failed, with wording for that action', async () => {
    const user = userEvent.setup();
    const reviewed = makeTrip({ category: 'business', review_status: 'reviewed' });
    mockFilters([], [reviewed]);
    vi.mocked(updateTrip).mockRejectedValue(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    await screen.findByText(/all caught up/i);
    await user.click(screen.getByRole('button', { name: 'All' }));
    const card = await screen.findByRole('article');
    await user.click(within(card).getByRole('button', { name: /Mark unreviewed/ }));

    expect(
      await within(card).findByText("Couldn't mark this drive unreviewed. Try again."),
    ).toBeInTheDocument();
  });

  it('shows a session-expired prompt when Cloudflare Access rejects the request', async () => {
    vi.mocked(listTrips).mockRejectedValue(new SessionExpiredError());

    render(<ReviewQueue />);

    expect(await screen.findByRole('heading', { name: /session expired/i })).toBeInTheDocument();
    expect(screen.getByText(/reload the page to sign in again/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
  });

  it('slots a drive added elsewhere into the queue as the current drive, keeping drafts', async () => {
    const user = userEvent.setup();
    const onDefaultVehicleChange = vi.fn();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    const { rerender } = render(
      <ReviewQueue addedTrip={null} onDefaultVehicleChange={onDefaultVehicleChange} />,
    );

    await user.type(await screen.findByLabelText('Purpose note'), 'Parking permit run');
    expect(onDefaultVehicleChange).toHaveBeenLastCalledWith('Blue Subaru');

    const added = makeTrip({
      id: 'manual-1',
      started_at: '2026-11-20T09:00:00.000Z',
      ended_at: '2026-11-20T09:30:00.000Z',
      start_address: null,
      end_address: 'Client HQ',
      distance_miles: 14.3,
      category: 'business',
      distance_source: 'manual',
      trigger_source: 'manual',
    });

    rerender(
      <ReviewQueue
        addedTrip={{ trip: added, nonce: 1 }}
        onDefaultVehicleChange={onDefaultVehicleChange}
      />,
    );

    expect(await within(await screen.findByRole('article')).findByText('14.3')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/drive added to the review queue/i);
    expect(screen.getByRole('article').querySelector('h2')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Newest first: the older hand-added drive sits second of two.
    expect(document.querySelector('.review__summary')).toHaveTextContent('2 of 2');
    expect(listTrips).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByDisplayValue('Parking permit run')).toBeInTheDocument();
  });

  it('corrects the distance of a reviewed drive', async () => {
    const user = userEvent.setup();
    const trip = makeTrip({ review_status: 'reviewed', category: 'business' });
    mockFilters([], [trip]);
    vi.mocked(updateTrip).mockResolvedValue({
      ...trip,
      distance_miles: 10,
      distance_source: 'manual',
    });

    render(<ReviewQueue />);
    await screen.findByText(/all caught up/i);
    await user.click(screen.getByRole('button', { name: 'All' }));
    await screen.findByDisplayValue('Home');

    await user.click(screen.getByRole('button', { name: /edit addresses/i }));
    const miles = screen.getByLabelText('Distance (mi)');
    expect(miles).toHaveValue(12.4);
    await user.clear(miles);
    await user.type(miles, '10');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updateTrip).mock.calls[0]?.[1]).toMatchObject({ distance_miles: 10 });
  });

  it('deletes a drive after confirming and moves on', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip(), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
      next_cursor: null,
    });
    vi.mocked(deleteTrip).mockResolvedValue(undefined);
    const confirmSpy = vi.spyOn(window, 'confirm');

    render(<ReviewQueue />);
    await screen.findByDisplayValue('Home');

    confirmSpy.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: /delete drive/i }));
    expect(deleteTrip).not.toHaveBeenCalled();

    confirmSpy.mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: /delete drive/i }));
    await waitFor(() => expect(deleteTrip).toHaveBeenCalledWith('trip-1'));
    expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Home')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/drive deleted/i);
    confirmSpy.mockRestore();
  });
  describe('keyboard shortcuts', () => {
    it('b, c and p choose the category of the drive on screen', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.keyboard('b');
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await user.keyboard('c');
      expect(screen.getByRole('button', { name: 'Commute' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      await user.keyboard('P');
      expect(screen.getByRole('button', { name: 'Personal' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    it('Enter confirms only once a category is chosen', async () => {
      const user = userEvent.setup();
      const first = makeTrip({ id: 'trip-1' });
      vi.mocked(listTrips).mockResolvedValue({
        trips: [first, makeTrip({ id: 'trip-2', start_address: 'Depot' })],
        next_cursor: null,
      });
      vi.mocked(updateTrip).mockResolvedValue({
        ...first,
        category: 'business',
        review_status: 'reviewed',
      });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.keyboard('{Enter}');
      expect(updateTrip).not.toHaveBeenCalled();

      await user.keyboard('b');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
      expect(updateTrip).toHaveBeenCalledWith(
        'trip-1',
        expect.objectContaining({ category: 'business', review_status: 'reviewed' }),
      );
      expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    });

    it('s skips to the next drive without saving', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({
        trips: [makeTrip({ id: 'trip-1' }), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
        next_cursor: null,
      });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.keyboard('s');

      expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
      expect(updateTrip).not.toHaveBeenCalled();
    });

    it('is ignored while typing in the purpose note or an address', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({
        trips: [makeTrip({ id: 'trip-1' }), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
        next_cursor: null,
      });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.type(screen.getByLabelText('Purpose note'), 'bcps{Enter}');

      expect(screen.getByLabelText('Purpose note')).toHaveValue('bcps');
      for (const name of ['Business', 'Commute', 'Personal']) {
        expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
      }
      expect(screen.getByDisplayValue('Home')).toBeInTheDocument();
      expect(updateTrip).not.toHaveBeenCalled();
    });

    it('leaves Enter to a focused button instead of confirming', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({
        trips: [makeTrip({ id: 'trip-1' }), makeTrip({ id: 'trip-2', start_address: 'Depot' })],
        next_cursor: null,
      });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.keyboard('b');
      screen.getByRole('button', { name: 'Skip' }).focus();
      await user.keyboard('{Enter}');

      // Skip ran as a button, and nothing was saved.
      expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
      expect(updateTrip).not.toHaveBeenCalled();
    });

    it('lets Enter confirm after a pointer click on a category tile', async () => {
      const user = userEvent.setup();
      const first = makeTrip({ id: 'trip-1' });
      vi.mocked(listTrips).mockResolvedValue({ trips: [first], next_cursor: null });
      vi.mocked(updateTrip).mockResolvedValue({ ...first, category: 'business', review_status: 'reviewed' });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      await user.click(screen.getByRole('button', { name: 'Business' }));
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute('aria-pressed', 'true');
      await user.keyboard('{Enter}');

      await waitFor(() => expect(updateTrip).toHaveBeenCalledTimes(1));
      expect(updateTrip).toHaveBeenCalledWith(
        'trip-1',
        expect.objectContaining({ category: 'business', review_status: 'reviewed' }),
      );
    });

    it('does nothing under All, with modifier keys, or once the tab is inactive', async () => {
      const user = userEvent.setup();
      mockFilters([makeTrip()], [makeTrip()]);

      const { rerender } = render(<ReviewQueue active={false} />);
      await screen.findByDisplayValue('Home');

      await user.keyboard('b');
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );

      rerender(<ReviewQueue active />);
      await user.keyboard('{Control>}b{/Control}');
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );

      await user.click(screen.getByRole('button', { name: /^All$/ }));
      await screen.findByRole('button', { name: /Confirm this drive/ });
      await user.keyboard('b');
      expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    });

    it('stops listening when the queue unmounts', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
      const removeSpy = vi.spyOn(document, 'removeEventListener');

      const { unmount } = render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');
      unmount();

      expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
      await user.keyboard('{Enter}s');
      expect(updateTrip).not.toHaveBeenCalled();
    });
  });

  describe('Up next rail', () => {
    const queue = [
      makeTrip({ id: 'a', start_address: 'Home', end_address: 'Clinic', distance_miles: 18.4 }),
      makeTrip({ id: 'b', start_address: 'Clinic', end_address: 'Depot', distance_miles: 7.9 }),
      makeTrip({ id: 'c', start_address: null, end_address: null, distance_miles: 3.1 }),
    ];

    it('lists the waiting drives with the current one marked', async () => {
      vi.mocked(listTrips).mockResolvedValue({ trips: queue, next_cursor: null });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      const rail = screen.getByRole('complementary', { name: 'Up next' });
      expect(within(rail).getByText('3 drives')).toBeInTheDocument();
      const items = within(within(rail).getByRole('list')).getAllByRole('listitem');
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent('Home → Clinic');
      expect(items[0]).toHaveTextContent('18.4');
      expect(items[1]).toHaveTextContent('Clinic → Depot');
      expect(items[2]).toHaveTextContent('No start → No destination');
      expect(within(items[0]!).getByRole('button')).toHaveAttribute('aria-current', 'true');
      expect(within(items[1]!).getByRole('button')).not.toHaveAttribute('aria-current');
    });

    it('jumps to a drive when its row is chosen, and follows a confirm', async () => {
      const user = userEvent.setup();
      vi.mocked(listTrips).mockResolvedValue({ trips: queue, next_cursor: null });
      vi.mocked(updateTrip).mockResolvedValue({
        ...queue[1]!,
        category: 'business',
        review_status: 'reviewed',
      });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      const rail = screen.getByRole('complementary', { name: 'Up next' });
      await user.click(within(rail).getByRole('button', { name: /Clinic → Depot/ }));

      expect(await screen.findByDisplayValue('Clinic')).toBeInTheDocument();
      expect(document.querySelector('.review__summary')).toHaveTextContent('2 of 3');
      expect(within(rail).getByRole('button', { name: /Clinic → Depot/ })).toHaveAttribute(
        'aria-current',
        'true',
      );

      await user.keyboard('b{Enter}');

      // The confirmed drive leaves the rail; the one after it becomes current.
      await waitFor(() => expect(updateTrip).toHaveBeenCalledWith('b', expect.anything()));
      await waitFor(() => expect(within(rail).getAllByRole('listitem')).toHaveLength(1));
      expect(within(rail).queryByText('Clinic → Depot')).not.toBeInTheDocument();
      expect(within(rail).getByRole('button')).toHaveAttribute('aria-current', 'true');
    });

    it('lists the lone remaining drive when nothing waits behind it', async () => {
      vi.mocked(listTrips).mockResolvedValue({ trips: [queue[0]!], next_cursor: null });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('Home');

      const rail = screen.getByRole('complementary', { name: 'Up next' });
      const items = within(within(rail).getByRole('list')).getAllByRole('listitem');
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent('Home → Clinic');
      expect(within(items[0]!).getByRole('button')).toHaveAttribute('aria-current', 'true');
    });

    it('lists at most six drives', async () => {
      const many = Array.from({ length: 9 }, (_, index) =>
        makeTrip({ id: `m${index}`, start_address: `From ${index}`, end_address: `To ${index}` }),
      );
      vi.mocked(listTrips).mockResolvedValue({ trips: many, next_cursor: null });

      render(<ReviewQueue />);
      await screen.findByDisplayValue('From 0');

      const rail = screen.getByRole('complementary', { name: 'Up next' });
      expect(within(rail).getAllByRole('listitem')).toHaveLength(6);
      expect(within(rail).getByText('9 drives')).toBeInTheDocument();
    });
  });
});
