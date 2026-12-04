// @vitest-environment jsdom
/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - experiments AS THIS PHONE KNOWS THEM: the server cache with this phone's unanswered changes laid
 * over it (P10: queued intent is marked pending, never drawn as saved), and the Sathi work that waits for the network. An offline observation survives
 * a restart, is structured ONCE when online, and stays unreviewed (only the farmer's own review makes a reading count).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { addObservation, createExperiment, recordObservationForSathi } from '../experimentCommands';
import { getLocalExperiment, getLocalExperiments } from '../experimentsLocal';
import { runFisPending, type FisPendingApi } from '../fisPendingWorker';
import { AT, EXP, FARM, HASH, PLOT, reading, serverExperiment } from './fisFixtures';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';

const pull = (experiments: unknown) => ({ experiments } as unknown as SyncPullResponse);
const queued = async (type: string) => getDatabase().mutationQueue.where('mutationType').equals(type).toArray();

const sathiApi = (): FisPendingApi & { fisObservation: ReturnType<typeof vi.fn> } => ({
    fisQuestions: vi.fn(),
    fisDraft: vi.fn(),
    fisObservation: vi.fn().mockResolvedValue({ reading, source: 'sathi', promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }),
});

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([
        db.mutationQueue.clear(), db.fisDrafts.clear(), db.fisPendingAi.clear(), db.experiments.clear(), db.experimentVersions.clear(),
        db.experimentObservations.clear(), db.experimentReadings.clear(), db.experimentReviews.clear(), db.appMeta.clear(),
    ]);
});

describe('experiments as this phone knows them', () => {
    it('queued create shows as pending before the pull', async () => {
        const db = getDatabase();
        const id = await createExperiment(db, { farmId: FARM, plotId: PLOT, cropCycleId: null, ideaText: 'आंबवलेलं सोयाबीन', ideaMode: 'typed', startKind: 'now' });
        const list = await getLocalExperiments(db, { plotId: PLOT });
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ id, pending: true, status: 'idea', ideaText: 'आंबवलेलं सोयाबीन', version: null, versionNo: 0, displayNo: 1 });
        expect(await getLocalExperiments(db, { plotId: '99999999-9999-4999-8999-999999999999' })).toHaveLength(0);
    });

    it('pull replaces cache but keeps the queued observation visible', async () => {
        const db = getDatabase();
        await db.transaction('rw', [db.experiments, db.experimentVersions, db.experimentAnswers, db.experimentObservations, db.experimentReadings, db.experimentReviews, db.experimentLogLinks, db.appMeta], () => reconcileExperiments(db, pull([serverExperiment()])));
        const obsId = await addObservation({ experimentId: EXP, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: '३१२ ग्रॅम', saidMode: 'typed', outcome: 'base', followUp: null, reading: null, reviewed: false, stamp: null });
        // the next pull still has no such observation (the server has not answered): the cache is replaced, the queued one stays visible
        await reconcileExperiments(db, pull([serverExperiment({ ideaText: 'नवं नाव' })]));
        const e = await getLocalExperiment(db, EXP);
        expect(e?.ideaText).toBe('नवं नाव');
        expect(e?.pending).toBe(true);
        expect(e?.versionNo).toBe(1);
        expect(e?.observations.map(o => [o.id, o.pending, o.reviewed, o.said])).toEqual([[obsId, true, false, '३१२ ग्रॅम']]);
    });

    it('carries the next plan point due from the local day', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, pull([serverExperiment()]));
        expect((await getLocalExperiment(db, EXP, '2026-12-02'))?.nextDue).toMatchObject({ planItemId: 'p2', day: 7, date: '2026-12-07' });
    });

    it('a server observation is reviewed only by the farmer: at record, or a keep review', async () => {
        const db = getDatabase();
        const obs = (id: string, extra: Record<string, unknown>) => ({
            id, source: 'farmer', dailyLogId: null, planItemId: 'p1', dayNumber: 0, byUserId: null, recordedAtUtc: AT, said: 'x', saidMode: 'typed',
            outcome: 'base', reading, reviewedAtRecord: false, latestReview: null, ...extra,
        });
        await reconcileExperiments(db, pull([serverExperiment({ observations: [
            obs('aaaaaaaa-0000-4000-8000-000000000001', { reviewedAtRecord: true }),
            obs('aaaaaaaa-0000-4000-8000-000000000002', { latestReview: { decision: 'keep', outcome: 'up', byUserId: null, atUtc: AT } }),
            obs('aaaaaaaa-0000-4000-8000-000000000003', { source: 'work_log', dailyLogId: 'bbbbbbbb-0000-4000-8000-000000000001' }),
            obs('aaaaaaaa-0000-4000-8000-000000000004', { latestReview: { decision: 'notThis', outcome: null, byUserId: null, atUtc: AT } }),
        ] })]));
        const e = await getLocalExperiment(db, EXP);
        expect(e?.observations.map(o => o.reviewed)).toEqual([true, true, false, false]);
        expect(e?.observations[2].source).toBe('work_log');
        expect(e?.observations[0].reading?.measurements[0].value).toBe('३१२ ग्रॅम');
    });
});

describe('Sathi work waiting for the network', () => {
    it('offline observation survives a reopen and is structured once when online, unreviewed', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, pull([serverExperiment()]));
        const obsId = await recordObservationForSathi(db, {
            experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: null, saidMode: 'voice', outcome: 'base',
            followUp: null, audio: new Blob(['voice'], { type: 'audio/webm' }), language: 'mr',
        });
        expect((await getLocalExperiment(db, EXP))?.sathiPending).toBe(true);
        expect((await getLocalExperiment(db, EXP))?.observations.map(o => o.id)).toEqual([obsId]);

        db.close();
        await db.open();

        const api = sathiApi();
        const transcribe = vi.fn().mockResolvedValue('तीनशे बारा ग्रॅम');
        await runFisPending(db, api, { transcribe, isOnline: () => true });
        await runFisPending(db, api, { transcribe, isOnline: () => true });

        expect(transcribe).toHaveBeenCalledTimes(1);
        expect(api.fisObservation).toHaveBeenCalledTimes(1);
        expect(api.fisObservation.mock.calls[0][0]).toMatchObject({ farmId: FARM, experimentId: EXP, observationId: obsId, said: 'तीनशे बारा ग्रॅम', designKind: 'comparative' });
        const adds = await queued(SyncMutationName.ExperimentObservationAdd);
        expect(adds.map(r => [r.clientRequestId, (r.payload as { said: string }).said, (r.payload as { reviewed: boolean }).reviewed])).toEqual([[obsId, 'तीनशे बारा ग्रॅम', false]]);
        const structures = await queued(SyncMutationName.ExperimentObservationStructure);
        expect(structures).toHaveLength(1);
        const e = await getLocalExperiment(db, EXP);
        expect(e?.sathiPending).toBe(false);
        expect(e?.observations[0]).toMatchObject({ id: obsId, reviewed: false, pending: true });
        expect(e?.observations[0].reading?.measurements).toHaveLength(1);
    });

    it('a restart mid-structure reuses the same readingId', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, pull([serverExperiment()]));
        await recordObservationForSathi(db, {
            experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: '३१२ ग्रॅम', saidMode: 'typed', outcome: 'base',
            followUp: null, audio: null, language: 'mr',
        });
        const api = sathiApi();
        api.fisObservation.mockRejectedValueOnce(new Error('network gone mid-call'));
        await runFisPending(db, api, { isOnline: () => true });
        const [row] = await db.fisPendingAi.toArray();
        expect(row.readingId).toMatch(/^[0-9a-f-]{36}$/);
        expect(row.status).toBe('waiting');
        expect(await queued(SyncMutationName.ExperimentObservationStructure)).toHaveLength(0);

        await runFisPending(db, api, { isOnline: () => true });
        const structures = await queued(SyncMutationName.ExperimentObservationStructure);
        expect(structures.map(r => r.clientRequestId)).toEqual([row.readingId]);
    });

    it('offline, nothing is called and the work keeps waiting', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, pull([serverExperiment()]));
        await recordObservationForSathi(db, {
            experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: 'x', saidMode: 'typed', outcome: 'base',
            followUp: null, audio: null, language: 'mr',
        });
        const api = sathiApi();
        await runFisPending(db, api, { isOnline: () => false });
        expect(api.fisObservation).not.toHaveBeenCalled();
        expect((await db.fisPendingAi.toArray())[0].status).toBe('waiting');
    });
});
