import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddTripForm from '../src/components/AddTripForm';
import { SessionExpiredError, createTrip, type Trip } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return { ...actual, createTrip: vi.fn() };
});

beforeEach(() => {
  vi.resetAllMocks();
});

function setup() {
  const onCreated = vi.fn();
  const onSessionExpired = vi.fn();
  render(
    <AddTripForm
      defaultVehicle="Blue Subaru"
      onCreated={onCreated}
      onSessionExpired={onSessionExpired}
    />,
  );
  return { onCreated, onSessionExpired };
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

  it('shows a validation message when required fields are missing', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Add the date and the time you set off.',
    );
    expect(createTrip).not.toHaveBeenCalled();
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

  it('reports an expired session', async () => {
    const user = userEvent.setup();
    vi.mocked(createTrip).mockRejectedValue(new SessionExpiredError());
    const { onSessionExpired } = setup();
    await user.type(screen.getByLabelText('Set off'), '09:30');
    await user.type(screen.getByLabelText('Miles'), '3');
    await user.click(screen.getByRole('button', { name: 'Add to review queue' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
  });
});
