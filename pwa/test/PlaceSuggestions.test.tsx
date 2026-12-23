import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState, type ReactNode } from 'react';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { placeSpots, type Place, type PlaceSuggestion, type Trip } from '../src/api';
import PlacesScreen from '../src/components/PlacesScreen';
import SavePlacePrompt from '../src/components/SavePlacePrompt';
import { PlacesContext, type PlacesValue } from '../src/placesContext';

const SPOT: PlaceSuggestion = {
  key: '40.0100,-105.2700',
  lat: 40.01,
  lng: -105.27,
  radius_m: 100,
  drive_count: 38,
  unreviewed_count: 1,
  last_at: '2026-12-18T18:00:00.000Z',
  address: '500 Example Blvd, Springfield, CO 80301',
  other_addresses: ['500 Example Boulevard'],
};

const OTHER: PlaceSuggestion = {
  ...SPOT,
  key: '40.0300,-105.2900',
  lat: 40.03,
  lng: -105.29,
  drive_count: 4,
  address: '20 Cafe Ln, Springfield, CO',
  other_addresses: [],
};

const trip: Trip = {
  id: 'trip-1',
  vehicle_name: 'Car',
  started_at: '2026-12-18T17:00:00.000Z',
  ended_at: '2026-12-18T17:30:00.000Z',
  start_lat: 40.1,
  start_lng: -105.1,
  end_lat: 40.0101,
  end_lng: -105.27,
  start_address: null,
  end_address: null,
  distance_miles: 4,
  encoded_polyline: null,
  category: 'unassigned',
  purpose_note: null,
  review_status: 'unreviewed',
  distance_source: 'gps_measured',
  trigger_source: 'cdm_bt',
  captured_at: '2026-12-18T17:31:00.000Z',
  reviewed_at: null,
  gap_dismissed_reason: null,
  gap_dismissed_prev_trip_id: null,
};

function placeFrom(payload: { name: string; lat: number; lng: number; address?: string | null }, id: string): Place {
  return {
    id,
    name: payload.name,
    lat: payload.lat,
    lng: payload.lng,
    radius_m: 150,
    address: payload.address ?? null,
    suggested_category: null,
    created_at: '2026-12-22T00:00:00Z',
    updated_at: '2026-12-22T00:00:00Z',
  };
}

interface Spies {
  create: Mock<(arg: unknown) => void>;
  remove: Mock<(arg: unknown) => void>;
  dismiss: Mock<(arg: unknown) => void>;
  addPin: Mock<(id: unknown, pin: unknown) => void>;
  removePin: Mock<(id: unknown, pinId: unknown) => void>;
}

/** A saved place with a made-up address that a suggestion can share. */
const CAMPUS: Place = {
  ...placeFrom({ name: 'Campus', lat: 40.2, lng: -105.4, address: '9 Sample Way Springfield, CO 80301' }, 'place-campus'),
  extra_pins: [],
};

const CAMPUS_LOT: PlaceSuggestion = {
  ...SPOT,
  key: '40.2040,-105.4000',
  lat: 40.204,
  lng: -105.4,
  drive_count: 6,
  address: '9 Sample Way, Springfield, CO 80301, USA',
  other_addresses: [],
  place_id: 'place-campus',
  place_name: 'Campus',
};

function Harness({
  children,
  spies,
  start = [SPOT, OTHER],
  initialPlaces = [],
}: {
  children: ReactNode;
  spies: Spies;
  start?: PlaceSuggestion[];
  initialPlaces?: Place[];
}) {
  const [places, setPlacesState] = useState<Place[]>(initialPlaces);
  /** The latest list, for calls made one after another before a render. */
  const latest = useRef<Place[]>(initialPlaces);
  const setPlaces = (next: (current: Place[]) => Place[]) => {
    latest.current = next(latest.current);
    setPlacesState(latest.current);
  };
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>(start);
  const value: PlacesValue = {
    places,
    canEdit: true,
    suggestions: suggestions.filter(
      (spot) => !places.some((place) => placeSpots(place).some((pin) => pin.lat === spot.lat && pin.lng === spot.lng)),
    ),
    addPin: async (id, pin) => {
      spies.addPin(id, pin);
      const current = latest.current.find((place) => place.id === id)!;
      const updated: Place = {
        ...current,
        extra_pins: [...(current.extra_pins ?? []), { id: `pin-${pin.lat}`, radius_m: 150, ...pin }],
      };
      setPlaces((list) => list.map((place) => (place.id === id ? updated : place)));
      return updated;
    },
    removePin: async (id, pinId) => {
      spies.removePin(id, pinId);
      setPlaces((list) =>
        list.map((place) =>
          place.id === id ? { ...place, extra_pins: (place.extra_pins ?? []).filter((pin) => pin.id !== pinId) } : place,
        ),
      );
    },
    create: async (payload) => {
      spies.create(payload);
      const place = placeFrom(payload, `place-${payload.name}`);
      setPlaces((current) => [...current, place]);
      return place;
    },
    update: () => Promise.reject(new Error('unused')),
    remove: async (id) => {
      spies.remove(id);
      setPlaces((current) => current.filter((place) => place.id !== id));
    },
    dismiss: async (spot) => {
      spies.dismiss(spot);
      setSuggestions((current) => current.filter((item) => item.key !== spot.key));
    },
    refreshSuggestions: () => {},
  };
  return <PlacesContext.Provider value={value}>{children}</PlacesContext.Provider>;
}

function spies(): Spies {
  return {
    create: vi.fn<(arg: unknown) => void>(),
    remove: vi.fn<(arg: unknown) => void>(),
    dismiss: vi.fn<(arg: unknown) => void>(),
    addPin: vi.fn<(id: unknown, pin: unknown) => void>(),
    removePin: vi.fn<(id: unknown, pinId: unknown) => void>(),
  };
}

const campusTrip: Trip = { ...trip, id: 'trip-campus', end_lat: CAMPUS_LOT.lat, end_lng: CAMPUS_LOT.lng };

describe('SavePlacePrompt', () => {
  it('asks about a frequent spot, saves the typed name and address, and undoes it', async () => {
    const user = userEvent.setup();
    const calls = spies();
    render(
      <Harness spies={calls}>
        <SavePlacePrompt trip={trip} />
      </Harness>,
    );
    expect(screen.getByText("You've stopped here 38 times. Save as a Place?")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save place' })).toBeDisabled();

    await user.type(screen.getByLabelText('Name'), 'SAC');
    const address = screen.getByLabelText('Exact address');
    expect(address).toHaveValue('500 Example Blvd, Springfield, CO 80301');
    await user.clear(address);
    await user.type(address, '500 Example Blvd, Springfield, CO');
    await user.click(screen.getByRole('button', { name: 'Save place' }));

    expect(calls.create).toHaveBeenCalledWith({
      name: 'SAC',
      lat: SPOT.lat,
      lng: SPOT.lng,
      address: '500 Example Blvd, Springfield, CO',
    });
    expect(await screen.findByText('Saved SAC. Its 38 drives now show its name.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.remove).toHaveBeenCalledWith('place-SAC'));
    expect(await screen.findByText('Removed SAC again.')).toBeInTheDocument();
  });

  it('hides for this drive on Not now and stops asking on Never here', async () => {
    const user = userEvent.setup();
    const calls = spies();
    const { unmount } = render(
      <Harness spies={calls}>
        <SavePlacePrompt trip={trip} />
      </Harness>,
    );
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(/Save as a Place/)).not.toBeInTheDocument();
    expect(calls.dismiss).not.toHaveBeenCalled();
    unmount();

    render(
      <Harness spies={calls}>
        <SavePlacePrompt trip={trip} />
      </Harness>,
    );
    await user.click(screen.getByRole('button', { name: 'Never here' }));
    expect(calls.dismiss).toHaveBeenCalledWith(SPOT);
    await waitFor(() => expect(screen.queryByText(/Save as a Place/)).not.toBeInTheDocument());
  });

  it('offers to add a spot with a saved place address to that place, and undoes it', async () => {
    const user = userEvent.setup();
    const calls = spies();
    render(
      <Harness spies={calls} start={[CAMPUS_LOT]} initialPlaces={[CAMPUS]}>
        <SavePlacePrompt trip={campusTrip} />
      </Harness>,
    );
    expect(screen.getByText('This spot has the same address as Campus. Add to Campus?')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add to Campus' }));
    expect(calls.addPin).toHaveBeenCalledWith('place-campus', { lat: CAMPUS_LOT.lat, lng: CAMPUS_LOT.lng });
    expect(calls.create).not.toHaveBeenCalled();
    expect(await screen.findByText('Added this spot to Campus. Drives here now show Campus.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.removePin).toHaveBeenCalledWith('place-campus', `pin-${CAMPUS_LOT.lat}`));
    expect(await screen.findByText('Took this spot off Campus again.')).toBeInTheDocument();
  });

  it('says nothing for a drive that ends elsewhere', () => {
    render(
      <Harness spies={spies()}>
        <SavePlacePrompt trip={{ ...trip, end_lat: 41, end_lng: -100 }} />
      </Harness>,
    );
    expect(screen.queryByText(/Save as a Place/)).not.toBeInTheDocument();
  });
});

describe('PlacesScreen', () => {
  it('ticks a row once it has a name and saves the ticked rows together', async () => {
    const user = userEvent.setup();
    const calls = spies();
    const onBack = vi.fn();
    render(
      <Harness spies={calls}>
        <PlacesScreen onBack={onBack} />
      </Harness>,
    );
    expect(screen.getByText('38 drives')).toBeInTheDocument();
    expect(screen.getByText('Also logged as 500 Example Boulevard')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save 0 places' })).toBeDisabled();

    const [firstName] = screen.getAllByLabelText('Name');
    await user.type(firstName!, 'SAC');
    expect(screen.getByRole('checkbox', { name: 'Save SAC as a place' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save 1 place' }));

    await waitFor(() =>
      expect(calls.create).toHaveBeenCalledWith({
        name: 'SAC',
        lat: SPOT.lat,
        lng: SPOT.lng,
        address: '500 Example Blvd, Springfield, CO 80301',
      }),
    );
    expect(await screen.findByText('Saved 1 place.')).toBeInTheDocument();
    expect(screen.getByText('SAC')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(calls.remove).toHaveBeenCalledWith('place-SAC'));

    await user.click(screen.getByRole('button', { name: 'Ledger' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('saves nothing for a named row that was unticked', async () => {
    const user = userEvent.setup();
    const calls = spies();
    render(
      <Harness spies={calls}>
        <PlacesScreen onBack={() => {}} />
      </Harness>,
    );
    const [firstName] = screen.getAllByLabelText('Name');
    await user.type(firstName!, 'SAC');
    await user.click(screen.getByRole('checkbox', { name: 'Save SAC as a place' }));
    expect(screen.getByRole('button', { name: 'Save 0 places' })).toBeDisabled();
    expect(calls.create).not.toHaveBeenCalled();
  });

  it('adds a spot with a saved place address to that place instead of saving a second one', async () => {
    const user = userEvent.setup();
    const calls = spies();
    render(
      <Harness spies={calls} start={[SPOT, CAMPUS_LOT]} initialPlaces={[CAMPUS]}>
        <PlacesScreen onBack={() => {}} />
      </Harness>,
    );
    expect(screen.getAllByLabelText('Name')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Add to Campus' }));
    expect(calls.addPin).toHaveBeenCalledWith('place-campus', { lat: CAMPUS_LOT.lat, lng: CAMPUS_LOT.lng });
    expect(await screen.findByText('Added that spot to Campus. Drives there now show Campus.')).toBeInTheDocument();
    expect(screen.getByText('· 2 spots')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to Campus' })).not.toBeInTheDocument();
  });

  it('removes a saved place and puts it back, spots and all, on Undo', async () => {
    const user = userEvent.setup();
    const calls = spies();
    const campus: Place = { ...CAMPUS, extra_pins: [{ id: 'lot', lat: 40.204, lng: -105.4, radius_m: 120 }] };
    render(
      <Harness spies={calls} start={[]} initialPlaces={[campus]}>
        <PlacesScreen onBack={() => {}} />
      </Harness>,
    );
    expect(screen.getByText('· 2 spots')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Campus' }));
    expect(calls.remove).toHaveBeenCalledWith('place-campus');
    expect(await screen.findByText('Removed Campus. Your drives keep their addresses.')).toBeInTheDocument();
    expect(screen.getByText('No saved places yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(calls.create).toHaveBeenCalledWith({
        name: 'Campus',
        lat: 40.2,
        lng: -105.4,
        radius_m: 150,
        address: '9 Sample Way Springfield, CO 80301',
        suggested_category: null,
      }),
    );
    await waitFor(() =>
      expect(calls.addPin).toHaveBeenCalledWith('place-Campus', { lat: 40.204, lng: -105.4, radius_m: 120 }),
    );
    expect(await screen.findByText('Put Campus back.')).toBeInTheDocument();
  });
});
