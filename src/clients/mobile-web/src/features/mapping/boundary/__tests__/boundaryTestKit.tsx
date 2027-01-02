/**
 * spec: r18-build-plan-2026-12-31 (Lane W9) - a stand-in for Google's map in the boundary screen's tests, so the REAL
 * `GooglePlotMap` runs: taps reach it, the editable shape can be dragged corner by corner, and what it draws is in the
 * page to look at. Not a test file itself (no `.test` in the name).
 *
 * Use in a test file:
 *   vi.mock('@react-google-maps/api', async () => (await import('./boundaryTestKit')).fakeGoogleMaps);
 *   vi.mock('../../../../infrastructure/mapping/googleMapsConfig', async () => (await import('./boundaryTestKit')).fakeMapsConfig);
 * It must not import the boundary screen (the mock above loads this file while the screen is loading).
 */
import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';

interface Point { lat: number; lng: number }

const path: Point[] = [];
let pathListeners: Record<string, Array<() => void>> = {};

export const fake = {
    script: { isLoaded: true, loadError: undefined as Error | undefined },
    onClick: null as null | ((event: unknown) => void),
    map: { fitBounds: vi.fn(), getBounds: () => undefined, setCenter: vi.fn(), setZoom: vi.fn(), panTo: vi.fn() },
    /** The editable shape's corners as Google holds them, once one is on the map. */
    shape: path,
    /** Drag one corner of the editable shape, as a finger on the map would. */
    moveCorner(index: number, to: Point) {
        path[index] = { ...to };
        act(() => { (pathListeners.set_at ?? []).forEach(listener => listener()); });
    },
};

const fakePolygon = (start: Point[]) => {
    path.length = 0;
    start.forEach(p => path.push({ lat: p.lat, lng: p.lng }));
    pathListeners = {};
    return {
        getPath: () => ({
            addListener: (name: string, listener: () => void) => { (pathListeners[name] ??= []).push(listener); },
            getArray: () => path.map(p => ({ lat: () => p.lat, lng: () => p.lng })),
        }),
    };
};

type Props = Record<string, unknown> & { children?: React.ReactNode };

export const fakeGoogleMaps = {
    useJsApiLoader: () => fake.script,
    GoogleMap: ({ children, onLoad, onClick }: Props) => {
        fake.onClick = (onClick as typeof fake.onClick) ?? null;
        React.useEffect(() => { (onLoad as ((map: unknown) => void) | undefined)?.(fake.map); }, []); // eslint-disable-line react-hooks/exhaustive-deps
        return <div data-testid="google-map">{children}</div>;
    },
    Circle: () => null,
    Polyline: () => null,
    Marker: ({ label, icon }: Props) => {
        const text = (label as { text?: string } | undefined)?.text;
        const stroke = (icon as { strokeColor?: string } | undefined)?.strokeColor;
        return text
            ? <span data-testid="map-corner" data-stroke={stroke}>{text}</span>
            : <span data-testid="map-me" />;
    },
    Polygon: ({ paths, options, onLoad }: Props) => {
        const editable = Boolean((options as { editable?: boolean } | undefined)?.editable);
        React.useEffect(() => {
            if (editable) (onLoad as ((p: unknown) => void) | undefined)?.(fakePolygon(paths as Point[]));
        }, []); // eslint-disable-line react-hooks/exhaustive-deps
        return <span data-testid={editable ? 'map-shape-editable' : 'map-shape'} />;
    },
    OverlayViewF: ({ children, position }: Props) => {
        const at = position as Point;
        return <div data-testid="map-overlay" data-lat={at.lat} data-lng={at.lng}>{children}</div>;
    },
};

export const fakeMapsConfig = {
    getGoogleMapsApiKey: () => 'not-a-real-key',
    GOOGLE_MAPS_LIBRARIES: ['geometry'],
    GOOGLE_MAPS_SCRIPT_ID: 'google-map-script',
};

/** Where the phone says it is, and how sure it is (metres). */
export const gps = { lat: 20, lng: 74, accuracy: 5 };

const toPosition = () => ({ coords: { latitude: gps.lat, longitude: gps.lng, accuracy: gps.accuracy }, timestamp: Date.now() }) as GeolocationPosition;

/** A fresh map that loads (or not), and a phone whose GPS answers with `gps`. Call in `beforeEach` with fake timers on. */
export function resetBoundaryWorld(mapLoads = true): void {
    fake.script = { isLoaded: mapLoads, loadError: mapLoads ? undefined : new Error('network') };
    fake.onClick = null;
    fake.map.fitBounds.mockClear();
    path.length = 0;
    pathListeners = {};
    Object.assign(gps, { lat: 20, lng: 74, accuracy: 5 });
    Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
            watchPosition: vi.fn((ok: PositionCallback) => { ok(toPosition()); return 7; }),
            getCurrentPosition: vi.fn((ok: PositionCallback) => ok(toPosition())),
            clearWatch: vi.fn(),
        },
    });
    (window as unknown as { google: unknown }).google = {
        maps: { SymbolPath: { CIRCLE: 0 }, LatLngBounds: class { points: unknown[] = []; extend(p: unknown) { this.points.push(p); } } },
    };
}

/** Stand on a corner and press इथे कोपरा घ्या; `gatherMs` is the screen's CORNER_GATHER_MS. */
export async function walkTo(point: Point, accuracy: number, gatherMs: number): Promise<void> {
    Object.assign(gps, { lat: point.lat, lng: point.lng, accuracy });
    fireEvent.click(screen.getByTestId('boundary-take'));
    await act(async () => { await vi.advanceTimersByTimeAsync(gatherMs); });
}

/** A finger tap on the map. */
export function tapMap(point: Point): void {
    act(() => { fake.onClick?.({ latLng: { lat: () => point.lat, lng: () => point.lng } }); });
}

/** A field of 100 m x 100 m at 20° N: 10,000 m² = 2.47 acres = 98.8 guntha. */
const METRES_PER_DEGREE = (Math.PI * 6_378_137) / 180;
const D_LAT = 100 / METRES_PER_DEGREE;
const D_LNG = D_LAT / Math.cos((20 * Math.PI) / 180);
export const FIELD: Point[] = [
    { lat: 20, lng: 74 },
    { lat: 20 + D_LAT, lng: 74 },
    { lat: 20 + D_LAT, lng: 74 + D_LNG },
    { lat: 20, lng: 74 + D_LNG },
].map(p => ({ lat: Math.round(p.lat * 1e7) / 1e7, lng: Math.round(p.lng * 1e7) / 1e7 }));
