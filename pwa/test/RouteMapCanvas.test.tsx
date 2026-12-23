import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const gl = vi.hoisted(() => ({
  setWorkerUrl: vi.fn(),
  layers: [] as string[],
  onLoad: null as null | (() => void),
}));

vi.mock('maplibre-gl', () => ({
  setWorkerUrl: gl.setWorkerUrl,
  AttributionControl: class {},
  LngLatBounds: class {
    extend() {
      return this;
    }
  },
  Map: class {
    on(event: string, handler: () => void) {
      if (event === 'load') gl.onLoad = handler;
    }
    addControl() {}
    addSource() {}
    addLayer(layer: { id: string }) {
      gl.layers.push(layer.id);
    }
    fitBounds() {}
    jumpTo() {}
    remove() {}
  },
}));

import RouteMap from '../src/components/RouteMap';

const ends = { startLat: 38.5, startLng: -120.2, endLat: 43.252, endLng: -126.453 };

async function load(encodedPolyline: string | null) {
  render(<RouteMap {...ends} encodedPolyline={encodedPolyline} />);
  await waitFor(() => expect(gl.onLoad).not.toBeNull());
  gl.onLoad?.();
}

beforeEach(() => {
  gl.layers.length = 0;
  gl.onLoad = null;
  gl.setWorkerUrl.mockClear();
});

describe('RouteMap', () => {
  it('points MapLibre at the bundled worker, which it cannot find by itself', async () => {
    await load(null);
    expect(gl.setWorkerUrl).toHaveBeenCalledWith(expect.stringContaining('maplibre-gl-worker'));
  });

  it('draws a recorded route', async () => {
    await load('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(gl.layers).toEqual(['route-line', 'start-dot', 'end-dot']);
    expect(screen.queryByText(/No route saved/)).toBeNull();
  });

  it('shows only the start and end, and says so, when no route was saved', async () => {
    await load(null);
    expect(gl.layers).toEqual(['start-dot', 'end-dot']);
    expect(screen.getByText(/No route saved/)).toBeInTheDocument();
  });
});
