// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (P9 never block; D-209a) - the waiting work for what could not be heard: a spoken idea is only HEARD (the
// match check stays his), and a clip that is the only copy of his words never stops waiting or drops out of sight.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { FisDraftRow } from '../../../../infrastructure/storage/experimentRows';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { keepIdeaForSathi, recordObservationForSathi, setAsideWaitingIdea } from '../experimentCommands';
import { getLocalExperiment } from '../experimentsLocal';
import { FIS_ONLY_COPY_RETRY_MS, FIS_PENDING_MAX_ATTEMPTS, FIS_WAITING_WORK_EVENT, runFisPending, type FisPendingApi } from '../fisPendingWorker';
import { AT, EXP, FARM, HASH, PLOT, draft, serverExperiment } from './fisFixtures';

const IDEA = '99999999-9999-4999-8999-999999999999';
const row = (over: Partial<FisDraftRow> = {}): FisDraftRow => ({
    experimentId: IDEA, farmId: FARM, plotId: PLOT, cropCycleId: null, ideaText: '', ideaMode: 'voice', startKind: 'now', matchDecision: null,
    questions: [], questionSource: null, answers: [], draft: null, draftStamp: null, experimentType: null, versionId: '', confirmedAtUtc: null,
    updatedAt: AT, ...over,
});
const clip = () => ({ audio: new Blob(['voice'], { type: 'audio/webm' }), recordedAtUtc: AT, language: 'mr' as const });
const api = (): FisPendingApi => ({ fisQuestions: vi.fn(), fisDraft: vi.fn(), fisObservation: vi.fn() });
const online = { isOnline: () => true };

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all(db.tables.map(t => t.clear()));
});

describe('a spoken idea kept as audio', () => {
    it('is only heard: his words go into its row, the open deck is told, nothing is asked or queued', async () => {
        const db = getDatabase();
        await keepIdeaForSathi(db, row(), clip());
        const told = vi.fn();
        window.addEventListener(FIS_WAITING_WORK_EVENT, told);
        const sathi = api();
        const transcribe = vi.fn().mockResolvedValue('सोयाबीन आंबवून दिलं तर');
        await runFisPending(db, sathi, { ...online, transcribe });
        await runFisPending(db, sathi, { ...online, transcribe });
        window.removeEventListener(FIS_WAITING_WORK_EVENT, told);
        expect(transcribe).toHaveBeenCalledTimes(1);
        expect(told).toHaveBeenCalledTimes(1);
        expect(await db.fisDrafts.get(IDEA)).toMatchObject({ ideaText: 'सोयाबीन आंबवून दिलं तर', ideaMode: 'voice' });
        expect((await db.fisPendingAi.toArray()).map(r => [r.status, r.said])).toEqual([['done', 'सोयाबीन आंबवून दिलं तर']]);
        expect(sathi.fisQuestions).not.toHaveBeenCalled();
        expect(await db.mutationQueue.count()).toBe(0);
    });

    it('never overwrites an idea he said again while the clip was being heard', async () => {
        const db = getDatabase();
        await keepIdeaForSathi(db, row(), clip());
        const transcribe = vi.fn(async () => {
            await setAsideWaitingIdea(db, IDEA);
            await db.fisDrafts.update(IDEA, { ideaText: 'नवं सांगितलेलं' });
            return 'जुनं';
        });
        await runFisPending(db, api(), { ...online, transcribe });
        expect((await db.fisDrafts.get(IDEA))?.ideaText).toBe('नवं सांगितलेलं');
    });
});

describe('a draft waiting for Sathi', () => {
    const waitingDraft = async () => {
        const db = getDatabase();
        await db.fisDrafts.put(row({ ideaText: 'आंबवलेलं सोयाबीन', experimentType: 'general', versionId: EXP }));
        await db.fisPendingAi.add({
            kind: 'draft', experimentId: IDEA, observationId: null, farmId: FARM, status: 'waiting', createdAt: AT, updatedAt: AT, attempts: 0, audio: null,
            said: null, saidMode: 'typed', recordedAtUtc: AT, language: 'mr', readingId: null, observation: null, addQueued: false,
        });
        return db;
    };
    const drafted = { draft, source: 'sathi' as const, retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' };

    it('is never given up, and its arrival is told', async () => {
        const db = await waitingDraft();
        const fisDraft = vi.fn().mockRejectedValue(new Error('Sathi is away'));
        for (let i = 0; i < FIS_PENDING_MAX_ATTEMPTS + 3; i += 1) await runFisPending(db, { ...api(), fisDraft }, online);
        const [waiting] = await db.fisPendingAi.toArray();
        expect([waiting.status, fisDraft.mock.calls.length]).toEqual(['waiting', FIS_PENDING_MAX_ATTEMPTS]);

        const told = vi.fn();
        window.addEventListener(FIS_WAITING_WORK_EVENT, told);
        await db.fisPendingAi.update(waiting.id!, { updatedAt: new Date(Date.now() - FIS_ONLY_COPY_RETRY_MS - 1000).toISOString() });
        await runFisPending(db, { ...api(), fisDraft: vi.fn().mockResolvedValue(drafted) }, online);
        window.removeEventListener(FIS_WAITING_WORK_EVENT, told);
        expect(told).toHaveBeenCalledTimes(1);
        expect((await db.fisDrafts.get(IDEA))?.draft?.title).toBe(draft.title);
        expect((await db.fisPendingAi.toArray())[0].status).toBe('done');
    });

    it('never writes over a draft he already has', async () => {
        const db = await waitingDraft();
        await db.fisDrafts.update(IDEA, { draft: { ...draft, title: 'त्याने दुरुस्त केलेलं' } });
        const fisDraft = vi.fn().mockResolvedValue(drafted);
        await runFisPending(db, { ...api(), fisDraft }, online);
        expect(fisDraft).not.toHaveBeenCalled();
        expect((await db.fisDrafts.get(IDEA))?.draft?.title).toBe('त्याने दुरुस्त केलेलं');
    });
});

describe('a clip that is the only copy of his words', () => {
    it('a voice-only observation is kept and shown, never queued with empty words, and never stops waiting', async () => {
        const db = getDatabase();
        await reconcileExperiments(db, { experiments: [serverExperiment()] } as unknown as SyncPullResponse);
        const obsId = await recordObservationForSathi(db, {
            experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: null, saidMode: 'voice', outcome: null,
            followUp: null, audio: clip().audio, language: 'mr',
        });
        const transcribe = vi.fn().mockResolvedValue(null);
        for (let i = 0; i < FIS_PENDING_MAX_ATTEMPTS + 4; i += 1) await runFisPending(db, api(), { ...online, transcribe });

        // after the tries it rests instead of stopping
        expect(transcribe).toHaveBeenCalledTimes(FIS_PENDING_MAX_ATTEMPTS);
        const [waiting] = await db.fisPendingAi.toArray();
        expect([waiting.status, waiting.audio !== null]).toEqual(['waiting', true]);
        expect((await getLocalExperiment(db, EXP))?.observations.map(o => [o.id, o.waitingForSathi])).toEqual([[obsId, true]]);
        expect(await db.mutationQueue.where('mutationType').equals(SyncMutationName.ExperimentObservationAdd).count()).toBe(0);

        // later it is tried again, and once heard it is queued with his words
        await db.fisPendingAi.update(waiting.id!, { updatedAt: new Date(Date.now() - FIS_ONLY_COPY_RETRY_MS - 1000).toISOString() });
        await runFisPending(db, { ...api(), fisObservation: vi.fn().mockRejectedValue(new Error('later')) }, { ...online, transcribe: vi.fn().mockResolvedValue('तीनशे बारा ग्रॅम') });
        const adds = await db.mutationQueue.where('mutationType').equals(SyncMutationName.ExperimentObservationAdd).toArray();
        expect(adds.map(r => [r.clientRequestId, (r.payload as { said: string }).said])).toEqual([[obsId, 'तीनशे बारा ग्रॅम']]);
        expect((await db.fisPendingAi.toArray()).map(r => [r.status, r.attempts])).toEqual([['waiting', 1]]);
    });

    it('a kept idea never stops waiting either', async () => {
        const db = getDatabase();
        await keepIdeaForSathi(db, row(), clip());
        for (let i = 0; i < FIS_PENDING_MAX_ATTEMPTS + 2; i += 1) await runFisPending(db, api(), { ...online, transcribe: vi.fn().mockResolvedValue(null) });
        expect((await db.fisPendingAi.toArray()).map(r => [r.status, r.attempts])).toEqual([['waiting', FIS_PENDING_MAX_ATTEMPTS]]);
    });
});
