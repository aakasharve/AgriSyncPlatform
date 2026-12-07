// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * Plot boundaries coming down: every phone shows the server's edge, and a change still waiting on this phone wins.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SyncPullResponse } from '../../../../../infrastructure/api/AgriSyncClient';
import { DexieCropsRepository } from '../../../../../infrastructure/storage/DexieCropsRepository';
import { getDatabase, resetDatabase, type MutationQueueStatus } from '../../../../../infrastructure/storage/DexieDatabase';
import { readPlotBoundaries } from '../../../../../infrastructure/storage/plotBoundaryStore';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import type { CropProfile, Plot } from '../../../../../types';
import { reconcileSyncPull } from '../../SyncPullReconciler';
import { reconcilePlotBoundaries } from '../plotBoundariesReconciler';

const FARM = '11111111-1111-4111-8111-111111111111';
const PLOT = '22222222-2222-4222-8222-222222222222';
const AT = '2026-12-07T06:00:00.000Z';
const REQUEST = `set_plot_boundary:${PLOT}:mine`;

const ring = (side: number) => [
    { lat: 20, lng: 74, accuracyMeters: 5, capturedAtUtc: AT },
    { lat: 20 + side, lng: 74, accuracyMeters: 9, capturedAtUtc: AT },
    { lat: 20 + side, lng: 74 + side, accuracyMeters: 4, capturedAtUtc: AT },
];

const serverRow = (over: Record<string, unknown> = {}) => ({
    id: '33333333-3333-4333-8333-333333333333', farmId: FARM, plotId: PLOT, boundary: ring(0.001), areaAcres: 1.4387,
    centreLat: 20.0007, centreLng: 74.0003, source: 'gps_walk', version: 1, createdByUserId: FARM, createdAtUtc: AT, ...over,
});

const pull = (over: Record<string, unknown> = {}) => ({ plots: [], ...over }) as unknown as SyncPullResponse;
const pulledPlot = (areaInAcres: number) => ({ id: PLOT, farmId: FARM, name: 'P1', areaInAcres, createdAtUtc: AT, modifiedAtUtc: AT });

const crop = (plot: Partial<Plot> = {}): CropProfile => ({
    id: 'c1', name: 'Grapes', iconName: 'Sprout', color: 'green', activeScheduleId: null, supportedTasks: [], workflow: [], createdAt: AT,
    plots: [{ id: PLOT, name: 'P1', createdAt: AT, baseline: { totalArea: 2, unit: 'Acre' }, ...plot }],
} as unknown as CropProfile);

const seedPlot = (plot?: Partial<Plot>) => new DexieCropsRepository().save([crop(plot)]);
const plotNow = async () => (await new DexieCropsRepository().getAll())[0].plots[0];
const run = (payload: SyncPullResponse) => reconcilePlotBoundaries(getDatabase(), payload, AT);

async function queue(status: MutationQueueStatus, useAsPlotArea = false) {
    await getDatabase().mutationQueue.add({
        deviceId: 'd', clientRequestId: REQUEST, clientCommandId: REQUEST, mutationType: SyncMutationName.SetPlotBoundary,
        payload: { farmId: FARM, plotId: PLOT, boundary: ring(0.002), source: 'gps_walk', useAsPlotArea },
        status, createdAt: AT, updatedAt: AT, retryCount: 0,
    });
}

/** The plot as the phone left it after queueing: its own shape, and the measured area when he ticked it. */
const mine = (area: number): Partial<Plot> => ({
    baseline: { totalArea: area, unit: 'Acre' },
    geoData: { boundary: ring(0.002), center: { lat: 20.001, lng: 74.001 }, calculatedAreaAcres: 5.75, drawnAt: AT, source: 'gps_walk', clientRequestId: REQUEST },
});

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* none */ }
    await resetDatabase();
});

describe('plot boundaries from the server', () => {
    it('puts the shape and the plot\'s own place on the plot', async () => {
        await seedPlot();
        await run(pull({ plotBoundaries: [serverRow()] }));

        const plot = await plotNow();
        expect(plot.geoData).toMatchObject({ calculatedAreaAcres: 1.4387, serverVersion: 1, source: 'gps_walk', accuracyMeters: 9 });
        expect(plot.geo).toMatchObject({ lat: 20.0007, lon: 74.0003, source: 'measured_boundary' });
        expect(plot.baseline).toEqual({ totalArea: 2, unit: 'Acre' });
    });

    it('takes the plot\'s new area even when its crop cycle did not change in this pull', async () => {
        await seedPlot();
        await run(pull({ plotBoundaries: [serverRow()], plots: [pulledPlot(1.44)] }));
        expect((await plotNow()).baseline).toMatchObject({ totalArea: 1.44, unit: 'Acre' });
    });

    it('keeps his own unit while it still says what the server says', async () => {
        await seedPlot({ baseline: { totalArea: 40, unit: 'Guntha' } });
        await run(pull({ plotBoundaries: [serverRow()], plots: [pulledPlot(1)] }));
        expect((await plotNow()).baseline).toEqual({ totalArea: 40, unit: 'Guntha' });
    });

    it('reaches a plot that appears on the phone after its boundary did', async () => {
        await run(pull({ plotBoundaries: [serverRow()] }));
        await seedPlot();
        await run(pull());
        expect((await plotNow()).geoData).toMatchObject({ serverVersion: 1 });
    });

    it('lets a change still waiting on this phone win, until the server answers', async () => {
        await seedPlot(mine(5.75));
        await queue('PENDING', true);
        await run(pull({ plotBoundaries: [serverRow()], plots: [pulledPlot(2)] }));

        let plot = await plotNow();
        expect(plot.geoData).toMatchObject({ clientRequestId: REQUEST });
        expect(plot.geoData?.serverVersion).toBeUndefined();
        expect((plot.baseline as { totalArea: number }).totalArea).toBeGreaterThan(5);

        await getDatabase().mutationQueue.toCollection().modify({ status: 'APPLIED' });
        await run(pull({ plotBoundaries: [serverRow({ version: 2, areaAcres: 5.75 })], plots: [pulledPlot(5.75)] }));
        plot = await plotNow();
        expect(plot.geoData).toMatchObject({ serverVersion: 2 });
        expect(plot.geoData?.clientRequestId).toBeUndefined();
        expect(plot.baseline).toMatchObject({ totalArea: 5.75 });
    });

    it('does not put an older server shape over a change already sent but not yet downloaded', async () => {
        await run(pull({ plotBoundaries: [serverRow()] }));
        await seedPlot(mine(2));
        await queue('APPLIED');
        await run(pull());
        expect((await plotNow()).geoData).toMatchObject({ clientRequestId: REQUEST });
    });

    it('gives back the server\'s area and shape when the server refused his change', async () => {
        await run(pull({ plotBoundaries: [serverRow()] }));
        await seedPlot(mine(5.75));
        await getDatabase().plots.put({ id: PLOT, farmId: FARM, payload: pulledPlot(2), updatedAt: AT });
        await queue('REJECTED_USER_REVIEW', true);
        await run(pull());

        const plot = await plotNow();
        expect(plot.baseline).toMatchObject({ totalArea: 2, unit: 'Acre' });
        expect(plot.geoData).toMatchObject({ serverVersion: 1 });
    });

    it('takes a removed change off the plot when the server holds no shape', async () => {
        await seedPlot(mine(2));
        await queue('REJECTED_DROPPED');
        await run(pull());
        const plot = await plotNow();
        expect(plot.geoData).toBeUndefined();
        expect(plot.geo).toBeUndefined();
    });

    it('forgets the boundaries of a farm that is no longer his', async () => {
        await run(pull({ plotBoundaries: [serverRow()] }));
        await run(pull({ accessScopes: [{ farmId: FARM, status: 'Revoked' }] }));
        expect((await readPlotBoundaries(getDatabase())).size).toBe(0);
    });

    it('does nothing with an older server and nothing queued', async () => {
        await seedPlot();
        await run(pull());
        expect((await plotNow()).geoData).toBeUndefined();
    });
});

describe('through the whole sync pull', () => {
    it('shows the boundary on a phone downloading the plot for the first time', async () => {
        await reconcileSyncPull({
            serverTimeUtc: AT, nextCursorUtc: AT,
            farms: [{ id: FARM, name: 'F', ownerUserId: FARM, createdAtUtc: AT, modifiedAtUtc: AT }],
            plots: [pulledPlot(1.44)],
            cropCycles: [{ id: '44444444-4444-4444-8444-444444444444', farmId: FARM, plotId: PLOT, cropName: 'Grapes', stage: 'unstated', startDate: '2026-12-01', createdAtUtc: AT, modifiedAtUtc: AT }],
            dailyLogs: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
            plotBoundaries: [serverRow()],
        });

        const plot = (await new DexieCropsRepository().getAll()).flatMap(c => c.plots).find(p => p.id === PLOT);
        expect(plot?.geoData).toMatchObject({ serverVersion: 1, calculatedAreaAcres: 1.4387 });
        expect(plot?.geo).toMatchObject({ source: 'measured_boundary' });
        expect(plot?.baseline).toMatchObject({ totalArea: 1.44, unit: 'Acre' });
    });
});
