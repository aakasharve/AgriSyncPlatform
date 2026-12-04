// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (register S2; P9 never block) - the waiting work for a spoken answer that could not be heard when he gave it:
// a creation question, the one follow-up of an observation, his conclusion and a new objective. The clip is kept, it is queued for the server only with
// his own words, and it is never queued over something he said or typed afterwards. Real Dexie (fake-indexeddb) and the real queue.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { FisDraftRow } from '../../../../infrastructure/storage/experimentRows';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import {
    closeExperiment, decideKeptClose, decideKeptObjective, keepAnswerVoice, keepCloseVoice, keepObjectiveVoice, recordObservationForSathi, setAsideKept,
} from '../experimentCommands';
import { getLocalExperiment } from '../experimentsLocal';
import { FIS_PENDING_MAX_ATTEMPTS, runFisPending, type FisPendingApi } from '../fisPendingWorker';
import { AT, EXP, FARM, HASH, PLOT, draft, question, reading, serverExperiment } from './fisFixtures';

const NEW = '99999999-9999-4999-8999-999999999999';
const online = { isOnline: () => true };
const clip = (word = 'voice') => ({ audio: new Blob([word], { type: 'audio/webm' }), recordedAtUtc: AT, language: 'mr' as const });
const api = (): FisPendingApi => ({
    fisQuestions: vi.fn(),
    fisDraft: vi.fn().mockResolvedValue({ draft, source: 'sathi', retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }),
    fisObservation: vi.fn().mockResolvedValue({ reading, source: 'sathi', promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }),
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- queued payloads are read field by field in the assertions
const payloads = async (type: string) => (await getDatabase().mutationQueue.where('mutationType').equals(type).toArray()).map(r => r.payload as Record<string, any>);
const seed = async () => reconcileExperiments(getDatabase(), { experiments: [serverExperiment()] } as unknown as SyncPullResponse);

const questions = [
    { ...question('change'), fills: [{ key: 'other_changes', cues: ['नेहमीसारख'] }, { key: 'baseline', cues: ['नेहमीसारख'] }] },
    question('baseline'),
    question('other_changes'),
];
const deck = (over: Record<string, unknown> = {}): FisDraftRow => ({
    experimentId: NEW, farmId: FARM, plotId: PLOT, cropCycleId: null, ideaText: 'कल्पना', ideaMode: 'typed', startKind: 'now', matchDecision: null,
    questions, questionSource: 'sathi', answers: [], draft: null, draftStamp: null, experimentType: 'nutrition', versionId: '55555555-5555-4555-8555-555555555556',
    confirmedAtUtc: null, updatedAt: AT, keptVoice: ['change'], ...over,
});
const keepAnswer = (row: FisDraftRow) => keepAnswerVoice(getDatabase(), row, { question: questions[0], questionSource: 'sathi', promptVersion: 'fis-questions.v1', promptHash: HASH, ...clip() });
const waitingDraft = () => getDatabase().fisPendingAi.add({
    kind: 'draft', experimentId: NEW, observationId: null, farmId: FARM, status: 'waiting', createdAt: AT, updatedAt: AT, attempts: 0, audio: null, said: null,
    saidMode: 'typed', recordedAtUtc: AT, language: 'mr', readingId: null, observation: null, addQueued: false,
});

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all(db.tables.map(t => t.clear()));
});

describe('a creation question answered by voice', () => {
    it('no draft is asked, and no try is counted, while the voice answer is not written down', async () => {
        const db = getDatabase();
        await waitingDraft();
        await keepAnswer(deck());
        const sathi = api();
        await runFisPending(db, sathi, { ...online, transcribe: vi.fn().mockResolvedValue(null) });
        expect(sathi.fisDraft).not.toHaveBeenCalled();
        const rows = await db.fisPendingAi.toArray();
        expect(rows.find(r => r.kind === 'draft')).toMatchObject({ status: 'waiting', attempts: 0 });
        expect(rows.find(r => r.kind === 'answer')).toMatchObject({ status: 'waiting', attempts: 1 });
        expect(rows.find(r => r.kind === 'answer')!.audio).not.toBeNull();
    });

    it('once heard: his words are saved as the answer of the moment he spoke, and fill later questions but never the one on screen', async () => {
        const db = getDatabase();
        // the deck is on the "baseline" question while the clip is being heard
        await keepAnswer(deck({ stage: 'q', editKey: null }));
        const sathi = api();
        await runFisPending(db, sathi, { ...online, transcribe: vi.fn().mockResolvedValue('एक लिटर, बाकी नेहमीसारखं') });
        const saved = await payloads(SyncMutationName.ExperimentAnswerSave);
        expect(saved.map(p => [p.answer.key, p.answer.mode, p.answer.text])).toEqual([
            ['change', 'voice', 'एक लिटर, बाकी नेहमीसारखं'], ['other_changes', 'auto', 'एक लिटर, बाकी नेहमीसारखं'],
        ]);
        expect(saved[0].answeredAtUtc).toBe(AT);
        const held = (await db.fisDrafts.get(NEW))!;
        expect(held.keptVoice).toEqual([]);
        expect(held.answers.map(a => a.key)).toEqual(['change', 'other_changes']);
    });

    it('an answer he gave afterwards is never written over', async () => {
        const db = getDatabase();
        await keepAnswer(deck());
        const transcribe = vi.fn(async () => {
            const [row] = await db.fisPendingAi.toArray();
            await setAsideKept(db, row.id!);
            await db.fisDrafts.update(NEW, { keptVoice: [], answers: [{ key: 'change', text: 'लिहिलेलं', mode: 'typed' }] });
            return 'जुनं बोललेलं';
        });
        await runFisPending(db, api(), { ...online, transcribe });
        expect(await payloads(SyncMutationName.ExperimentAnswerSave)).toHaveLength(0);
        expect((await db.fisDrafts.get(NEW))!.answers.map(a => a.text)).toEqual(['लिहिलेलं']);
    });
});

describe('the one follow-up answered by voice', () => {
    const record = () => recordObservationForSathi(getDatabase(), {
        experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: 'तीनशे बारा ग्रॅम', saidMode: 'typed', outcome: null,
        followUp: { question: 'नेहमीच्या भागाचं वजन किती?', answer: '', mode: 'voice' }, audio: null, followAudio: new Blob(['f'], { type: 'audio/webm' }), language: 'mr',
    });

    it('holds the observation (shown as voice kept), then sends it with his follow-up words', async () => {
        const db = getDatabase();
        await seed();
        await record();
        expect(await payloads(SyncMutationName.ExperimentObservationAdd)).toHaveLength(0);
        const before = (await getLocalExperiment(db, EXP, '2026-11-30'))!;
        expect(before.observations.map(o => [o.said, o.voiceKept])).toEqual([['तीनशे बारा ग्रॅम', true]]);
        await runFisPending(db, api(), { ...online, transcribe: vi.fn().mockResolvedValue('दोनशे अठ्ठ्याण्णव ग्रॅम') });
        const [added] = await payloads(SyncMutationName.ExperimentObservationAdd);
        expect(added).toMatchObject({ said: 'तीनशे बारा ग्रॅम', followUp: { question: 'नेहमीच्या भागाचं वजन किती?', answer: 'दोनशे अठ्ठ्याण्णव ग्रॅम', mode: 'voice' } });
    });

    it('never holds his main words for ever: after the tries, the observation goes without the unheard follow-up and the clip stays on the phone', async () => {
        const db = getDatabase();
        await seed();
        await record();
        const transcribe = vi.fn().mockResolvedValue(null);
        for (let i = 0; i < FIS_PENDING_MAX_ATTEMPTS - 1; i += 1) await runFisPending(db, api(), { ...online, transcribe });
        expect(await payloads(SyncMutationName.ExperimentObservationAdd)).toHaveLength(0);
        await runFisPending(db, api(), { ...online, transcribe });
        const [added] = await payloads(SyncMutationName.ExperimentObservationAdd);
        expect(added).toMatchObject({ said: 'तीनशे बारा ग्रॅम', followUp: { answer: '', mode: 'voice' } });
        expect((await db.fisPendingAi.toArray())[0].followAudio).not.toBeNull();
    });

    it('closing the experiment first sends the held observation with his main words: the server takes none after the close', async () => {
        const db = getDatabase();
        await seed();
        await record();
        await closeExperiment({ closeId: '77777777-7777-4777-8777-777777777771', experimentId: EXP, kind: 'done', conclusion: 'झालं', conclusionMode: 'typed', outcome: 'up' });
        const sent = (await db.mutationQueue.toArray()).sort((a, b) => a.id! - b.id!).map(r => r.mutationType);
        expect(sent).toEqual([SyncMutationName.ExperimentObservationAdd, SyncMutationName.ExperimentClose]);
        const [held] = await db.fisPendingAi.toArray();
        expect(held.addQueued).toBe(true);
        expect(held.followAudio).not.toBeNull();
    });
});

describe('his conclusion spoken but not heard', () => {
    const keep = () => keepCloseVoice(getDatabase(), { experimentId: EXP, farmId: FARM, closeId: '66666666-6666-4666-8666-666666666666', kind: 'done', ...clip() });

    it('closes nothing until he has chosen the outcome, then closes with his heard words', async () => {
        const db = getDatabase();
        await seed();
        const rowId = await keep();
        const transcribe = vi.fn().mockResolvedValue('फरक दिसला पण दहा टक्के नाही');
        await runFisPending(db, api(), { ...online, transcribe });
        expect(transcribe).not.toHaveBeenCalled();
        expect((await getLocalExperiment(db, EXP, '2026-11-30'))!.keptClose).toMatchObject({ rowId, kind: 'done', outcome: null });
        await decideKeptClose(db, rowId, 'up');
        await runFisPending(db, api(), { ...online, transcribe });
        const [closed] = await payloads(SyncMutationName.ExperimentClose);
        expect(closed).toMatchObject({ closeId: '66666666-6666-4666-8666-666666666666', kind: 'done', outcome: 'up', conclusion: 'फरक दिसला पण दहा टक्के नाही', conclusionMode: 'voice' });
        const after = (await getLocalExperiment(db, EXP, '2026-11-30'))!;
        expect([after.status, after.keptClose ?? null]).toEqual(['done', null]);
    });

    it('is set aside, not sent, when the experiment was closed another way meanwhile', async () => {
        const db = getDatabase();
        await seed();
        const rowId = await keep();
        await decideKeptClose(db, rowId, 'up');
        await closeExperiment({ closeId: '66666666-6666-4666-8666-666666666667', experimentId: EXP, kind: 'stopped', conclusion: 'लिहिलं', conclusionMode: 'typed', outcome: 'same' });
        await runFisPending(db, api(), { ...online, transcribe: vi.fn().mockResolvedValue('बोललेलं') });
        expect((await payloads(SyncMutationName.ExperimentClose)).map(p => p.conclusion)).toEqual(['लिहिलं']);
        expect((await db.fisPendingAi.get(rowId))!.audio).not.toBeNull();
    });
});

describe('a new objective spoken but not heard', () => {
    it('is added once he has chosen where, with his heard words', async () => {
        const db = getDatabase();
        await seed();
        const rowId = await keepObjectiveVoice(db, { experimentId: EXP, farmId: FARM, dayNumber: 3, ...clip() });
        const transcribe = vi.fn().mockResolvedValue('गोडवा पण वाढतो का');
        await runFisPending(db, api(), { ...online, transcribe });
        expect(transcribe).not.toHaveBeenCalled();
        await decideKeptObjective(db, rowId, 'same');
        await runFisPending(db, api(), { ...online, transcribe });
        await runFisPending(db, api(), { ...online, transcribe });
        const added = await payloads(SyncMutationName.ExperimentObjectiveAdd);
        expect(added).toHaveLength(1);
        expect(added[0]).toMatchObject({ experimentId: EXP, baseVersionNo: 1, placement: 'same', saidText: 'गोडवा पण वाढतो का', objective: { id: 'O2', text: 'गोडवा पण वाढतो का' } });
    });
});
