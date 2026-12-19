import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueue from '../src/components/ReviewQueue';
import { listTrips, type Trip } from '../src/api';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return {
    ...actual,
    listTrips: vi.fn(),
    listPlaces: vi.fn().mockResolvedValue([]),
    updateTrip: vi.fn(),
    deleteTrip: vi.fn(),
  };
});
vi.mock('../src/components/RouteMap', () => ({
  default: () => <div data-testid="route-map" />,
}));

function makeTrip(id: string, over: Partial<Trip> = {}): Trip {
  return {
    id,
    vehicle_name: 'Car',
    started_at: '2026-11-24T08:15:00.000Z',
    ended_at: '2026-11-24T08:45:00.000Z',
    start_lat: 37.7,
    start_lng: -122.4,
    end_lat: 37.8,
    end_lng: -122.2,
    start_address: 'Home',
    end_address: 'Office',
    distance_miles: 5,
    encoded_polyline: null,
    category: 'unassigned',
    purpose_note: null,
    review_status: 'unreviewed',
    ...over,
  } as Trip;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('mileage.showRouteMaps', '1');
});

describe('review route map', () => {
  it('maps only the current drive', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip('a'), makeTrip('b'), makeTrip('c')],
      next_cursor: null,
    } as never);
    render(<ReviewQueue />);
    expect(await screen.findAllByTestId('route-map')).toHaveLength(1);
  });

  it('shows no map for a drive without coordinates', async () => {
    vi.mocked(listTrips).mockResolvedValue({
      trips: [makeTrip('a', { start_lat: null, start_lng: null, end_lat: null, end_lng: null })],
      next_cursor: null,
    } as never);
    render(<ReviewQueue />);
    await screen.findByDisplayValue('Home');
    expect(screen.queryByTestId('route-map')).toBeNull();
    expect(screen.queryByText('Show route map')).toBeNull();
  });

  it('offers the opt-in placeholder when the setting is off', async () => {
    localStorage.clear();
    vi.mocked(listTrips).mockResolvedValue({ trips: [makeTrip('a')], next_cursor: null } as never);
    render(<ReviewQueue />);
    const btn = await screen.findByRole('button', { name: /show route map/i });
    await userEvent.setup().click(btn);
    expect(await screen.findByTestId('route-map')).toBeInTheDocument();
  });
});
