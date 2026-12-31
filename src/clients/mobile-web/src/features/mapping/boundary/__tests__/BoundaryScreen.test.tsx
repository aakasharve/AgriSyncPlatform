// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * The boundary screen on a phone where Google's map does not work (key refused, script failed, no network) - walking to
 * each corner must still measure and save - and what it does with the phone's own position.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const maps = vi.hoisted(() => ({
    script: { isLoaded: false, loadError: undefined as Error | undefined },
    asked: 0,
    errorBox: false,
    map: { fitBounds: vi.fn(), getBounds: () => undefined, setCenter: vi.fn(), setZoom: vi.fn(), panTo: vi.fn() },
}));

vi.mock('@react-google-maps/api', () => ({
    useJsApiLoader: () => { maps.asked += 1; return maps.script; },
    GoogleMap: ({ children, onLoad }: { children?: React.ReactNode; onLoad?: (map: unknown) => void }) => {
        React.useEffect(() => { onLoad?.(maps.map); }, []); // eslint-disable-line react-hooks/exhaustive-deps
        return (
            <div data-testid="google-map">
                {maps.errorBox && <div className="gm-err-container">Oops! Something went wrong.</div>}
                {children}
            </div>
        );
    },
    Circle: () => null,
    Marker: () => null,
    Polygon: () => null,
    Polyline: () => null,
}));
vi.mock('../../../../infrastructure/mapping/googleMapsConfig', () => ({
    getGoogleMapsApiKey: () => 'not-a-real-key',
    GOOGLE_MAPS_LIBRARIES: ['geometry'],
    GOOGLE_MAPS_SCRIPT_ID: 'google-map-script',
}));

import { measureBoundary } from '../../../../domain/plotBoundary/boundaryGeometry';
import { resetMapsRefusedForTests } from '../../../../infrastructure/mapping/mapAvailability';
import { BoundaryScreen, CORNER_GATHER_MS } from '../BoundaryScreen';
import { boundaryWords } from '../boundaryWords';

const words = boundaryWords('mr');
const CORNERS = [{ lat: 20, lng: 74 }, { lat: 20.001, lng: 74 }, { lat: 20.001, lng: 74.001 }];

let fix = { ...CORNERS[0], accuracy: 5 };
const toPosition = () => ({ coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy }, timestamp: Date.now() }) as GeolocationPosition;
const geolocation = {
    watchPosition: vi.fn((ok: PositionCallback) => { ok(toPosition()); return 7; }),
    getCurrentPosition: vi.fn((ok: PositionCallback) => ok(toPosition())),
    clearWatch: vi.fn(),
};

const walkTo = async (point: { lat: number; lng: number }, accuracy = 5) => {
    fix = { ...point, accuracy };
    fireEvent.click(screen.getByTestId('boundary-take'));
    await act(async () => { await vi.advanceTimersByTimeAsync(CORNER_GATHER_MS); });
};

const walkTheField = async () => {
    fireEvent.click(screen.getByTestId('boundary-walk'));
    for (const corner of CORNERS) await walkTo(corner);
};

const expectedAcres = (() => {
    const result = measureBoundary(CORNERS);
    if (result.ok === false) throw new Error(result.fault);
    return result.measurement.areaAcres;
})();

const expectMapGoneAndSaid = () => {
    expect(screen.queryByTestId('google-map')).not.toBeInTheDocument();
    expect(screen.queryByText(/Oops/)).not.toBeInTheDocument();
    expect(screen.getByTestId('boundary-sketch')).toBeInTheDocument();
    expect(screen.getByTestId('boundary-map-note')).toHaveTextContent(words.mapUnavailable);
};

beforeEach(() => {
    vi.useFakeTimers();
    resetMapsRefusedForTests();
    maps.script = { isLoaded: false, loadError: undefined };
    maps.asked = 0;
    maps.errorBox = false;
    maps.map.fitBounds.mockClear();
    fix = { ...CORNERS[0], accuracy: 5 };
    geolocation.watchPosition.mockClear();
    geolocation.clearWatch.mockClear();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation });
    (window as unknown as { google: unknown }).google = {
        maps: { SymbolPath: { CIRCLE: 0 }, LatLngBounds: class { points: unknown[] = []; extend(p: unknown) { this.points.push(p); } } },
    };
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('when Google refuses the key on this address', () => {
    it('takes the map away, says so in Marathi only, and walking still measures and saves', async () => {
        maps.script = { isLoaded: true, loadError: undefined };
        const onPlotComplete = vi.fn().mockResolvedValue(true);
        const onDone = vi.fn();
        render(<BoundaryScreen onPlotComplete={onPlotComplete} onDone={onDone} offerUseAsPlotArea recordedAreaAcres={2} />);
        expect(screen.getByTestId('google-map')).toBeInTheDocument();

        act(() => { (window as unknown as { gm_authFailure: () => void }).gm_authFailure(); });

        expectMapGoneAndSaid();
        expect(screen.getByTestId('boundary-draw')).toBeDisabled();

        await walkTheField();
        expect(screen.getByTestId('boundary-count')).toHaveTextContent(words.corners(3));
        expect(screen.getAllByTestId('boundary-sketch-corner')).toHaveLength(3);
        expect(screen.getByTestId('boundary-corner-list').querySelectorAll('li')).toHaveLength(3);
        expect(screen.getByTestId('boundary-area')).toHaveTextContent(words.area(expectedAcres));
        expect(screen.getByTestId('boundary-screen').textContent).not.toMatch(/[A-Za-z]/);

        fireEvent.click(screen.getByTestId('boundary-finish'));
        expect(screen.getByTestId('boundary-use-area')).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByTestId('boundary-recorded')).toHaveTextContent(words.acreGuntha(2));
        expect(screen.getByTestId('boundary-accuracy')).toHaveTextContent(words.accuracyRange(5, 5));
        await act(async () => { fireEvent.click(screen.getByTestId('boundary-save')); });

        expect(onPlotComplete).toHaveBeenCalledTimes(1);
        const [geoData, choice] = onPlotComplete.mock.calls[0];
        expect(geoData).toMatchObject({ source: 'gps_walk', accuracyMeters: 5, calculatedAreaAcres: expectedAcres });
        expect(choice).toMatchObject({ source: 'gps_walk', useAsPlotArea: false });
        expect(choice.points).toHaveLength(3);
        expect(choice.points[0]).toMatchObject({ lat: 20, lng: 74, accuracyMeters: 5 });
        expect(onDone).toHaveBeenCalled();
    });

    it('also catches Google\'s error box when Google does not announce it', async () => {
        maps.script = { isLoaded: true, loadError: undefined };
        maps.errorBox = true;
        await act(async () => { render(<BoundaryScreen onPlotComplete={vi.fn()} />); });
        expectMapGoneAndSaid();
    });
});

describe('when the map cannot be asked for', () => {
    it('shows the outline when the script fails to load', async () => {
        maps.script = { isLoaded: false, loadError: new Error('network') };
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        expectMapGoneAndSaid();
        await walkTheField();
        expect(screen.getByTestId('boundary-area')).toHaveTextContent(words.area(expectedAcres));
    });

    it('does not even ask Google with no network', () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        expect(maps.asked).toBe(0);
        expectMapGoneAndSaid();
        expect(screen.getByTestId('boundary-walk')).toBeEnabled();
    });
});

describe('walking', () => {
    it('refuses a corner while accuracy is worse than 20 m and says why', async () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        fireEvent.click(screen.getByTestId('boundary-walk'));
        await walkTo(CORNERS[0], 35);
        expect(screen.getByTestId('boundary-message')).toHaveTextContent(words.poor(35));
        expect(screen.getByTestId('boundary-count')).toHaveTextContent(words.corners(0));
    });

    it('tells its host when closing would lose corners', async () => {
        const onUnsavedChange = vi.fn();
        render(<BoundaryScreen onPlotComplete={vi.fn()} onUnsavedChange={onUnsavedChange} />);
        expect(onUnsavedChange).toHaveBeenLastCalledWith(false);
        fireEvent.click(screen.getByTestId('boundary-walk'));
        await walkTo(CORNERS[0]);
        expect(onUnsavedChange).toHaveBeenLastCalledWith(true);
    });

    it('takes back the last corner', async () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        await walkTheField();
        fireEvent.click(screen.getByTestId('boundary-undo'));
        expect(screen.getByTestId('boundary-count')).toHaveTextContent(words.corners(2));
        expect(screen.queryByTestId('boundary-area')).not.toBeInTheDocument();
    });

    it('keeps the screen open and says so when the save did not happen', async () => {
        const onDone = vi.fn();
        render(<BoundaryScreen onPlotComplete={vi.fn().mockResolvedValue(false)} onDone={onDone} offerUseAsPlotArea />);
        await walkTheField();
        fireEvent.click(screen.getByTestId('boundary-finish'));
        fireEvent.click(screen.getByTestId('boundary-use-area'));
        await act(async () => { fireEvent.click(screen.getByTestId('boundary-save')); });
        expect(screen.getByTestId('boundary-message')).toHaveTextContent(words.saveFailed);
        expect(onDone).not.toHaveBeenCalled();
    });

    it('asks nothing about the plot\'s area for the farm boundary', async () => {
        const onPlotComplete = vi.fn();
        render(<BoundaryScreen onPlotComplete={onPlotComplete} />);
        await walkTheField();
        fireEvent.click(screen.getByTestId('boundary-finish'));
        expect(screen.queryByTestId('boundary-use-area')).not.toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByTestId('boundary-save')); });
        expect(onPlotComplete.mock.calls[0][1].useAsPlotArea).toBe(false);
    });
});

describe('the result step', () => {
    it('frames the whole outline on the map, and not before', async () => {
        maps.script = { isLoaded: true, loadError: undefined };
        render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        await walkTheField();
        expect(maps.map.fitBounds).not.toHaveBeenCalled(); // walking, the map does not jump

        fireEvent.click(screen.getByTestId('boundary-finish'));

        expect(maps.map.fitBounds).toHaveBeenCalled();
        const [bounds, padding] = maps.map.fitBounds.mock.calls.at(-1)!;
        expect(bounds.points).toEqual(expect.arrayContaining(CORNERS.map(corner => expect.objectContaining(corner))));
        expect(padding).toBeGreaterThanOrEqual(24); // the numbered corner dots are not cut at the edge
    });
});

describe('the phone\'s position', () => {
    it('is shown with the phone\'s own accuracy and watched only while the screen is open', () => {
        const view = render(<BoundaryScreen onPlotComplete={vi.fn()} />);
        expect(screen.getByTestId('boundary-position')).toHaveTextContent(words.youAreHere);
        expect(screen.getByTestId('boundary-position-word')).toHaveTextContent(`${words.accuracyWord.accurate}${words.plusMinus(5)}`);
        expect(screen.getByTestId('boundary-sketch-me')).toBeInTheDocument();
        expect(geolocation.clearWatch).not.toHaveBeenCalled();
        view.unmount();
        expect(geolocation.clearWatch).toHaveBeenCalledWith(7);
    });

    it('offers only to look when the seat may not change the farm\'s setup', () => {
        render(<BoundaryScreen onPlotComplete={vi.fn()} isReadOnly />);
        expect(screen.queryByTestId('boundary-walk')).not.toBeInTheDocument();
        expect(screen.queryByTestId('boundary-draw')).not.toBeInTheDocument();
    });
});
