import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddTripForm from '../src/components/AddTripForm';
import { SessionExpiredError, createTrip, type Place, type Trip } from '../src/api';
import { NOTICE_DISMISSED_KEY, PRIVACY_POLICY_URL } from '../src/privacy';
import { PlacesContext } from '../src/placesContext';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return { ...actual, createTrip: vi.fn() };
});

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

function setup(
  props: {
    defaultVehicle?: string;
    knownVehicles?: string[];
    pastTrips?: Trip[];
    places?: Place[];
  } = {},
) {
  const onCreated = vi.fn();
  const onSessionExpired = vi.fn();
  const form = (
    <AddTripForm
      defaultVehicle={props.defaultVehicle ?? 'Blue Subaru'}
      knownVehicles={props.knownVehicles}
      pastTrips={props.pastTrips}
      onCreated={onCreated}
      onSessionExpired={onSessionExpired}
    />
  );
  const { container } = render(
    props.places === undefined ? (
      form
    ) : (
      <PlacesContext.Provider
        value={{
          places: props.places,
          canEdit: false,
          create: () => Promise.reject(new Error('unavailable')),
          update: () => Promise.reject(new Error('unavailable')),
          remove: () => Promise.reject(new Error('unavailable')),
          addPin: () => Promise.reject(new Error('unavailable')),
          removePin: () => Promise.reject(new Error('unavailable')),
          suggestions: [],
          dismiss: () => Promise.reject(new Error('unavailable')),
          refreshSuggestions: () => {},
        }}
      >
        {form}
      </PlacesContext.Provider>
    ),
  );
  return { onCreated, onSessionExpired, container };
}

describe('AddTripForm', () => {
  it('renders open with every field and no toggle', () => {
    setup();
    for (const name of [
      'Date',
      'Set off',
      'Arrived (optional)',
      'From',
      'To',
      'Miles',
      'Vehicle',
      'Purpose note',
    ]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Vehicle')).toHaveValue('Blue Subaru');
    expect(screen.getByRole('button', { name: 'Add to review queue' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel adding/i })).not.toBeInTheDocument();
  });

  it('shows the Notice at Collection alongside the form even after first-use dismissal', () => {
    localStorage.setItem(NOTICE_DISMISSED_KEY, '1');
    setup();

    const notice = screen.getByRole('region', { name: 'Notice at Collection' });
    expect(notice).toHaveTextContent('Mileage Tracker collects the street addresses');
    expect(within(notice).getByRole('link', { name: 'Read the privacy policy' })).toHaveAttribute(
      'href',
      PRIVACY_POLICY_URL,
    );
    expect(within(notice).queryByRole('button', { name: 'Got it' })).not.toBeInTheDocument();
  });

  it('keeps the Add trip notice to one line until it is opened', async () => {
    const user = userEvent.setup();
    setup();

    const notice = screen.getByRole('region', { name: 'Notice at Collection' });
    const body = within(notice).getByText(/Mileage Tracker collects the street addresses/);
    expect(body).not.toBeVisible();
    await user.click(within(notice).getByText('What this form collects'));
    expect(body).toBeVisible();
  });

  it('toggles category tiles via aria-pressed', async () => {
    const user = userEvent.setup();
    setup();
    const business = screen.getByRole('button', { name: 'Business' });
    const personal = screen.getByRole('button', { name: 'Personal' });
    expect(business).toHaveAttribute('aria-pressed', 'false');
    await user.click(business);
    expect(business).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Purpose note')).toHaveAttribute(
      'placeholder',
      'Who or what was it for?',
    );
    await user.click(personal);
    expect(business).toHaveAttribute('aria-pressed', 'false');
    expect(personal).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves untouched required fields valid until submit', () => {
    const { container } = setup();
    for (const name of ['Date', 'Set off', 'Miles', 'Vehicle']) {
      const field = screen.getByLabelText(name);
      expect(field).not.toHaveAttribute('aria-invalid');
      expect(field).not.toHaveAttribute('required');
      expect(field).toHaveAttribute('aria-required', 'true');
    }
    expect(container.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(container.querySelector(':invalid')).toBeNull();
  });

  it('reports the missing Set off time when Date is already filled', async () => {
    const user = userEvent.setup();
    setup();
    const date = screen.getByLabelText('Date');
    const setOff = screen.getByLabelText('Set off');
    expect((date as HTMLInputElement).value).not.toBe('');

    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the time you set off.');
    expect(setOff).toHaveAttribute('aria-invalid', 'true');
    expect(setOff).toHaveFocus();
    expect(date).not.toHaveAttribute('aria-invalid');
    expect(createTrip).not.toHaveBeenCalled();

    await user.type(setOff, '09:30');
    expect(setOff).not.toHaveAttribute('aria-invalid');
  });

  it('marks every invalid field and focuses the first in Date, Set off, Miles, Vehicle order', async () => {
    const user = userEvent.setup();
    setup({ defaultVehicle: '', knownVehicles: [] });
    const date = screen.getByLabelText('Date');
    const setOff = screen.getByLabelText('Set off');
    const miles = screen.getByLabelText('Miles');
    const vehicle = screen.getByLabelText('Vehicle');

    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the time you set off.');
    expect(setOff).toHaveAttribute('aria-invalid', 'true');
    expect(miles).toHaveAttribute('aria-invalid', 'true');
    expect(vehicle).toHaveAttribute('aria-invalid', 'true');
    expect(date).not.toHaveAttribute('aria-invalid');
    expect(setOff).toHaveFocus();

    await user.type(setOff, '09:30');
    expect(setOff).not.toHaveAttribute('aria-invalid');
    expect(miles).toHaveAttribute('aria-invalid', 'true');
    await user.type(miles, '0');
    expect(miles).not.toHaveAttribute('aria-invalid');

    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter miles greater than 0.');
    expect(miles).toHaveAttribute('aria-invalid', 'true');
    expect(miles).toHaveFocus();

    await user.clear(miles);
    await user.type(miles, '5');
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the vehicle you drove.');
    expect(vehicle).toHaveAttribute('aria-invalid', 'true');
    expect(vehicle).toHaveFocus();
    expect(createTrip).not.toHaveBeenCalled();
  });

  it('reports a missing Date first and clears the marker when Date is edited', async () => {
    const user = userEvent.setup();
    setup();
    const date = screen.getByLabelText('Date');
    fireEvent.change(date, { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the date of the drive.');
    expect(date).toHaveAttribute('aria-invalid', 'true');
    expect(date).toHaveFocus();

    fireEvent.change(date, { target: { value: '2026-12-20' } });
    expect(date).not.toHaveAttribute('aria-invalid');
  });

  it('offers a placeholder example for the free-text Vehicle field', () => {
    setup({ defaultVehicle: '', knownVehicles: [] });
    expect(screen.getByLabelText('Vehicle')).toHaveAttribute('placeholder', 'e.g. Honda Civic');
  });

  it('submits, calls onCreated and resets the form', async () => {
    const user = userEvent.setup();
    const trip = { id: 'new-trip' } as Trip;
    vi.mocked(createTrip).mockResolvedValue(trip);
    const { onCreated } = setup();

    await user.type(screen.getByLabelText('Set off'), '09:30');
    await user.type(screen.getByLabelText('Miles'), '12.4');
    await user.type(screen.getByLabelText('From'), 'Home');
    await user.click(screen.getByRole('button', { name: 'Business' }));
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(trip));
    expect(createTrip).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicle_name: 'Blue Subaru',
        distance_miles: 12.4,
        start_address: 'Home',
        end_address: null,
        category: 'business',
      }),
    );
    expect(screen.getByLabelText('Miles')).toHaveValue(null);
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('marks the two-column layout only when past drives are available', () => {
    const empty = setup({ pastTrips: [] });
    expect(empty.container.querySelector('.add-trip')).not.toHaveClass(
      'add-trip--with-suggestions',
    );
    expect(empty.container.querySelector('.add-trip__card')).not.toHaveClass(
      'add-trip__card--with-suggestions',
    );

    const pastTrip = {
      id: 'old-trip',
      vehicle_name: 'Test Sedan',
      started_at: '2026-12-15T09:30:00',
      ended_at: '2026-12-15T10:15:00',
      start_address: 'Home',
      end_address: 'Client office',
      distance_miles: 12.4,
      category: 'business',
      purpose_note: 'Quarterly review',
    } as Trip;
    const withTrips = setup({ pastTrips: [pastTrip] });
    expect(withTrips.container.querySelector('.add-trip')).toHaveClass(
      'add-trip--with-suggestions',
    );
    expect(withTrips.container.querySelector('.add-trip__card')).toHaveClass(
      'add-trip__card--with-suggestions',
    );
  });

  it('prefills every field from a chosen past drive', async () => {
    const user = userEvent.setup();
    const pastTrip = {
      id: 'old-trip',
      vehicle_name: 'Test Sedan',
      started_at: '2026-12-15T09:30:00',
      ended_at: '2026-12-15T10:15:00',
      start_address: 'Home',
      end_address: 'Client office',
      distance_miles: 12.4,
      category: 'business',
      purpose_note: 'Quarterly review',
    } as Trip;
    setup({ defaultVehicle: 'Blue Subaru', knownVehicles: ['Blue Subaru', 'Test Sedan'], pastTrips: [pastTrip] });

    await user.click(screen.getByRole('button', { name: /Home → Client office/ }));

    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-15');
    expect(screen.getByLabelText('Set off')).toHaveValue('09:30');
    expect(screen.getByLabelText('Arrived (optional)')).toHaveValue('10:15');
    expect(screen.getByLabelText('From')).toHaveValue('Home');
    expect(screen.getByLabelText('To')).toHaveValue('Client office');
    expect(screen.getByLabelText('Miles')).toHaveValue(12.4);
    expect(screen.getByLabelText('Purpose note')).toHaveValue('Quarterly review');
    expect(screen.getByRole('button', { name: 'Business' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Vehicle')).toHaveValue('Test Sedan');
  });

  it('filters past drive suggestions with fuzzy text', async () => {
    const user = userEvent.setup();
    const trips = [
      { id: 'a', vehicle_name: 'Car', started_at: '2026-12-15T09:00:00', ended_at: '2026-12-15T09:30:00', start_address: 'Home', end_address: 'Client office', distance_miles: 5, category: 'business', purpose_note: 'Review' },
      { id: 'b', vehicle_name: 'Car', started_at: '2026-12-14T09:00:00', ended_at: '2026-12-14T09:30:00', start_address: 'Home', end_address: 'Grocery store', distance_miles: 2, category: 'personal', purpose_note: 'Shop' },
    ] as Trip[];
    setup({ pastTrips: trips });

    await user.type(screen.getByLabelText('Prefill from a past drive'), 'clint');
    expect(screen.getByRole('button', { name: /Client office/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Grocery store/ })).not.toBeInTheDocument();
  });

  it('finds a past drive by its saved place name', async () => {
    const user = userEvent.setup();
    const pastTrip = {
      id: 'old-trip',
      vehicle_name: 'Test Sedan',
      started_at: '2026-12-15T09:30:00',
      ended_at: '2026-12-15T10:15:00',
      start_lat: 47.6,
      start_lng: -122.3,
      start_address: '1420 Alder Ave',
      end_lat: 47.7,
      end_lng: -122.4,
      end_address: '9 Elm St',
      distance_miles: 12.4,
      category: 'business',
      purpose_note: 'Quarterly review',
    } as Trip;
    const clinic: Place = {
      id: 'p-clinic',
      name: 'Northgate Clinic',
      lat: 47.6,
      lng: -122.3,
      radius_m: 150,
      address: null,
      suggested_category: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };
    setup({ pastTrips: [pastTrip], places: [clinic] });

    await user.type(screen.getByLabelText('Prefill from a past drive'), 'Northgate');
    expect(screen.getByRole('button', { name: /Northgate Clinic/ })).toBeInTheDocument();
  });

  it('reports an expired session', async () => {
    const user = userEvent.setup();
    vi.mocked(createTrip).mockRejectedValue(new SessionExpiredError());
    const { onSessionExpired } = setup();
    await user.type(screen.getByLabelText('Set off'), '09:30');
    await user.type(screen.getByLabelText('Miles'), '3');
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
  });

  it('preselects the default in a select of known vehicles', () => {
    setup({ defaultVehicle: 'test sedan', knownVehicles: ['Test Truck', 'Test Sedan'] });
    const select = screen.getByLabelText('Vehicle');
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('Test Sedan');
    expect(screen.queryByLabelText('Other vehicle')).not.toBeInTheDocument();
  });

  it('reveals a text input for Other and submits what was typed', async () => {
    const user = userEvent.setup();
    const { onCreated } = setup({ defaultVehicle: 'Test Sedan', knownVehicles: ['Test Sedan'] });
    vi.mocked(createTrip).mockResolvedValue({ id: 't1', vehicle_name: 'Test Van' } as Trip);
    await user.selectOptions(screen.getByLabelText('Vehicle'), 'Other...');
    await user.type(screen.getByLabelText('Other vehicle'), ' Test Van ');
    await user.type(screen.getByLabelText('Set off'), '09:00');
    await user.type(screen.getByLabelText('Miles'), '5');
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(vi.mocked(createTrip).mock.calls[0][0].vehicle_name).toBe('Test Van');
  });

  it('submits a vehicle picked from the list', async () => {
    const user = userEvent.setup();
    const { onCreated } = setup({ defaultVehicle: '', knownVehicles: ['Test Truck', 'Test Sedan'] });
    vi.mocked(createTrip).mockResolvedValue({ id: 't1', vehicle_name: 'Test Sedan' } as Trip);
    await user.selectOptions(screen.getByLabelText('Vehicle'), 'Test Sedan');
    await user.type(screen.getByLabelText('Set off'), '09:00');
    await user.type(screen.getByLabelText('Miles'), '5');
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(vi.mocked(createTrip).mock.calls[0][0].vehicle_name).toBe('Test Sedan');
  });
});
