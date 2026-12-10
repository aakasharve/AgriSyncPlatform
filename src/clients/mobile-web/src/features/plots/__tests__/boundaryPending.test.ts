/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - a plot without its OWN measured boundary is "pending".
 * One rule, read by the settings row, the plot card, the weather stamp and the voice save.
 */
import { describe, it, expect } from 'vitest';
import type { CropProfile, LogScope, Plot } from '../../../types';
import { BoundaryPendingError, isBoundaryPending, pendingPlotsInScope, measuredPlaceOf } from '../boundaryPending';

const measured = (id: string): Plot => ({
    id, name: `P-${id}`, baseline: { totalArea: 1, unit: 'Acre' },
    geoData: { boundary: [{ lat: 1, lng: 1 }, { lat: 1, lng: 2 }, { lat: 2, lng: 2 }], center: { lat: 1.5, lng: 1.7 }, calculatedAreaAcres: 1, drawnAt: '2026-12-10T00:00:00Z', source: 'gps_walk' },
} as unknown as Plot);
const unmeasured = (id: string): Plot => ({ id, name: `P-${id}`, baseline: { totalArea: 2, unit: 'Acre' } } as unknown as Plot);

const crops: CropProfile[] = [{ id: 'c1', name: 'Grapes', plots: [measured('a'), unmeasured('b')] } as unknown as CropProfile];
const scopeOf = (plotIds: string[], cropIds: string[] = ['c1']): LogScope => ({ selectedPlotIds: plotIds, selectedCropIds: cropIds, mode: 'single', applyPolicy: 'SHARED' } as unknown as LogScope);

describe('isBoundaryPending', () => {
    it('is true for a plot with no measured boundary, false once it has one', () => {
        expect(isBoundaryPending(unmeasured('b'))).toBe(true);
        expect(isBoundaryPending(measured('a'))).toBe(false);
    });

    it('a place typed or guessed (plot.geo without a boundary) does not make it measured', () => {
        const withGuessPlace = { ...unmeasured('g'), geo: { lat: 19, lon: 73, source: 'google_maps' } } as unknown as Plot;
        expect(isBoundaryPending(withGuessPlace)).toBe(true);
    });
});

describe('pendingPlotsInScope', () => {
    it('lists only the chosen plots that are pending, with their crop', () => {
        expect(pendingPlotsInScope(scopeOf(['a', 'b']), crops)).toEqual([{ cropId: 'c1', plotId: 'b', plotName: 'P-b' }]);
    });

    it('is empty for the whole farm and for measured plots', () => {
        expect(pendingPlotsInScope(scopeOf([], ['FARM_GLOBAL']), crops)).toEqual([]);
        expect(pendingPlotsInScope(scopeOf(['a']), crops)).toEqual([]);
    });

    it('a plot this phone does not know is not called pending (nothing is guessed)', () => {
        expect(pendingPlotsInScope(scopeOf(['nobody']), crops)).toEqual([]);
    });
});

describe('measuredPlaceOf', () => {
    it('uses the plot\'s measured place, else the middle of its boundary, never anything else', () => {
        const place = measuredPlaceOf(measured('a'));
        expect(place).toMatchObject({ lat: 1.5, lon: 1.7, source: 'measured_boundary' });
        expect(measuredPlaceOf(unmeasured('b'))).toBeNull();
    });
});

describe('BoundaryPendingError', () => {
    it('carries the plots and is recognised by name, not only by class', () => {
        const err = new BoundaryPendingError([{ cropId: 'c1', plotId: 'b', plotName: 'P-b' }]);
        expect(err).toBeInstanceOf(Error);
        expect(err.plots).toHaveLength(1);
        expect(err.name).toBe('BoundaryPendingError');
    });
});
