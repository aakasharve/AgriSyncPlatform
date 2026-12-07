/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * A measured edge on the plot: shape and place change, the recorded area does not.
 */
import { describe, expect, it } from 'vitest';
import type { Plot } from '../../types/farm.types';
import { isMeasuredPlotPlace, measuredPlotFor, withMeasuredBoundary, withoutBoundary } from '../plotBoundaryOnPlot';

const plot = (id: string): Plot => ({ id, name: id, createdAt: '2026-12-01T00:00:00.000Z', baseline: { totalArea: 2, unit: 'Acre' } } as Plot);

const measured = {
    boundary: [{ lat: 20, lng: 74 }, { lat: 20.001, lng: 74 }, { lat: 20.001, lng: 74.001 }],
    centre: { lat: 20.0007, lng: 74.0003 },
    areaAcres: 1.4321,
    source: 'gps_walk' as const,
    measuredAtUtc: '2026-12-07T04:00:00.000Z',
    accuracyMeters: 6,
};

describe('withMeasuredBoundary', () => {
    it('writes the shape and the plot\'s own place, and leaves the recorded area alone', () => {
        const next = withMeasuredBoundary(plot('p1'), measured);
        expect(next.geoData).toMatchObject({ calculatedAreaAcres: 1.4321, source: 'gps_walk', accuracyMeters: 6, center: measured.centre });
        expect(next.geo).toMatchObject({ lat: 20.0007, lon: 74.0003, source: 'measured_boundary' });
        expect(next.baseline).toEqual({ totalArea: 2, unit: 'Acre' });
        expect(isMeasuredPlotPlace(next.geo)).toBe(true);
    });

    it('can be taken off again', () => {
        const bare = withoutBoundary(withMeasuredBoundary(plot('p1'), measured));
        expect(bare.geoData).toBeUndefined();
        expect(bare.geo).toBeUndefined();
    });
});

describe('measuredPlotFor', () => {
    it('takes the open plot, else the first measured one, else nothing', () => {
        const a = withMeasuredBoundary(plot('a'), measured);
        const b = withMeasuredBoundary(plot('b'), measured);
        expect(measuredPlotFor([plot('x'), a, b], 'b')?.id).toBe('b');
        expect(measuredPlotFor([plot('x'), a, b], 'x')?.id).toBe('a');
        expect(measuredPlotFor([plot('x')], 'x')).toBeNull();
    });
});
