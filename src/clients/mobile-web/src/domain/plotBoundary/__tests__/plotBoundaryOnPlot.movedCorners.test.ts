/**
 * spec: r18-build-plan-2026-12-31 (Task W9.3, D-245; doctrine P4)
 *
 * A walked boundary whose corner was fixed on the map: the server keeps that corner with no accuracy (it was placed, not
 * read). The plot the phone shows remembers which corners those are, so the saved-boundary screen can say so. Only a
 * corner that SAYS it has no accuracy counts; a corner with no accuracy key at all is not guessed to be one.
 */
import { describe, expect, it } from 'vitest';
import type { Plot } from '../../types/farm.types';
import { withMeasuredBoundary } from '../plotBoundaryOnPlot';

const plot = { id: 'p1', name: 'p1', createdAt: '2026-12-01T00:00:00.000Z', baseline: { totalArea: 1, unit: 'Acre' } } as Plot;

const corner = (lat: number, accuracyMeters: number | null) => ({ lat, lng: 74, accuracyMeters });
const base = {
    centre: { lat: 20.0005, lng: 74.0005 },
    areaAcres: 1.04,
    measuredAtUtc: '2026-12-30T05:00:00.000Z',
    accuracyMeters: 6,
};

describe('withMeasuredBoundary: corners fixed on the map', () => {
    it('pulled ring with a null-accuracy corner sets cornersMovedOnMap', () => {
        const next = withMeasuredBoundary(plot, {
            ...base,
            source: 'gps_walk',
            boundary: [corner(20, 5), corner(20.001, 6), corner(20.002, null), corner(20.003, 4)],
        });
        expect(next.geoData?.cornersMovedOnMap).toEqual([2]);
        // The shape kept on the plot is still plain corners.
        expect(next.geoData?.boundary[2]).toEqual({ lat: 20.002, lng: 74 });
    });

    it('marks nothing on a ring drawn on the map, where every corner was placed', () => {
        const next = withMeasuredBoundary(plot, {
            ...base,
            accuracyMeters: null,
            source: 'map_drawn',
            boundary: [corner(20, null), corner(20.001, null), corner(20.002, null)],
        });
        expect(next.geoData?.cornersMovedOnMap).toBeUndefined();
    });

    it('marks nothing when every corner was walked, or when the corners carry no accuracy key at all', () => {
        const walked = withMeasuredBoundary(plot, { ...base, source: 'gps_walk', boundary: [corner(20, 5), corner(20.001, 6), corner(20.002, 7)] });
        expect(walked.geoData?.cornersMovedOnMap).toBeUndefined();
        const plain = withMeasuredBoundary(plot, {
            ...base,
            source: 'gps_walk',
            boundary: [{ lat: 20, lng: 74 }, { lat: 20.001, lng: 74 }, { lat: 20.002, lng: 74 }],
        });
        expect(plain.geoData?.cornersMovedOnMap).toBeUndefined();
    });
});
