// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec). `plotDoors.ts` is the contract shared with lane B2:
 * EXACTLY two exports, `openAddPlot(): void` and `startSampleTour(): void`. Lane B2's body replaces this stub at merge, so this
 * test pins only the contract (the two names, no arguments, nothing returned, no throw without a listener) and that each door
 * announces itself on the window - which is all the stub does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as doors from '../plotDoors';

afterEach(() => { vi.restoreAllMocks(); });

describe('plotDoors: the contract with lane B2', () => {
    it('exports exactly openAddPlot and startSampleTour, both functions that take nothing', () => {
        expect(Object.keys(doors).sort()).toEqual(['openAddPlot', 'startSampleTour']);
        expect(typeof doors.openAddPlot).toBe('function');
        expect(typeof doors.startSampleTour).toBe('function');
        expect(doors.openAddPlot.length).toBe(0);
        expect(doors.startSampleTour.length).toBe(0);
    });

    it('each door returns nothing and does not throw when nobody listens', () => {
        expect(doors.openAddPlot()).toBeUndefined();
        expect(doors.startSampleTour()).toBeUndefined();
    });

    it('each door announces itself once on the window, and not the other one', () => {
        const seen: string[] = [];
        const spy = vi.spyOn(window, 'dispatchEvent').mockImplementation((e: Event) => { seen.push(e.type); return true; });
        doors.openAddPlot();
        expect(seen).toEqual(['agrisync:open-add-plot']);
        doors.startSampleTour();
        expect(seen).toEqual(['agrisync:open-add-plot', 'agrisync:start-sample-tour']);
        expect(spy).toHaveBeenCalledTimes(2);
    });
});
