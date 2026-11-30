// @vitest-environment jsdom
/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - every experiment mutation carries its OWN fresh id as its clientRequestId (FIS_REQUEST_ID_KEY).
 * The phone's enqueue keeps an earlier row with the same id and queues nothing, so a second, different change on the same experiment must never reuse
 * the experiment's id - and the same confirm pressed twice must queue once.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { FIS_REQUEST_ID_KEY } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import {
    addObjective, addObservation, closeExperiment, confirmExperiment, createExperiment, mintFisId, reviewObservation, saveAnswer,
    structureObservation, updatePlan,
} from '../experimentCommands';
import { AT, HASH, OBS, PLOT, FARM, draft, question, reading } from './fisFixtures';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';

const rows = async (type: string) => (await getDatabase().mutationQueue.where('mutationType').equals(type).toArray());

async function newExperiment(): Promise<string> {
    return createExperiment(getDatabase(), { farmId: FARM, plotId: PLOT, cropCycleId: null, ideaText: 'कल्पना', ideaMode: 'typed', startKind: 'now' });
}

const expectTwoDistinct = async (type: string, experimentId: string) => {
    const queued = await rows(type);
    expect(queued).toHaveLength(2);
    expect(new Set(queued.map(r => r.clientRequestId)).size).toBe(2);
    for (const r of queued) {
        expect(r.clientRequestId).toBe((r.payload as Record<string, unknown>)[FIS_REQUEST_ID_KEY[type as keyof typeof FIS_REQUEST_ID_KEY]]);
        expect(r.clientRequestId).not.toBe(experimentId);
    }
};

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.mutationQueue.clear(), db.fisDrafts.clear(), db.fisPendingAi.clear()]);
});

describe('experiment commands - own ids', () => {
    it('create uses the experimentId and starts a draft with one versionId', async () => {
        const id = await newExperiment();
        const [row] = await rows(SyncMutationName.ExperimentCreate);
        expect(row.clientRequestId).toBe(id);
        const d = await getDatabase().fisDrafts.get(id);
        expect(d?.versionId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('confirm twice offline queues one mutation', async () => {
        const id = await newExperiment();
        await confirmExperiment(getDatabase(), { experimentId: id, draft, startDate: '2026-11-30', remindersOn: true, stamp: null });
        await confirmExperiment(getDatabase(), { experimentId: id, draft, startDate: '2026-11-30', remindersOn: true, stamp: null });
        const queued = await rows(SyncMutationName.ExperimentConfirm);
        expect(queued).toHaveLength(1);
        expect(queued[0].clientRequestId).toBe((await getDatabase().fisDrafts.get(id))?.versionId);
        expect(queued[0].clientRequestId).not.toBe(id);
    });

    it('second answer.save (an edit) on the same experiment is queued', async () => {
        const id = await newExperiment();
        const save = () => saveAnswer({ experimentId: id, question: question('q1'), answer: { key: 'q1', text: 'हो', mode: 'typed' }, questionSource: 'bank', promptVersion: null, promptHash: null });
        await save();
        await save();
        await expectTwoDistinct(SyncMutationName.ExperimentAnswerSave, id);
    });

    it('second plan.update on the same experiment is queued', async () => {
        const id = await newExperiment();
        await updatePlan({ experimentId: id, baseVersionNo: 1, plan: draft.plan, changeNote: 'एक' });
        await updatePlan({ experimentId: id, baseVersionNo: 2, plan: draft.plan, changeNote: 'दोन' });
        await expectTwoDistinct(SyncMutationName.ExperimentPlanUpdate, id);
    });

    it('second objective.add on the same experiment is queued', async () => {
        const id = await newExperiment();
        await addObjective({ experimentId: id, baseVersionNo: 1, objective: { id: 'O2', text: 'खर्च' }, criterion: null, placement: 'same', saidText: 'खर्च' });
        await addObjective({ experimentId: id, baseVersionNo: 2, objective: { id: 'O3', text: 'रंग' }, criterion: null, placement: 'new', saidText: 'रंग' });
        await expectTwoDistinct(SyncMutationName.ExperimentObjectiveAdd, id);
    });

    it('second observation.add on the same experiment is queued', async () => {
        const id = await newExperiment();
        const add = () => addObservation({ experimentId: id, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: '३१२ ग्रॅम', saidMode: 'typed', outcome: 'base', followUp: null, reading: null, reviewed: false, stamp: null });
        await add();
        await add();
        await expectTwoDistinct(SyncMutationName.ExperimentObservationAdd, id);
    });

    it('second observation.structure on the same experiment is queued', async () => {
        const id = await newExperiment();
        for (const observationId of [OBS, mintFisId()]) {
            await structureObservation({ readingId: mintFisId(), observationId, experimentId: id, reading, promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' });
        }
        await expectTwoDistinct(SyncMutationName.ExperimentObservationStructure, id);
    });

    it('second observation.review on the same experiment is queued', async () => {
        const id = await newExperiment();
        await reviewObservation({ experimentId: id, observationId: OBS, decision: 'keep', outcome: 'up' });
        await reviewObservation({ experimentId: id, observationId: OBS, decision: 'notThis', outcome: null });
        await expectTwoDistinct(SyncMutationName.ExperimentObservationReview, id);
    });

    it('second close on the same experiment is queued', async () => {
        const id = await newExperiment();
        await closeExperiment({ closeId: mintFisId(), experimentId: id, kind: 'stopped', conclusion: 'थांबवला', conclusionMode: 'typed', outcome: 'maybe' });
        await closeExperiment({ closeId: mintFisId(), experimentId: id, kind: 'done', conclusion: 'फरक दिसला', conclusionMode: 'typed', outcome: 'up' });
        await expectTwoDistinct(SyncMutationName.ExperimentClose, id);
    });
});
