/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; architect condition C5)
 *
 * SAMPLE PLOTS NEVER REACH THE SERVER. The real chain a farmer's tap runs, over real Dexie (fake-indexeddb): a record spoken "on" a
 * sample plot is anchored to the whole farm in `LogCommandServiceImpl`, saved, queued by the real `enqueueLogsForSync`, and the queued
 * payload is read back: scope=Farm, no plot, no phone-only plot id ANYWHERE in the outbox, and it is not dropped when the app has no
 * farm context (it takes the farm the sample was made on).
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { LogCommandServiceImpl } from '../../../application/services/LogCommandService';
import { DexieLogsRepository } from '../../../infrastructure/storage/DexieLogsRepository';
import { enqueueLogsForSync } from '../../logs/services/logSyncMutationService';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { validatePayload } from '../../../infrastructure/sync/PayloadValidator';
import { ensureSamplePlots, readSamplePlots, renameSamplePlot, anchorSampleScope, isSamplePlotId } from '../samplePlots';
import type { AgriLogResponse, CropProfile, FarmerProfile, LogScope } from '../../../types';

vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn().mockResolvedValue(undefined) } }));

const FARM_ID = 'f0000000-0000-4000-8000-000000000001';
const SAMPLE_FARM_ID = 'f0000000-0000-4000-8000-0000000000aa';
let currentFarmId: string | null = FARM_ID;
vi.mock('../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => currentFarmId, setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

const crops: CropProfile[] = [];
const profile = { activeOperatorId: 'owner' } as unknown as FarmerProfile;
const sampleScope = (id: string): LogScope => ({ selectedPlotIds: [id], selectedCropIds: ['sample-crop'], mode: 'single', applyPolicy: 'SHARED' } as unknown as LogScope);
const said = (): AgriLogResponse => ({
    summary: 'आज पाच मजूर होते', dayOutcome: 'WORK_RECORDED', fullTranscript: 'आज पाच मजूर होते',
    cropActivities: [], irrigation: [], inputs: [], machinery: [],
    labour: [{ id: 'l1', type: 'HIRED', engagementType: 'hired_daily', count: 5, sourceText: 'पाच मजूर' }],
} as unknown as AgriLogResponse);

async function seedFarm() {
    const db = getDatabase();
    await db.farms.bulkPut([FARM_ID, SAMPLE_FARM_ID].map(id => ({ id, payload: { id }, updatedAt: '2026-12-01T00:00:00.000Z' })) as never);
}

async function speakOnSample(plotId: string) {
    const service = new LogCommandServiceImpl(DexieLogsRepository.getInstance());
    const logs = await service.createFromVoice(said(), sampleScope(plotId), crops, profile);
    await service.confirmAndSave(logs);
    const outcome = await enqueueLogsForSync(logs);
    await new Promise(resolve => setTimeout(resolve, 0));
    return { logs, outcome };
}

beforeEach(async () => {
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.logs.clear(), db.farms.clear(), db.uiPrefs.clear()]);
    localStorage.clear();
    currentFarmId = FARM_ID;
    await seedFarm();
});

describe('the sample plots themselves', () => {
    it('are two, made once, marked by their id, and only the name can change', async () => {
        const made = await ensureSamplePlots(FARM_ID);
        expect(made).toHaveLength(2);
        expect(made.every(p => isSamplePlotId(p.id))).toBe(true);
        expect((await ensureSamplePlots(FARM_ID)).map(p => p.id)).toEqual(made.map(p => p.id));

        const renamed = await renameSamplePlot(made[0].id, '  माझा नमुना  ');
        expect(renamed[0].name).toBe('माझा नमुना');
        expect(renamed[0].id).toBe(made[0].id);
        expect((await renameSamplePlot(made[0].id, '   '))[0].name).toBe('माझा नमुना'); // an empty name changes nothing
        expect((await readSamplePlots())[0].name).toBe('माझा नमुना');
    });

    it('an unreadable stored value is no samples, never a crash', async () => {
        await getDatabase().uiPrefs.put({ key: 'agrisync_sample_plots_v1', value: { version: 9, plots: 'garbage' } });
        expect(await readSamplePlots()).toEqual([]);
    });

    it('are never written into the farm\'s plots or crops, nor queued by making them', async () => {
        await ensureSamplePlots(FARM_ID);
        expect(await getDatabase().plots.count()).toBe(0);
        expect(await getDatabase().crops.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
    });
});

describe('anchorSampleScope', () => {
    it('moves a scope that names only a sample plot to the whole farm', () => {
        const { scope, anchored } = anchorSampleScope(sampleScope('sample-plot-grape'));
        expect(anchored).toBe(true);
        expect(scope.selectedPlotIds).toEqual([]);
        expect(scope.selectedCropIds).toEqual(['FARM_GLOBAL']);
    });

    it('drops only the sample ids when a real plot is chosen with it, and leaves any other scope alone', () => {
        const mixed = { ...sampleScope('sample-plot-pom'), selectedPlotIds: ['sample-plot-pom', 'real-1'], selectedCropIds: ['c1'] } as LogScope;
        expect(anchorSampleScope(mixed).scope.selectedPlotIds).toEqual(['real-1']);
        const real = { ...sampleScope('x'), selectedPlotIds: ['real-1'] } as LogScope;
        expect(anchorSampleScope(real)).toEqual({ scope: real, anchored: false });
    });
});

describe('C5 - speech on a sample plot reaches /sync/push as the whole farm', () => {
    it('is queued, scope=Farm, no plot, no phone-only plot id anywhere in the outbox, and valid against the contract', async () => {
        const [sample] = await ensureSamplePlots(FARM_ID);
        const { logs, outcome } = await speakOnSample(sample.id);

        expect(logs).toHaveLength(1);
        expect(logs[0].context.selection[0].cropId).toBe('FARM_GLOBAL');
        expect(logs[0].context.selection[0].selectedPlotIds).toEqual([]);
        expect(outcome.queuedLogIds).toEqual([logs[0].id]);
        expect(outcome.skippedLogIds).toEqual([]);

        const rows = await getDatabase().mutationQueue.toArray();
        const create = rows.filter(r => r.mutationType === SyncMutationName.CreateDailyLog);
        expect(create).toHaveLength(1);
        const payload = create[0].payload as { farmId: string; scope?: string; plotIds?: string[]; plotId?: string; cropCycleId?: string };
        expect(payload.scope).toBe('Farm');
        expect(payload.plotIds).toEqual([]);
        expect(payload.plotId).toBeUndefined();
        expect(payload.cropCycleId).toBeUndefined();
        expect(payload.farmId).toBe(FARM_ID);
        // No phone-only id of a sample plot is in ANY queued row (a stamp, a content block, a money line).
        expect(JSON.stringify(rows)).not.toContain('sample-plot-');
        expect(JSON.stringify(logs)).not.toContain('sample-plot-');
        expect(validatePayload(SyncMutationName.CreateDailyLog, create[0].payload).ok).toBe(true);
    });

    it('with NO farm context on the phone it is not dropped: it takes the farm the sample was made on', async () => {
        const [sample] = await ensureSamplePlots(SAMPLE_FARM_ID);
        currentFarmId = null;
        const { outcome } = await speakOnSample(sample.id);

        expect(outcome.skippedLogIds).toEqual([]);
        expect(outcome.queuedLogIds).toHaveLength(1);
        const create = (await getDatabase().mutationQueue.toArray()).filter(r => r.mutationType === SyncMutationName.CreateDailyLog);
        expect((create[0].payload as { farmId: string }).farmId).toBe(SAMPLE_FARM_ID);
    });

    it('while a farm IS open, that farm wins over the farm the sample was made on', async () => {
        const [sample] = await ensureSamplePlots(SAMPLE_FARM_ID);
        const { outcome } = await speakOnSample(sample.id);
        expect(outcome.queuedLogIds).toHaveLength(1);
        const create = (await getDatabase().mutationQueue.toArray()).filter(r => r.mutationType === SyncMutationName.CreateDailyLog);
        expect((create[0].payload as { farmId: string }).farmId).toBe(FARM_ID);
    });
});

describe('Sample_record_sends_flag - control-room pilot T5 (trusted-control-room-2026-11-20)', () => {
    async function speakOn(scope: LogScope) {
        const service = new LogCommandServiceImpl(DexieLogsRepository.getInstance());
        const logs = await service.createFromVoice(said(), scope, crops, profile);
        await service.confirmAndSave(logs);
        await enqueueLogsForSync(logs);
        await new Promise(resolve => setTimeout(resolve, 0));
        const create = (await getDatabase().mutationQueue.toArray()).filter(r => r.mutationType === SyncMutationName.CreateDailyLog);
        return { logs, create };
    }

    it('a record spoken on a sample plot is queued with fromSamplePlot: true, and the contract accepts it', async () => {
        const [sample] = await ensureSamplePlots(FARM_ID);
        const { logs, create } = await speakOn(sampleScope(sample.id));

        expect(logs[0].fromSamplePlot).toBe(true);
        expect((await getDatabase().logs.get(logs[0].id))?.log.fromSamplePlot).toBe(true); // saved on the phone too, so a re-send keeps it
        expect(create).toHaveLength(1);
        expect((create[0].payload as { fromSamplePlot?: unknown }).fromSamplePlot).toBe(true);
        expect(validatePayload(SyncMutationName.CreateDailyLog, create[0].payload).ok).toBe(true);
    });

    it('the same words said on the whole farm send NO fromSamplePlot key at all (never false, never null)', async () => {
        const farmScope = anchorSampleScope(sampleScope('sample-plot-grape')).scope; // the whole-farm scope, chosen directly
        const { logs, create } = await speakOn(farmScope);

        expect(logs[0].fromSamplePlot).toBeUndefined();
        expect(create).toHaveLength(1);
        expect(Object.prototype.hasOwnProperty.call(create[0].payload, 'fromSamplePlot')).toBe(false);
    });
});
