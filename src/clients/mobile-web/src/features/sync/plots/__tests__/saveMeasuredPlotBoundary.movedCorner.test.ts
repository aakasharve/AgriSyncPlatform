/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W9: a walked corner fixed on the map shows as fixed at once, not only after sync)
 */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../plotFarmIndex', () => ({ readPlotFarmIndex: vi.fn(async () => null) }));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) },
}));

import type { BoundaryPoint } from '../../../../domain/plotBoundary/boundaryGeometry';
import type { Plot, PlotGeoData } from '../../../../domain/types/farm.types';
import { saveMeasuredPlotBoundary } from '../saveMeasuredPlotBoundary';

const walked = (lat: number, lng: number): BoundaryPoint => ({ lat, lng, accuracyMeters: 6, capturedAtUtc: '2026-12-31T08:00:00Z' });
const placed = (lat: number, lng: number): BoundaryPoint => ({ lat, lng, accuracyMeters: null, capturedAtUtc: null });

const points: BoundaryPoint[] = [walked(18.5, 73.8), walked(18.5, 73.801), placed(18.501, 73.801), walked(18.501, 73.8)];

const geoData: PlotGeoData = {
    boundary: points.map(p => ({ lat: p.lat, lng: p.lng })),
    center: { lat: 18.5005, lng: 73.8005 },
    calculatedAreaAcres: 2.47,
    drawnAt: '2026-12-31T08:05:00Z',
    source: 'gps_walk',
    accuracyMeters: 6,
} as PlotGeoData;

// A plot with no server id: nothing is queued, the shape stays on this phone (no outbox or network in this test).
const plot = { id: 'local-plot-1', name: 'प्लॉट ३' } as unknown as Plot;

describe('saveMeasuredPlotBoundary: a walked corner fixed on the map', () => {
    it('is marked as fixed on the map straight away', async () => {
        const apply = await saveMeasuredPlotBoundary({
            plot,
            geoData,
            choice: { points, source: 'gps_walk', useAsPlotArea: false },
            openFarmId: null,
        });

        expect(apply(plot).geoData?.cornersMovedOnMap).toEqual([2]);
    });

    it('marks nothing when every corner was walked', async () => {
        const allWalked = points.map(p => ({ ...p, accuracyMeters: 6, capturedAtUtc: '2026-12-31T08:00:00Z' }));
        const apply = await saveMeasuredPlotBoundary({
            plot,
            geoData,
            choice: { points: allWalked, source: 'gps_walk', useAsPlotArea: false },
            openFarmId: null,
        });

        expect(apply(plot).geoData?.cornersMovedOnMap).toBeUndefined();
    });
});
