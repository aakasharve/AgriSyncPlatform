// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Saving a plot's boundary: it is queued for the server (it never left the phone), the plot's recorded area changes only
 * when ticked (it was overwritten without asking), the boundary of a plot still on its way waits for the plot, and a
 * refusal is said in his language.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { plotParentsOf } from '../../../../infrastructure/sync/MutationDependency';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { ConflictResolutionService } from '../../../sync/conflict/ConflictResolutionService';
import type { CropProfile, PlotGeoData } from '../../../../types';
import { useCropPlotState } from '../useCropPlotState';

const FARM = '11111111-1111-4111-8111-111111111111';
const PLOT = '22222222-2222-4222-8222-222222222222';

const crops = (plotId: string): CropProfile[] => [{
    id: 'c1', name: 'Grapes', iconName: 'Sprout', color: 'green', activeScheduleId: null, supportedTasks: [], workflow: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    plots: [{ id: plotId, name: 'P1', farmId: FARM, createdAt: '2026-12-01T00:00:00.000Z', baseline: { totalArea: 2, unit: 'Acre' } }],
} as unknown as CropProfile];

const points = [
    { lat: 20, lng: 74, accuracyMeters: 5, capturedAtUtc: '2026-12-07T04:00:00.000Z' },
    { lat: 20.001, lng: 74, accuracyMeters: 8, capturedAtUtc: '2026-12-07T04:01:00.000Z' },
    { lat: 20.001, lng: 74.001, accuracyMeters: 6, capturedAtUtc: '2026-12-07T04:02:00.000Z' },
];
const geoData: PlotGeoData = {
    boundary: points.map(p => ({ lat: p.lat, lng: p.lng })),
    center: { lat: 20.0007, lng: 74.0003 },
    calculatedAreaAcres: 1.4387,
    drawnAt: '2026-12-07T04:03:00.000Z',
    source: 'gps_walk',
    accuracyMeters: 8,
};

async function save(plotId: string, useAsPlotArea: boolean) {
    const onUpdateCrops = vi.fn();
    const { result } = renderHook(() => useCropPlotState({ crops: crops(plotId), onUpdateCrops }));
    let saved = false;
    await act(async () => {
        saved = await result.current.handleSaveMap('c1', plotId, geoData, { points, source: 'gps_walk', useAsPlotArea });
    });
    expect(saved).toBe(true);
    return (onUpdateCrops.mock.calls[0][0] as CropProfile[])[0].plots[0];
}

const queued = () => getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.SetPlotBoundary).toArray();

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* none */ }
    await resetDatabase();
});

describe('saving a plot boundary', () => {
    it('queues set_plot_boundary and leaves the recorded area alone when not ticked', async () => {
        const plot = await save(PLOT, false);

        const rows = await queued();
        expect(rows).toHaveLength(1);
        expect(rows[0].payload).toEqual({ farmId: FARM, plotId: PLOT, boundary: points, source: 'gps_walk', useAsPlotArea: false });
        expect(plot.baseline).toEqual({ totalArea: 2, unit: 'Acre' });
        expect(plot.geoData).toMatchObject({ calculatedAreaAcres: 1.4387, source: 'gps_walk', clientRequestId: rows[0].clientRequestId });
        expect(plot.geo).toMatchObject({ lat: 20.0007, lon: 74.0003, source: 'measured_boundary' });
        // The server's column holds 150 characters.
        expect(rows[0].clientRequestId.length).toBeLessThanOrEqual(150);
    });

    it('takes the measured area as the plot\'s area only when ticked', async () => {
        const plot = await save(PLOT, true);
        expect(plot.baseline).toMatchObject({ totalArea: 1.44, unit: 'Acre' });
        expect((await queued())[0].payload).toMatchObject({ useAsPlotArea: true });
    });

    it('keeps a plot with no server identity on this phone, and marks it', async () => {
        const plot = await save('p_local-only', false);
        expect(await queued()).toHaveLength(0);
        expect(plot.geoData).toMatchObject({ localOnly: true });
    });

    it('waits for its plot when that plot is still on its way', () => {
        expect(plotParentsOf(SyncMutationName.SetPlotBoundary, { plotId: PLOT }))
            .toEqual([{ kind: 'plot', id: PLOT, clientRequestId: `${SyncMutationName.CreatePlot}:${PLOT}` }]);
    });

    it.each([
        ['ShramSafal.Forbidden', 'परवानगी तुम्हाला नाही', 'may not change'],
        ['ShramSafal.PlotBoundaryCrosses.InvalidCommand', 'पुन्हा मोजा', 'Measure it again'],
    ])('says a refusal (%s) in his language', async (errorCode, marathi, english) => {
        await getDatabase().mutationQueue.add({
            deviceId: 'd', clientRequestId: 'set_plot_boundary:x', clientCommandId: 'set_plot_boundary:x',
            mutationType: SyncMutationName.SetPlotBoundary, payload: { plotId: PLOT }, status: 'REJECTED_USER_REVIEW',
            createdAt: geoData.drawnAt, updatedAt: geoData.drawnAt, retryCount: 1, lastError: 'refused', errorCode,
        });
        expect((await ConflictResolutionService.list('mr'))[0].hint).toContain(marathi);
        expect((await ConflictResolutionService.list('en'))[0].hint).toContain(english);
    });
});
