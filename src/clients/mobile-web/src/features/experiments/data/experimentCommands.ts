// spec: farmer-experiments-fis-2026-11-30 (Task P2) - the nine experiment changes, queued for the server.
//
// EVERY MUTATION CARRIES ITS OWN FRESH ID, which is also its clientRequestId (FIS_REQUEST_ID_KEY in `_fis.zod.ts`). The queue keeps an earlier row with
// the same id and queues nothing (MutationQueue.enqueue), and the server answers a repeated (device, id) as a duplicate. So:
//   - `saveAnswer` mints a new `answerId` on every call (an edit is a new answer);
//   - `updatePlan` and `addObjective` mint a new `versionId` on every call;
//   - `confirmExperiment` takes the `versionId` kept in `fisDrafts` (minted once at create), so confirming twice queues ONE mutation;
//   - `closeExperiment` takes the `closeId` its caller minted once; `structureObservation` takes the `readingId` kept on the `fisPendingAi` row;
//   - `addObservation` and `reviewObservation` mint their own ids. Only `experiment.create` uses the experimentId.
// Every payload is checked against its contract schema by the queue before it is stored (PayloadValidator).
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { FisDraftRow, FisPendingAiRow } from '../../../infrastructure/storage/experimentRows';
import { MutationQueue } from '../../../infrastructure/sync/MutationQueue';
import type { SyncMutationType } from '../../../infrastructure/api/AgriSyncClient';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import {
    FIS_REQUEST_ID_KEY, type ExperimentMutationName, type FisAnswerType, type FisCriterion, type FisDraftType, type FisObjective, type FisPlanItemType,
    type FisQuestionType, type FisReadingType, type OutcomeType,
} from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type { z } from 'zod';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

export const mintFisId = (): string => idGenerator.generate().toLowerCase();
const nowIso = (): string => new Date().toISOString();

/** The AI stamp of a Sathi text (prompt version, 64-char hash, model), or null when no Sathi text is in it. */
export interface FisStamp {
    promptVersion: string | null;
    promptHash: string | null;
    model: string | null;
}

async function enqueueFis(name: ExperimentMutationName, payload: Record<string, unknown>): Promise<string> {
    const clientRequestId = payload[FIS_REQUEST_ID_KEY[name]];
    if (typeof clientRequestId !== 'string' || clientRequestId.length === 0) {
        throw new Error(`${name}: its own id (${FIS_REQUEST_ID_KEY[name]}) is missing`);
    }
    await MutationQueue.getInstance().enqueueRepeatable(name as SyncMutationType, payload, { clientRequestId });
    return clientRequestId;
}

export interface CreateExperimentInput {
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    ideaText: string;
    ideaMode: 'voice' | 'typed';
    startKind: 'now' | 'started';
}

/** Queues `experiment.create` and starts the creation deck's draft row (with the one `versionId` its confirm will use). Returns the experimentId. */
export async function createExperiment(db: AgriLogDatabase, input: CreateExperimentInput): Promise<string> {
    const experimentId = mintFisId();
    const now = nowIso();
    const row: FisDraftRow = {
        experimentId, farmId: input.farmId, plotId: input.plotId, cropCycleId: input.cropCycleId, ideaText: input.ideaText, ideaMode: input.ideaMode,
        startKind: input.startKind, matchDecision: null, questions: [], questionSource: null, answers: [], draft: null, draftStamp: null,
        experimentType: null, versionId: mintFisId(), confirmedAtUtc: null, updatedAt: now,
    };
    await db.fisDrafts.put(row);
    await enqueueFis(SyncMutationName.ExperimentCreate, {
        experimentId, farmId: input.farmId, plotId: input.plotId, cropCycleId: input.cropCycleId, ideaText: input.ideaText, ideaMode: input.ideaMode,
        startKind: input.startKind, createdAtUtc: now,
    });
    return experimentId;
}

/** The creation deck's progress (questions, answers, match decision, draft). Never touches the minted `versionId`. */
export async function updateDraftRow(
    db: AgriLogDatabase,
    experimentId: string,
    patch: Partial<Omit<FisDraftRow, 'experimentId' | 'versionId' | 'updatedAt'>>,
): Promise<void> {
    await db.fisDrafts.update(experimentId, { ...patch, updatedAt: nowIso() });
}

export async function saveAnswer(input: {
    experimentId: string;
    question: FisQuestionType;
    answer: FisAnswerType;
    questionSource: 'sathi' | 'bank';
    promptVersion: string | null;
    promptHash: string | null;
}): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentAnswerSave, { answerId: mintFisId(), ...input, answeredAtUtc: nowIso() });
}

/** Version 1, locked at confirm. Uses the draft row's `versionId`, so a second confirm of the same draft queues nothing new. */
export async function confirmExperiment(db: AgriLogDatabase, input: {
    experimentId: string;
    draft: FisDraftType;
    startDate: string;
    remindersOn: boolean;
    stamp: FisStamp | null;
}): Promise<string> {
    const row = await db.fisDrafts.get(input.experimentId);
    if (!row) throw new Error(`experiment.confirm: no draft is kept for ${input.experimentId}`);
    const versionId = await enqueueFis(SyncMutationName.ExperimentConfirm, {
        versionId: row.versionId, experimentId: input.experimentId, draft: input.draft, startDate: input.startDate, remindersOn: input.remindersOn,
        promptVersion: input.stamp?.promptVersion ?? null, promptHash: input.stamp?.promptHash ?? null, model: input.stamp?.model ?? null,
    });
    await db.fisDrafts.update(input.experimentId, { draft: input.draft, confirmedAtUtc: row.confirmedAtUtc ?? nowIso(), updatedAt: nowIso() });
    return versionId;
}

/** A plan change is a new dated version (its own versionId). */
export async function updatePlan(input: { experimentId: string; baseVersionNo: number; plan: FisPlanItemType[]; changeNote: string }): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentPlanUpdate, { versionId: mintFisId(), ...input });
}

/** A new objective is a new dated version (its own versionId). */
export async function addObjective(input: {
    experimentId: string;
    baseVersionNo: number;
    objective: z.infer<typeof FisObjective>;
    criterion: z.infer<typeof FisCriterion> | null;
    placement: 'same' | 'new';
    saidText: string;
}): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentObjectiveAdd, { versionId: mintFisId(), ...input });
}

export interface AddObservationInput {
    /** Optional: a caller that must name the observation first (a photo linked to it) mints it; otherwise one is minted here. */
    observationId?: string;
    experimentId: string;
    planItemId: string | null;
    dayNumber: number;
    recordedAtUtc: string;
    said: string;
    saidMode: 'voice' | 'typed' | 'photoOnly';
    outcome: OutcomeType | null;
    followUp: { question: string; answer: string; mode: 'voice' | 'typed' | 'chip' | 'unknown' | 'skip' } | null;
    reading: FisReadingType | null;
    /** true only when the farmer saw the reading on a review card now. */
    reviewed: boolean;
    stamp: FisStamp | null;
}

export async function addObservation(input: AddObservationInput): Promise<string> {
    const { observationId, stamp, ...rest } = input;
    return enqueueFis(SyncMutationName.ExperimentObservationAdd, {
        observationId: observationId ?? mintFisId(), ...rest,
        // a reading the farmer did not see is never marked reviewed; with no reading there is nothing to review
        reviewed: input.reading !== null && input.reviewed,
        readingPromptVersion: stamp?.promptVersion ?? null, readingPromptHash: stamp?.promptHash ?? null, readingModel: stamp?.model ?? null,
    });
}

export interface RecordForSathiInput {
    experimentId: string;
    farmId: string;
    planItemId: string | null;
    dayNumber: number;
    recordedAtUtc: string;
    /** The farmer's words, or null when only the audio is held (heard when online). */
    said: string | null;
    saidMode: 'voice' | 'typed' | 'photoOnly';
    outcome: OutcomeType | null;
    followUp: AddObservationInput['followUp'];
    audio: Blob | null;
    language: 'mr' | 'en';
}

/**
 * An observation saved while Sathi cannot read it now (offline, or the call failed). With words, `experiment.observation.add` is queued at once
 * (unreviewed, no reading); with audio only, it waits on the `fisPendingAi` row until its words are heard (so the server always gets the farmer's
 * words). Either way the row asks `runFisPending` to read it later - once. Returns the observationId.
 */
export async function recordObservationForSathi(db: AgriLogDatabase, input: RecordForSathiInput): Promise<string> {
    const observationId = mintFisId();
    // a photo-only observation has no words for Sathi: it is queued now and nothing waits
    if (input.saidMode === 'photoOnly') {
        return addObservation({
            observationId, experimentId: input.experimentId, planItemId: input.planItemId, dayNumber: input.dayNumber, recordedAtUtc: input.recordedAtUtc,
            said: input.said ?? '', saidMode: 'photoOnly', outcome: input.outcome, followUp: input.followUp, reading: null, reviewed: false, stamp: null,
        });
    }
    const hasWords = input.said !== null;
    if (hasWords) {
        await addObservation({
            observationId, experimentId: input.experimentId, planItemId: input.planItemId, dayNumber: input.dayNumber, recordedAtUtc: input.recordedAtUtc,
            said: input.said ?? '', saidMode: input.saidMode, outcome: input.outcome, followUp: input.followUp, reading: null, reviewed: false, stamp: null,
        });
    }
    const now = nowIso();
    const row: FisPendingAiRow = {
        kind: 'observation', experimentId: input.experimentId, observationId, farmId: input.farmId, status: 'waiting', createdAt: now, updatedAt: now,
        attempts: 0, audio: input.audio, said: input.said, saidMode: input.saidMode, recordedAtUtc: input.recordedAtUtc, language: input.language,
        readingId: null,
        observation: { planItemId: input.planItemId, dayNumber: input.dayNumber, outcome: input.outcome, followUp: input.followUp },
        addQueued: hasWords,
    };
    await db.fisPendingAi.add(row);
    return observationId;
}

/** A clip of this deck still waiting to be heard is set aside (kept, never deleted): he has said or typed his idea again. */
export async function setAsideWaitingIdea(db: AgriLogDatabase, experimentId: string): Promise<void> {
    const rows = await db.fisPendingAi.where('experimentId').equals(experimentId).toArray();
    for (const r of rows) {
        if (r.kind === 'idea' && r.status === 'waiting') await db.fisPendingAi.update(r.id!, { status: 'done', updatedAt: nowIso() });
    }
}

/**
 * A spoken idea that cannot be heard now (offline, or nothing came back): his clip and the deck's row are kept TOGETHER on this phone, and
 * `runFisPending` hears it later (P9: never blocked). Nothing is queued for the server: no experiment exists before the "is this one of the
 * running experiments?" decision (D-209a), and that needs his words.
 */
export async function keepIdeaForSathi(db: AgriLogDatabase, draft: FisDraftRow, clip: { audio: Blob; recordedAtUtc: string; language: 'mr' | 'en' }): Promise<void> {
    const now = nowIso();
    await db.transaction('rw', [db.fisDrafts, db.fisPendingAi], async () => {
        await db.fisDrafts.put({ ...draft, keptIdea: true });
        await setAsideWaitingIdea(db, draft.experimentId);
        await db.fisPendingAi.add({
            kind: 'idea', experimentId: draft.experimentId, observationId: null, farmId: draft.farmId, status: 'waiting', createdAt: now, updatedAt: now,
            attempts: 0, audio: clip.audio, said: null, saidMode: 'voice', recordedAtUtc: clip.recordedAtUtc, language: clip.language, readingId: null,
            observation: null, addQueued: false,
        });
    });
}

/** Sathi's later reading of an observation. Always unreviewed: the farmer reviews it on the experiment page. */
export async function structureObservation(input: {
    readingId: string;
    observationId: string;
    experimentId: string;
    reading: FisReadingType;
    promptVersion: string;
    promptHash: string;
    model: string;
}): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentObservationStructure, { ...input });
}

export async function reviewObservation(input: {
    experimentId: string;
    observationId: string;
    decision: 'keep' | 'notThis';
    outcome: OutcomeType | null;
}): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentObservationReview, { reviewId: mintFisId(), ...input, reviewedAtUtc: nowIso() });
}

/** The caller mints `closeId` once (for one press of the finish deck), so a retry of the same close never queues twice. */
export async function closeExperiment(input: {
    closeId: string;
    experimentId: string;
    kind: 'done' | 'stopped';
    conclusion: string;
    conclusionMode: 'voice' | 'typed';
    outcome: Exclude<OutcomeType, 'base'>;
}): Promise<string> {
    return enqueueFis(SyncMutationName.ExperimentClose, { ...input, closedAtUtc: nowIso() });
}
