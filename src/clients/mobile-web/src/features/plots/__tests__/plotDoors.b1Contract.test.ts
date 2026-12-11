// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec). `plotDoors.ts` is lane B2's file (the real bodies took
 * the place of lane B1's stub at merge). This test pins only what lane B1's "farm ready" screen depends on: the two names it calls
 * - `openAddPlot()` and `startSampleTour()` - take no arguments, return nothing, do not throw when nobody listens, and leave their
 * request for `PlotsHost`, even when the host is not mounted yet (the first-run screen shows BEFORE the host mounts).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openAddPlot, PLOTS_DOOR_EVENT, settleDoor, startSampleTour, takeWaitingDoor, type PlotsDoor } from '../plotDoors';

beforeEach(() => { settleDoor(); });
afterEach(() => { settleDoor(); });

describe('plotDoors: what the farm-ready screen relies on', () => {
    it('the two doors are functions that take nothing and return nothing, and do not throw with no host mounted', () => {
        expect(typeof openAddPlot).toBe('function');
        expect(typeof startSampleTour).toBe('function');
        expect(openAddPlot.length).toBe(0);
        expect(startSampleTour.length).toBe(0);
        expect(openAddPlot()).toBeUndefined();
        expect(startSampleTour()).toBeUndefined();
    });

    it('a door tapped BEFORE the host exists is kept for it, once, and is the latest one tapped', () => {
        openAddPlot();
        expect(takeWaitingDoor()).toEqual({ kind: 'addPlot' });
        expect(takeWaitingDoor()).toBeNull();
        startSampleTour();
        expect(takeWaitingDoor()).toEqual({ kind: 'sample' });
    });

    it('each door also tells a mounted host on the window, with its own kind', () => {
        const seen: PlotsDoor[] = [];
        const onDoor = (e: Event) => { seen.push((e as CustomEvent<PlotsDoor>).detail); };
        window.addEventListener(PLOTS_DOOR_EVENT, onDoor);
        try {
            openAddPlot();
            startSampleTour();
        } finally {
            window.removeEventListener(PLOTS_DOOR_EVENT, onDoor);
        }
        expect(seen).toEqual([{ kind: 'addPlot' }, { kind: 'sample' }]);
    });
});
