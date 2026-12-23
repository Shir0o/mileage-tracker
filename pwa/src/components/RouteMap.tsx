import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import { attemptChunkReload, clearChunkReload } from '../chunkRecovery';
import { decodePolyline } from '../polyline';
import './RouteMap.css';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const ACCENT = '#2140e8';
const INK = '#0e1116';

export interface RouteMapProps {
  startLat: number | null;
  startLng: number | null;
  endLat: number | null;
  endLng: number | null;
  encodedPolyline: string | null;
  startLabel?: string | null;
  endLabel?: string | null;
  onHide?: () => void;
}

type DriveLine = Pick<
  RouteMapProps,
  'startLat' | 'startLng' | 'endLat' | 'endLng' | 'encodedPolyline'
>;

/** The recorded route as [lng, lat] pairs for MapLibre, or null when none was saved. */
export function recordedRoute(encodedPolyline: string | null): Array<[number, number]> | null {
  if (!encodedPolyline) return null;
  const pts = decodePolyline(encodedPolyline);
  return pts.length >= 2 ? pts.map(([lat, lng]) => [lng, lat]) : null;
}

/** What the map must fit: the recorded route, else just the known ends. */
export function routeCoordinates(p: DriveLine): Array<[number, number]> {
  const route = recordedRoute(p.encodedPolyline);
  if (route) return route;
  const out: Array<[number, number]> = [];
  if (p.startLat !== null && p.startLng !== null) out.push([p.startLng, p.startLat]);
  if (p.endLat !== null && p.endLng !== null) out.push([p.endLng, p.endLat]);
  return out;
}

type Status = 'loading' | 'ready' | 'error';

/** Lazy MapLibre map of one drive. maplibre-gl is only ever imported here, dynamically. */
export default function RouteMap(props: RouteMapProps) {
  const { startLabel, endLabel, onHide } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<{ zoomIn: () => void; zoomOut: () => void } | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === 'undefined',
  );
  const { startLat, startLng, endLat, endLng, encodedPolyline } = props;
  const hasRoute = recordedRoute(encodedPolyline) !== null;

  useEffect(() => {
    const el = boxRef.current;
    if (visible || !el) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let remove: (() => void) | null = null;
    const coords = routeCoordinates({
      startLat,
      startLng,
      endLat,
      endLng,
      encodedPolyline,
    });
    (async () => {
      try {
        const [maplibre] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl.css'),
        ]);
        const gl = maplibre;
        // MapLibre looks for its worker beside its own file, which the bundler
        // does not emit; without this every map fails to load.
        gl.setWorkerUrl(workerUrl);
        if (cancelled) return;
        clearChunkReload();
        if (!boxRef.current || coords.length === 0) return;
        const reduced =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const map = new gl.Map({
          container: boxRef.current,
          style: STYLE_URL,
          interactive: true,
          scrollZoom: false,
          dragPan: false,
          dragRotate: false,
          doubleClickZoom: false,
          touchZoomRotate: false,
          keyboard: false,
          attributionControl: false,
          center: coords[0],
          zoom: 12,
        });
        remove = () => map.remove();
        mapRef.current = map;
        map.addControl(new gl.AttributionControl({ compact: true }));
        map.on('error', () => {
          if (!cancelled && !map.isStyleLoaded()) setStatus('error');
        });
        map.on('load', () => {
          if (cancelled) return;
          // Only a recorded route gets a line: a guess must not look like one.
          if (hasRoute) {
            map.addSource('route', {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: coords },
              },
            });
            map.addLayer({
              id: 'route-line',
              type: 'line',
              source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: {
                'line-color': ACCENT,
                'line-width': 4.5,
              },
            });
          }
          const first = coords[0];
          const last = coords[coords.length - 1];
          const stops = [
            { id: 'start', pt: first, fill: '#ffffff', stroke: INK, r: 7 },
            ...(coords.length > 1
              ? [{ id: 'end', pt: last, fill: INK, stroke: '#ffffff', r: 7 }]
              : []),
          ];
          for (const stop of stops) {
            map.addSource(stop.id, {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: { type: 'Point', coordinates: stop.pt },
              },
            });
            map.addLayer({
              id: `${stop.id}-dot`,
              type: 'circle',
              source: stop.id,
              paint: {
                'circle-radius': stop.r,
                'circle-color': stop.fill,
                'circle-stroke-color': stop.stroke,
                'circle-stroke-width': 3,
              },
            });
          }
          if (coords.length > 1) {
            const bounds = coords.reduce(
              (b, c) => b.extend(c),
              new gl.LngLatBounds(coords[0], coords[0]),
            );
            map.fitBounds(bounds, { padding: 36, maxZoom: 16, animate: !reduced, duration: reduced ? 0 : 600 });
          } else {
            map.jumpTo({ center: coords[0], zoom: 15 });
          }
          setStatus('ready');
        });
      } catch {
        if (cancelled) return;
        if (attemptChunkReload()) return;
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      mapRef.current = null;
      remove?.();
    };
  }, [visible, startLat, startLng, endLat, endLng, encodedPolyline, hasRoute]);

  const label = [
    hasRoute ? 'Route map' : 'Map of start and end',
    startLabel ? `from ${startLabel}` : null,
    endLabel ? `to ${endLabel}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="route-map">
      <div className="route-map__frame">
        <div
          ref={boxRef}
          className="route-map__canvas"
          role="img"
          aria-label={label}
          data-testid="route-map-canvas"
        />
        {status === 'error' ? (
          <div className="route-map__msg route-map__error" role="alert">
            <span>Map unavailable</span>
            <button
              type="button"
              className="route-map__reload"
              onClick={() => window.location.reload()}
            >
              Reload map
            </button>
          </div>
        ) : status === 'loading' ? (
          <p className="route-map__msg route-map__msg--loading">Loading map…</p>
        ) : (
          <div className="route-map__zoom">
            <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
              +
            </button>
            <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
              −
            </button>
          </div>
        )}
      </div>
      {hasRoute || status === 'error' ? null : (
        <p className="route-map__note">No route saved. Showing start and end only.</p>
      )}
      {onHide ? (
        <button type="button" className="route-map__hide" onClick={onHide}>
          Hide maps
        </button>
      ) : null}
    </div>
  );
}
