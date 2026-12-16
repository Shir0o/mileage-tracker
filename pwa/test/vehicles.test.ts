import { describe, expect, it } from 'vitest';
import { knownVehicles, normalizeVehicle, vehicleChoices } from '../src/vehicles';

const trip = (vehicle_name: string, started_at: string) => ({ vehicle_name, started_at });

describe('knownVehicles', () => {
  it('orders by most recent trip regardless of input order', () => {
    const list = knownVehicles([
      trip('Test Sedan', '2025-01-01T10:00:00Z'),
      trip('Test Truck', '2025-03-01T10:00:00Z'),
      trip('Test Van', '2025-02-01T10:00:00Z'),
    ]);
    expect(list).toEqual(['Test Truck', 'Test Van', 'Test Sedan']);
  });

  it('dedupes ignoring case and whitespace, keeping the newest spelling', () => {
    const list = knownVehicles([
      trip('test  sedan ', '2025-01-01T10:00:00Z'),
      trip('Test Sedan', '2025-02-01T10:00:00Z'),
      trip('TEST SEDAN', '2025-01-15T10:00:00Z'),
    ]);
    expect(list).toEqual(['Test Sedan']);
  });

  it('skips blank names', () => {
    expect(knownVehicles([trip('   ', '2025-01-01T10:00:00Z')])).toEqual([]);
  });
});

describe('vehicleChoices', () => {
  const known = ['Test Truck', 'Test Sedan'];

  it('preselects a matching default using the known spelling', () => {
    expect(vehicleChoices(known, ' test  sedan')).toEqual({ options: known, selected: 'Test Sedan' });
  });

  it('adds an unknown default to the top and selects it', () => {
    expect(vehicleChoices(known, 'Test Van')).toEqual({
      options: ['Test Van', ...known],
      selected: 'Test Van',
    });
  });

  it('selects nothing when there is no default', () => {
    expect(vehicleChoices(known, '')).toEqual({ options: known, selected: '' });
  });

  it('normalizes consistently', () => {
    expect(normalizeVehicle('  A   b ')).toBe('a b');
  });
});
