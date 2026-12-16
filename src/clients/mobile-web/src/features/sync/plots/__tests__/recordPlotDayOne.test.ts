// @vitest-environment jsdom
// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2)
//
// A plot added with "अजून नाही, तयारी चालू आहे": its season starts on the preparation day and says so; it adopts no schedule (nothing
// is reminded before day 1). "लागवड झाली? दिवस १ निवडा" then queues day 1 for the season, and only after it the crop's checked schedule
// counting from day 1. Through the REAL MutationQueue + payload validator over fake-indexeddb.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../../infrastructure/storage/SessionStore';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { setScheduleTemplatesFromReferenceData } from '../../../../infrastructure/reference/TemplateCatalog';
import { SERVER_TEMPLATE } from '../../../scheduler/schedulePage/__tests__/scheduleFixtures';
import { PENDING_PLOT_REGISTRATIONS_KEY, cropCycleIdForPlot, registerNewPlotOnServer } from '../registerNewPlotOnServer';
import { dayOneOfRegistration, readPendingPlotRegistrations } from '../pendingPlots';
import { plotWithDayOne, recordPlotDayOne } from '../recordPlotDayOne';
import type { Plot } from '../../../../types';

const FARM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLOT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CHECKED = '10000000-0000-4000-8000-000000000003';
const TODAY = '2026-12-16';
const checkedRow = {
    ...SERVER_TEMPLATE, id: CHECKED, name: 'Grapes - Expert Schedule', cropType: 'Grapes', versionHash: 'h', ownerType: 'EXPERT', hasStoredDays: true,
    check: { state: 'Checked', checkerDisplayName: 'श्रमसफल कृषी तज्ज्ञ', checkedAtUtc: '2026-11-08T05:00:00Z', note: null },
};

/** A plot added during land preparation: the preparation day kept, no start date (no day 1 yet). */
const prepPlot = (over: Partial<Plot> = {}): Plot => ({
    id: PLOT,
    name: 'नवीन बाग',
    landPrep: { startedAt: '2026-12-10' },
    createdAt: '2026-12-10T06:00:00.000Z',
    baseline: { totalArea: 20, unit: 'Guntha' },
    schedule: { id: 'sch_x', plotId: PLOT, templateId: '', referenceType: 'PLANTING', referenceDate: '', stageOverrides: [], expectationOverrides: [] },
    ...over,
} as Plot);

const queue = async () => (await getDatabase().mutationQueue.toArray()).sort((a, b) => (a.id as number) - (b.id as number));

describe('a plot added during land preparation', () => {
    beforeEach(async () => {
        await resetDatabase();
        const db = getDatabase();
        await Promise.all([db.mutationQueue.clear(), db.cropCycles.clear(), db.plots.clear(), db.scheduleSubscriptions.clear(), db.uiPrefs.delete(PENDING_PLOT_REGISTRATIONS_KEY)]);
        setScheduleTemplatesFromReferenceData([checkedRow]);
        SessionStore.setCurrentFarmId(FARM);
    });
    afterEach(() => { SessionStore.clearCurrentFarmId(); setScheduleTemplatesFromReferenceData([]); });

    it('sends a season starting on the preparation day, says it began with preparation, and adopts nothing', async () => {
        expect(await registerNewPlotOnServer({ plot: prepPlot(), cropName: 'Grapes' })).toBe('queued');
        const rows = await queue();
        expect(rows.map(r => r.mutationType)).toEqual([SyncMutationName.CreatePlot, SyncMutationName.CreateCropCycle]);
        expect(rows[1].payload).toMatchObject({ startDate: '2026-12-10', preparationStartedOn: '2026-12-10' });
        expect((rows[1].payload as Record<string, unknown>).dayOneOn).toBeUndefined();
        const [reg] = await readPendingPlotRegistrations();
        expect(dayOneOfRegistration(reg)).toBeNull();
    });

    it('a plot told with day 1 AND an earlier preparation day sends both; its season still starts on the preparation day', async () => {
        await registerNewPlotOnServer({ plot: prepPlot({ startDate: '2026-12-14' }), cropName: 'Grapes', schedule: { templateId: CHECKED, referenceDate: '2026-12-14' } });
        const rows = await queue();
        expect(rows[1].payload).toMatchObject({ startDate: '2026-12-10', preparationStartedOn: '2026-12-10', dayOneOn: '2026-12-14' });
        expect(rows[2].mutationType).toBe(SyncMutationName.AdoptSchedule);
        expect(rows[2].payload).toMatchObject({ referenceDate: '2026-12-14' });
    });

    it('an ordinary plot sends neither new key (as every older phone)', async () => {
        await registerNewPlotOnServer({ plot: prepPlot({ landPrep: undefined, startDate: '2026-12-14' }), cropName: 'Grapes' });
        const payload = (await queue())[1].payload as Record<string, unknown>;
        expect(payload.startDate).toBe('2026-12-14');
        expect('preparationStartedOn' in payload).toBe(false);
        expect('dayOneOn' in payload).toBe(false);
    });

    it('"दिवस १ निवडा": day 1 is queued for the season, THEN the checked schedule counting from day 1', async () => {
        await registerNewPlotOnServer({ plot: prepPlot(), cropName: 'Grapes' });
        expect(await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-15', todayKey: TODAY })).toBe('queued');
        const rows = await queue();
        expect(rows.map(r => r.mutationType)).toEqual([
            SyncMutationName.CreatePlot, SyncMutationName.CreateCropCycle, SyncMutationName.CropcycleDayOneSet, SyncMutationName.AdoptSchedule,
        ]);
        const cycleId = await cropCycleIdForPlot(PLOT);
        expect(rows[2].payload).toEqual({ cropCycleId: cycleId, farmId: FARM, plotId: PLOT, dayOneOn: '2026-12-15' });
        expect(rows[2].clientRequestId).toBe(`cropcycle.day_one.set:${cycleId}`);
        expect(rows[3].payload).toMatchObject({ cropCycleId: cycleId, scheduleTemplateId: CHECKED, referenceDate: '2026-12-15' });
        const [reg] = await readPendingPlotRegistrations();
        expect(reg.dayOneOn).toBe('2026-12-15');
        expect(dayOneOfRegistration(reg)).toBe('2026-12-15');
    });

    it('asking twice queues ONE day 1 row', async () => {
        await registerNewPlotOnServer({ plot: prepPlot(), cropName: 'Grapes' });
        await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-15', todayKey: TODAY });
        await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-15', todayKey: TODAY });
        expect((await queue()).filter(r => r.mutationType === SyncMutationName.CropcycleDayOneSet)).toHaveLength(1);
    });

    it('a day 1 before the preparation day or after today is refused and nothing is queued', async () => {
        await registerNewPlotOnServer({ plot: prepPlot(), cropName: 'Grapes' });
        expect(await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-09', todayKey: TODAY })).toBe('bad-day');
        expect(await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-17', todayKey: TODAY })).toBe('bad-day');
        expect((await queue()).map(r => r.mutationType)).toEqual([SyncMutationName.CreatePlot, SyncMutationName.CreateCropCycle]);
    });

    it('a plot not in preparation is not asked; a plot with no season anywhere is told so', async () => {
        expect(await recordPlotDayOne({ plot: prepPlot({ startDate: '2026-12-12' }), cropName: 'Grapes', dayOneKey: '2026-12-15', todayKey: TODAY })).toBe('not-in-preparation');
        expect(await recordPlotDayOne({ plot: prepPlot(), cropName: 'Grapes', dayOneKey: '2026-12-15', todayKey: TODAY })).toBe('no-season');
        expect(await queue()).toEqual([]);
    });

    it('the plot on screen after day 1: day 1 is its start and the checked schedule counts from it', () => {
        const after = plotWithDayOne(prepPlot(), 'Grapes', '2026-12-15');
        expect(after.startDate).toBe('2026-12-15');
        expect(after.landPrep?.startedAt).toBe('2026-12-10');
        expect(after.schedule).toMatchObject({ templateId: CHECKED, referenceDate: '2026-12-15' });
    });
});
