import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import type { Trip } from '../api';
import { attemptChunkReload, clearChunkReload } from '../chunkRecovery';
import './RouteMap.css';

const RouteMap = lazy(() =>
  import('./RouteMap').catch((error: unknown) => {
    attemptChunkReload();
    throw error;
  }),
);

class RouteMapErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="route-map">
        <div className="route-map__frame">
          <div className="route-map__msg route-map__error" role="alert">
            <span>Map unavailable</span>
            <button
              type="button"
              className="route-map__reload"
              onClick={() => {
                clearChunkReload();
                window.location.reload();
              }}
            >
              Reload map
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export const SHOW_MAPS_KEY = 'mileage.showRouteMaps';

function readSetting(): boolean {
  try {
    return localStorage.getItem(SHOW_MAPS_KEY) === '1';
  } catch {
    return false;
  }
}

export function hasCoordinates(trip: Trip): boolean {
  return (
    (trip.start_lat !== null && trip.start_lng !== null) ||
    (trip.end_lat !== null && trip.end_lng !== null)
  );
}

/** Opt-in route map for the current drive; the map chunk loads only once enabled. */
export default function RouteMapSlot({
  trip,
  startLabel,
  endLabel,
}: {
  trip: Trip;
  startLabel: string | null;
  endLabel: string | null;
}) {
  const [enabled, setEnabled] = useState(readSetting);
  if (!hasCoordinates(trip)) return null;

  function set(value: boolean) {
    try {
      localStorage.setItem(SHOW_MAPS_KEY, value ? '1' : '0');
    } catch {
      /* storage unavailable: setting lasts for this visit only */
    }
    setEnabled(value);
  }

  if (!enabled) {
    return (
      <button type="button" className="route-map-optin" onClick={() => set(true)}>
        <span className="route-map-optin__title">Show route map</span>
        <span className="route-map-optin__note">Loads map tiles from OpenFreeMap</span>
      </button>
    );
  }
  return (
    <RouteMapErrorBoundary key={trip.id}>
      <Suspense fallback={<p className="route-map-optin__note">Loading map…</p>}>
        <RouteMap
          key={trip.id}
          startLat={trip.start_lat}
          startLng={trip.start_lng}
          endLat={trip.end_lat}
          endLng={trip.end_lng}
          encodedPolyline={trip.encoded_polyline}
          startLabel={startLabel}
          endLabel={endLabel}
          onHide={() => set(false)}
        />
      </Suspense>
    </RouteMapErrorBoundary>
  );
}
