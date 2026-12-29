import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import PlacesProvider from '../src/PlacesProvider';
import {
  addPlacePin,
  createPlace,
  deletePlace,
  listPlaces,
  listTrips,
  updatePlace,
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
    fetchTempoStatus: vi.fn().mockResolvedValue({ configured: false }),
    listTempoRecords: vi.fn().mockResolvedValue([]),
    syncTempo: vi.fn(),
    listPlaces: vi.fn(),
    createPlace: vi.fn(),
    updatePlace: vi.fn(),
    deletePlace: vi.fn(),
    addPlacePin: vi.fn(),
  };
});

const HOME_LAT = 47.6062;
const HOME_LNG = -122.3321;

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    vehicle_name: 'Blue Subaru',
    started_at: '2026-11-24T08:15:00.000Z',
    ended_at: '2026-11-24T08:45:00.000Z',
    // About 40 m from "Home".
    start_lat: HOME_LAT + 0.0004,
    start_lng: HOME_LNG,
    end_lat: null,
    end_lng: null,
    start_address: '1420 Alder Ave, Seattle, WA',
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

function makePlace(overrides: Partial<Place> = {}): Place {
  return {
    id: 'place-1',
    name: 'Home',
    lat: HOME_LAT,
    lng: HOME_LNG,
    radius_m: 150,
    address: '1420 Alder Ave, Seattle, WA',
    suggested_category: null,
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderQueue() {
  return render(
    <PlacesProvider>
      <ReviewQueue />
    </PlacesProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip()], next_cursor: null });
  vi.mocked(listPlaces).mockResolvedValue([]);
});

describe('Review saved places', () => {
  it('shows the place name with the street address muted below it', async () => {
    vi.mocked(listPlaces).mockResolvedValue([makePlace()]);
    renderQueue();

    const name = await screen.findByText('Home');
    expect(name).toBeInTheDocument();
    expect(within(name.parentElement as HTMLElement).getByText('1420 Alder Ave, Seattle, WA')).toHaveClass(
      'route__sub',
    );
    expect(screen.getByText('Saved place')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Edit place/ })).toBeInTheDocument();
  });

  it('adds a spot to the saved place with the same address instead of a duplicate', async () => {
    const user = userEvent.setup();
    const place = makePlace({ name: 'MCC', address: '1200 N Hubbell Way, Anaheim, CA' });
    const trip = makeTrip({
      start_lat: 45,
      start_lng: -122,
      start_address: '1200 N Hubbell Way, Anaheim, CA',
    });
    vi.mocked(listTrips).mockResolvedValue({ trips: [trip], next_cursor: null });
    vi.mocked(listPlaces).mockResolvedValue([place]);
    vi.mocked(addPlacePin).mockResolvedValue(place);
    renderQueue();

    await user.click(await screen.findByRole('button', { name: /Add spot to MCC/ }));

    await waitFor(() => expect(addPlacePin).toHaveBeenCalledWith('place-1', { lat: 45, lng: -122 }));
    expect(createPlace).not.toHaveBeenCalled();
  });

  it('saves a stop as a place with its coordinates and relabels the card', async () => {
    const user = userEvent.setup();
    const saved = makePlace({ id: 'place-new', name: 'Alder Ave' });
    vi.mocked(createPlace).mockResolvedValue(saved);
    renderQueue();

    await user.click(await screen.findByRole('button', { name: /^Save as place/ }));
    const form = screen.getByRole('form', { name: 'Save place' });
    expect(within(form).getByLabelText('Place name')).toHaveValue('1420 Alder Ave');

    const name = within(form).getByLabelText('Place name');
    await user.clear(name);
    await user.type(name, 'Alder Ave');
    await user.selectOptions(within(form).getByLabelText(/Suggest a category/), 'business');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    expect(createPlace).toHaveBeenCalledWith({
      name: 'Alder Ave',
      lat: HOME_LAT + 0.0004,
      lng: HOME_LNG,
      address: '1420 Alder Ave, Seattle, WA',
      suggested_category: 'business',
    });
    expect(await screen.findByText('Saved place')).toBeInTheDocument();
    expect(screen.getByText('Alder Ave')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Save place' })).not.toBeInTheDocument();
  });

  it('offers no Save as place for a stop without coordinates', async () => {
    renderQueue();
    await screen.findByRole('button', { name: /^Save as place/ });
    expect(screen.getAllByRole('button', { name: /Save as place/ })).toHaveLength(1);
  });

  it('suggests the end place category without selecting it', async () => {
    const user = userEvent.setup();
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip({ end_lat: HOME_LAT, end_lng: HOME_LNG, end_address: 'Clinic St' })],
      next_cursor: null,
    });
    vi.mocked(listPlaces).mockResolvedValue([makePlace({ name: 'Northgate Clinic', suggested_category: 'business' })]);
    renderQueue();

    const hint = await screen.findByRole('button', { name: /Usually Business here/ });
    expect(screen.getByRole('button', { name: /^Business/, pressed: false })).toBeInTheDocument();
    expect(screen.getByText(/No category yet/)).toBeInTheDocument();

    await user.click(hint);
    expect(screen.getByRole('button', { name: /^Business/, pressed: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Usually Business here/ })).not.toBeInTheDocument();
  });

  it('renames and deletes a saved place', async () => {
    const user = userEvent.setup();
    vi.mocked(listPlaces).mockResolvedValue([makePlace()]);
    vi.mocked(updatePlace).mockResolvedValue(makePlace({ name: 'Home base' }));
    vi.mocked(deletePlace).mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderQueue();

    await user.click(await screen.findByRole('button', { name: /^Edit place/ }));
    const form = screen.getByRole('form', { name: 'Edit place' });
    const name = within(form).getByLabelText('Place name');
    await user.clear(name);
    await user.type(name, 'Home base');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(updatePlace).toHaveBeenCalledWith('place-1', { name: 'Home base', suggested_category: null });
    expect(await screen.findByText('Home base')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Edit place/ }));
    await user.click(screen.getByRole('button', { name: 'Delete place' }));
    expect(deletePlace).toHaveBeenCalledWith('place-1');
    await waitFor(() => expect(screen.queryByText('Saved place')).not.toBeInTheDocument());
    expect(screen.getByText('1420 Alder Ave, Seattle, WA')).toBeInTheDocument();
  });

  it('keeps the form open with an error when saving fails', async () => {
    const user = userEvent.setup();
    vi.mocked(createPlace).mockRejectedValue(new Error('boom'));
    renderQueue();

    await user.click(await screen.findByRole('button', { name: /^Save as place/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Couldn't save the place. Try again.")).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Save place' })).toBeInTheDocument();
  });

  it('still reviews drives when places fail to load', async () => {
    vi.mocked(listPlaces).mockRejectedValue(new Error('offline'));
    renderQueue();

    expect(await screen.findByText('1420 Alder Ave, Seattle, WA')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Business/ })).toBeInTheDocument();
    expect(screen.queryByText('Saved place')).not.toBeInTheDocument();
  });
});
