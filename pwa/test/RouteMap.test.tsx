import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RouteMapSlot, { SHOW_MAPS_KEY } from '../src/components/RouteMapSlot';
import type { Trip } from '../src/api';

vi.mock('../src/components/RouteMap', () => ({
  default: ({ onHide }: { onHide?: () => void }) => (
    <div data-testid="route-map">
      <button type="button" onClick={onHide}>
        Hide maps
      </button>
    </div>
  ),
}));

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 't1',
    start_lat: 37.77,
    start_lng: -122.41,
    end_lat: 37.8,
    end_lng: -122.27,
    encoded_polyline: null,
    ...overrides,
  } as Trip;
}

beforeEach(() => localStorage.clear());

describe('RouteMapSlot', () => {
  it('shows the opt-in placeholder by default', () => {
    render(<RouteMapSlot trip={trip()} startLabel={null} endLabel={null} />);
    expect(screen.getByRole('button', { name: /show route map/i })).toBeInTheDocument();
    expect(screen.getByText('Loads map tiles from OpenFreeMap')).toBeInTheDocument();
    expect(screen.queryByTestId('route-map')).toBeNull();
  });

  it('persists the setting and mounts the map on click, and can hide it', async () => {
    const user = userEvent.setup();
    render(<RouteMapSlot trip={trip()} startLabel={null} endLabel={null} />);
    await user.click(screen.getByRole('button', { name: /show route map/i }));
    expect(await screen.findByTestId('route-map')).toBeInTheDocument();
    expect(localStorage.getItem(SHOW_MAPS_KEY)).toBe('1');
    await user.click(screen.getByRole('button', { name: 'Hide maps' }));
    expect(localStorage.getItem(SHOW_MAPS_KEY)).toBe('0');
    await waitFor(() => expect(screen.queryByTestId('route-map')).toBeNull());
  });

  it('renders nothing without coordinates', () => {
    const t = trip({ start_lat: null, start_lng: null, end_lat: null, end_lng: null });
    const { container } = render(<RouteMapSlot trip={t} startLabel={null} endLabel={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
