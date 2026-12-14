import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import {
  SessionExpiredError,
  createTrip,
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
    updateTrip: vi.fn(),
    createTrip: vi.fn(),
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

    vi.mocked(listTrips).mockImplementation((params) =>
      Promise.resolve({
        trips: params?.review_status === 'unreviewed' ? [unreviewedTrip] : [reviewedTrip, unreviewedTrip],
        next_cursor: null,
      }),
    );

    render(<ReviewQueue />);

    expect(await screen.findByDisplayValue('Home')).toBeInTheDocument();
    expect(listTrips).toHaveBeenCalledWith({ review_status: 'unreviewed', limit: 200 });
    expect(screen.getByRole('button', { name: 'Unreviewed' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByDisplayValue('Gym')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith({ limit: 200 });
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

    // The addresses rest collapsed when the capture already has both, so the
    // edit path is the disclosure rather than a permanently open field.
    await user.click(screen.getByRole('button', { name: /edit addresses/i }));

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
    await user.click(screen.getByRole('button', { name: /Confirm this drive/ }));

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
    expect(screen.getByText(/reviewed drives stay under all/i)).toBeInTheDocument();
    expect(document.getElementById('category-defs')).toBeNull();
    expect(screen.queryByDisplayValue('1 Main St')).not.toBeInTheDocument();
  });

  it('blocks confirm until the drive has a category', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const confirm = screen.getByRole('button', { name: /Confirm this drive/ });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).toHaveAccessibleDescription(/choose one to confirm/i);
    expect(screen.getByText(/no category yet/i)).toBeInTheDocument();

    await user.click(confirm);
    expect(updateTrip).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Commuting' }));

    expect(screen.getByRole('button', { name: /Confirm this drive/ })).not.toHaveAttribute(
      'aria-disabled',
    );
    expect(screen.queryByText(/no category yet/i)).not.toBeInTheDocument();
  });

  it('compares Business, Commuting and Personal in the group description', async () => {
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const group = screen.getByRole('group', { name: 'Category' });
    expect(group).toHaveAccessibleDescription(
      /business — a drive for a client, job site, or work errand\./i,
    );
    expect(group).toHaveAccessibleDescription(
      /commuting — your regular trip to your usual workplace\./i,
    );
    expect(group).toHaveAccessibleDescription(/personal — any other drive\./i);
  });

  it('states the category glossary once for the whole queue', async () => {
    const first = makeTrip({ id: 'trip-1' });
    const second = makeTrip({ id: 'trip-2', start_address: 'Depot' });

    vi.mocked(listTrips).mockResolvedValue({ trips: [first, second], next_cursor: null });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');

    const definitions = document.querySelectorAll('#category-defs');
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toHaveTextContent(/business — a drive for a client, job site/i);
    expect(definitions[0]).toHaveTextContent(/personal — any other drive\./i);

    const groups = screen.getAllByRole('group', { name: 'Category' });
    expect(groups).toHaveLength(2);

    for (const group of groups) {
      expect(group).toHaveAttribute('aria-describedby', 'category-defs');
      expect(group).toHaveAccessibleDescription(/commuting — your regular trip/i);
    }
  });

  it('names the failed operation instead of printing an HTTP status', async () => {
    vi.mocked(listTrips).mockRejectedValue(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    expect(
      await screen.findByText("Couldn't load your drives. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();
  });

  it('says the save failed and keeps the typed draft', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    vi.mocked(updateTrip).mockRejectedValue(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.type(screen.getByLabelText('Purpose note'), 'Client site visit');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: /Confirm this drive/ }));

    expect(
      await screen.findByText("Couldn't save this drive. Your edits are still here, so try again."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Client site visit');
    expect(screen.queryByText(/request failed/i)).not.toBeInTheDocument();
  });

  it('loads older drives and appends them without losing drafts', async () => {
    const user = userEvent.setup();
    const first = makeTrip({ id: 'trip-1' });
    const older = makeTrip({ id: 'trip-2', start_address: 'Depot' });

    vi.mocked(listTrips)
      .mockResolvedValueOnce({ trips: [first], next_cursor: 'cursor-2' })
      .mockResolvedValueOnce({ trips: [older], next_cursor: null });

    render(<ReviewQueue />);

    await user.type(await screen.findByLabelText('Purpose note'), 'Site survey');
    await user.click(screen.getByRole('button', { name: 'Load older drives' }));

    expect(await screen.findByDisplayValue('Depot')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Site survey')).toBeInTheDocument();
    expect(listTrips).toHaveBeenLastCalledWith({
      review_status: 'unreviewed',
      limit: 200,
      cursor: 'cursor-2',
    });
    expect(
      screen.queryByRole('button', { name: 'Load older drives' }),
    ).not.toBeInTheDocument();
  });

  it('does not claim the queue is clear while older drives remain', async () => {
    vi.mocked(listTrips).mockResolvedValueOnce({ trips: [], next_cursor: 'cursor-2' });

    render(<ReviewQueue />);

    expect(
      await screen.findByRole('button', { name: 'Load older drives' }),
    ).toBeInTheDocument();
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

    vi.mocked(listTrips).mockImplementation((params) =>
      Promise.resolve({
        trips: params?.review_status === 'unreviewed' ? [] : [reviewed],
        next_cursor: null,
      }),
    );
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

  it('names each card, moves focus to the next drive and announces the result', async () => {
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
    expect(screen.getAllByRole('article')[0]).toHaveAccessibleName(/Blue Subaru/);

    const firstCard = screen.getAllByRole('article')[0];
    await user.click(within(firstCard).getByRole('button', { name: 'Business' }));
    await user.click(within(firstCard).getByRole('button', { name: /Confirm this drive/ }));

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Business' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/drive reviewed/i);
    expect(screen.getByRole('status')).toHaveTextContent(/1 drive left/i);
  });

  it('offers only the reversible action on a drive that is already reviewed', async () => {
    const user = userEvent.setup();
    const reviewed = makeTrip({
      id: 'trip-reviewed',
      category: 'business',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    vi.mocked(listTrips).mockImplementation((params) =>
      Promise.resolve({
        trips: params?.review_status === 'unreviewed' ? [] : [reviewed],
        next_cursor: null,
      }),
    );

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

    vi.mocked(listTrips).mockImplementation((params) =>
      Promise.resolve({
        trips: params?.review_status === 'unreviewed' ? [] : [legacy],
        next_cursor: null,
      }),
    );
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

  it('rests complete addresses behind a summary and keeps edited values in the payload', async () => {
    const user = userEvent.setup();
    const trip = makeTrip();
    const reviewedTrip = makeTrip({
      id: trip.id,
      category: 'business',
      start_address: '12 Elm St',
      purpose_note: 'Parts run',
      review_status: 'reviewed',
      reviewed_at: '2026-11-24T09:00:00.000Z',
    });

    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip).mockResolvedValue(reviewedTrip);

    render(<ReviewQueue />);

    const toggle = await screen.findByRole('button', { name: /edit addresses/i });
    const panelId = toggle.getAttribute('aria-controls') ?? '';
    const panel = document.getElementById(panelId);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName('Home to Office, edit addresses');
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

    await user.click(screen.getByRole('button', { name: /hide addresses/i }));
    expect(document.getElementById(panelId)).toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: /edit addresses/i })).toHaveAccessibleName(
      '12 Elm St to Office, edit addresses',
    );

    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: /Confirm this drive/ }));

    await waitFor(() =>
      expect(updateTrip).toHaveBeenCalledWith(trip.id, {
        category: 'business',
        start_address: '12 Elm St',
        end_address: 'Office',
        purpose_note: 'Parts run',
        review_status: 'reviewed',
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
      startText: null,
      endText: null,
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

      const startPlace = collapsed.querySelector('.addr__place--start');
      const endPlace = collapsed.querySelector('.addr__place--end');

      if (startText === null) {
        expect(collapsed.querySelector('.addr__summary')?.textContent).toBe('Add addresses');
        expect(startPlace).toBeNull();
        expect(endPlace).toBeNull();
        return;
      }

      expect(startPlace?.textContent).toBe(startText);
      expect(endPlace?.textContent).toBe(endText);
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

  it('states how many drives are left and how far they add up to', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [
        makeTrip({ id: 'trip-1', distance_miles: 12.4 }),
        makeTrip({ id: 'trip-2', distance_miles: 3.1 }),
      ],
      next_cursor: null,
    });

    render(<ReviewQueue />);

    expect(await screen.findByText('2 to review · 15.5 mi')).toBeInTheDocument();
  });

  it('files drives under a heading for their day with the day total', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [
        makeTrip({ id: 'trip-1', started_at: '2026-11-25T18:00:00.000Z', distance_miles: 2 }),
        makeTrip({ id: 'trip-2', started_at: '2026-11-25T17:00:00.000Z', distance_miles: 3 }),
        makeTrip({ id: 'trip-3', started_at: '2026-11-20T17:00:00.000Z', distance_miles: 4 }),
      ],
      next_cursor: null,
    });

    render(<ReviewQueue />);

    await screen.findByText(/to review/);
    const days = document.querySelectorAll('.day');
    expect(days).toHaveLength(2);
    expect(within(days[0] as HTMLElement).getAllByRole('article')).toHaveLength(2);
    expect(days[0].querySelector('.day__miles')).toHaveTextContent('5.0 mi');
    expect(days[1].querySelector('.day__miles')).toHaveTextContent('4.0 mi');
  });

  it('leaves a receipt with Undo in place of a confirmed drive', async () => {
    const user = userEvent.setup();
    const trip = makeTrip();
    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip)
      .mockResolvedValueOnce({ ...trip, category: 'business', review_status: 'reviewed' })
      .mockResolvedValueOnce({ ...trip, category: 'business', review_status: 'unreviewed' });

    render(<ReviewQueue />);

    await screen.findByDisplayValue('Home');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: /Confirm this drive/ }));

    const undo = await screen.findByRole('button', { name: /Undo review/ });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument();

    await user.click(undo);

    await waitFor(() =>
      expect(updateTrip).toHaveBeenLastCalledWith(trip.id, { review_status: 'unreviewed' }),
    );
    expect(await screen.findByRole('article')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Business' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/undone/i);
  });

  it('states a failure inside the card that failed, with wording for that action', async () => {
    const user = userEvent.setup();
    const reviewed = makeTrip({ category: 'business', review_status: 'reviewed' });
    vi.mocked(listTrips).mockResolvedValue({ trips: [reviewed], next_cursor: null });
    vi.mocked(updateTrip).mockRejectedValue(new Error('Request failed (500)'));

    render(<ReviewQueue />);

    await screen.findByRole('article');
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
  it('adds a missed drive to the review queue', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
    vi.mocked(createTrip).mockImplementation((payload) =>
      Promise.resolve(
        makeTrip({
          ...payload,
          id: 'manual-1',
          start_lat: null,
          start_lng: null,
          end_lat: null,
          end_lng: null,
          start_address: payload.start_address ?? null,
          end_address: payload.end_address ?? null,
          purpose_note: payload.purpose_note ?? null,
          distance_source: 'manual',
          trigger_source: 'manual',
        }),
      ),
    );

    render(<ReviewQueue />);
    await screen.findByDisplayValue('Home');

    await user.click(screen.getByRole('button', { name: 'Add a missed drive' }));
    const form = screen.getByRole('heading', { name: 'Add a missed drive' }).closest('form');
    expect(form).not.toBeNull();
    const scope = within(form as HTMLElement);

    // The vehicle starts as the one on the newest drive.
    expect(scope.getByLabelText('Vehicle')).toHaveValue('Blue Subaru');

    await user.click(scope.getByRole('button', { name: 'Add to review queue' }));
    expect(scope.getByRole('alert')).toHaveTextContent(/date and the time/i);
    expect(createTrip).not.toHaveBeenCalled();

    const date = scope.getByLabelText('Date');
    await user.clear(date);
    await user.type(date, '2026-11-20');
    await user.type(scope.getByLabelText('Set off'), '09:00');
    await user.type(scope.getByLabelText('Arrived (optional)'), '09:30');
    await user.type(scope.getByLabelText('Miles'), '14.26');
    await user.type(scope.getByLabelText('End address'), 'Client HQ');
    await user.click(scope.getByRole('button', { name: 'Business' }));
    await user.click(scope.getByRole('button', { name: 'Add to review queue' }));

    await waitFor(() => expect(createTrip).toHaveBeenCalledTimes(1));
    expect(createTrip).toHaveBeenCalledWith({
      vehicle_name: 'Blue Subaru',
      started_at: new Date('2026-11-20T09:00').toISOString(),
      ended_at: new Date('2026-11-20T09:30').toISOString(),
      distance_miles: 14.3,
      start_address: null,
      end_address: 'Client HQ',
      category: 'business',
      purpose_note: null,
    });

    expect(await screen.findByText('14.3')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add a missed drive' })).not.toBeInTheDocument();
  });

  it('corrects the distance of a reviewed drive', async () => {
    const user = userEvent.setup();
    const trip = makeTrip({ review_status: 'reviewed', category: 'business' });
    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(updateTrip).mockResolvedValue({
      ...trip,
      distance_miles: 10,
      distance_source: 'manual',
    });

    render(<ReviewQueue />);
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

  it('deletes a drive after confirming', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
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
    await waitFor(() => expect(screen.queryByDisplayValue('Home')).not.toBeInTheDocument());
    confirmSpy.mockRestore();
  });
});
