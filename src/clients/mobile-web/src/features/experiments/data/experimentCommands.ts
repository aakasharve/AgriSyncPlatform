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
import { getDatabase, type AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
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
    /** A kept voice answer brings the id minted when he spoke, and that moment. */
    answerId?: string;
    answeredAtUtc?: string;
}): Promise<string> {
    const { answerId, answeredAtUtc, ...rest } = input;
    return enqueueFis(SyncMutationName.ExperimentAnswerSave, { answerId: answerId ?? mintFisId(), ...rest, answeredAtUtc: answeredAtUtc ?? nowIso() });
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
    /** A kept spoken objective brings the id minted when he spoke. */
    versionId?: string;
}): Promise<string> {
    const { versionId, ...rest } = input;
    return enqueueFis(SyncMutationName.ExperimentObjectiveAdd, { versionId: versionId ?? mintFisId(), ...rest });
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
    /**
     * R14 B11: the deck's own id for this observation (its photo and its kept recording carry it too); minted here when absent. A deck
     * that restarts after "परत सांगा" / "लिहा" mints a new one, so one id never names two observations.
     */
    observationId?: string;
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
    /** His spoken follow-up answer that could not be heard: the add waits for it, as no later change can add it. */
    followAudio?: Blob | null;
    language: 'mr' | 'en';
}

/**
 * An observation saved while Sathi cannot read it now (offline, or the call failed). With words, `experiment.observation.add` is queued at once
 * (unreviewed, no reading); with audio only, or with a follow-up answer still unheard, it waits on the `fisPendingAi` row until heard (so the server
 * always gets the farmer's words). Either way the row asks `runFisPending` to read it later - once. Returns the observationId.
 */
export async function recordObservationForSathi(db: AgriLogDatabase, input: RecordForSathiInput): Promise<string> {
    const observationId = input.observationId ?? mintFisId();
    // a photo-only observation has no words for Sathi: it is queued now and nothing waits
    if (input.saidMode === 'photoOnly') {
        return addObservation({
            observationId, experimentId: input.experimentId, planItemId: input.planItemId, dayNumber: input.dayNumber, recordedAtUtc: input.recordedAtUtc,
            said: input.said ?? '', saidMode: 'photoOnly', outcome: input.outcome, followUp: input.followUp, reading: null, reviewed: false, stamp: null,
        });
    }
    const queueNow = input.said !== null && !input.followAudio;
    if (queueNow) {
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
        addQueued: queueNow, followAudio: input.followAudio ?? null,
    };
    await db.fisPendingAi.add(row);
    return observationId;
}

// ---- what he answered by voice that could not be heard then (register S2) --------------------------------------------------------------------

interface KeptClip {
    audio: Blob;
    recordedAtUtc: string;
    language: 'mr' | 'en';
}

const heldRow = (kind: FisPendingAiRow['kind'], experimentId: string, farmId: string, clip: KeptClip): FisPendingAiRow => {
    const now = nowIso();
    return {
        kind, experimentId, observationId: null, farmId, status: 'waiting', createdAt: now, updatedAt: now, attempts: 0, audio: clip.audio, said: null,
        saidMode: 'voice', recordedAtUtc: clip.recordedAtUtc, language: clip.language, readingId: null, observation: null, addQueued: false,
    };
};

/** A kept clip he has replaced is set aside: marked done, never deleted. */
export async function setAsideKept(db: AgriLogDatabase, rowId: number): Promise<void> {
    await db.fisPendingAi.update(rowId, { status: 'done', updatedAt: nowIso() });
}

async function setAsideWaiting(db: AgriLogDatabase, experimentId: string, matches: (row: FisPendingAiRow) => boolean): Promise<void> {
    const rows = await db.fisPendingAi.where('experimentId').equals(experimentId).toArray();
    for (const r of rows) {
        if (r.status === 'waiting' && matches(r)) await setAsideKept(db, r.id!);
    }
}

/**
 * R14 B11: the kept clip of one observation whose words were not heard is set aside (marked done, never deleted): he says it again or
 * writes it, as a new observation.
 */
export const setAsideKeptObservation = (db: AgriLogDatabase, experimentId: string, observationId: string): Promise<void> =>
    setAsideWaiting(db, experimentId, r => r.kind === 'observation' && r.observationId === observationId);

/** The clip of one creation question still waiting is set aside: he has answered it another way. */
export const setAsideKeptAnswer = (db: AgriLogDatabase, experimentId: string, questionKey: string): Promise<void> =>
    setAsideWaiting(db, experimentId, r => r.kind === 'answer' && r.answer?.question.key === questionKey);

/** A spoken answer to a creation question: his clip and the deck row that says it is kept are stored TOGETHER. Nothing is queued without words. */
export async function keepAnswerVoice(db: AgriLogDatabase, deck: FisDraftRow, input: KeptClip & Omit<NonNullable<FisPendingAiRow['answer']>, 'answerId'>): Promise<void> {
    const { audio, recordedAtUtc, language, ...meta } = input;
    await db.transaction('rw', [db.fisDrafts, db.fisPendingAi], async () => {
        await db.fisDrafts.put(deck);
        await setAsideKeptAnswer(db, deck.experimentId, meta.question.key);
        await db.fisPendingAi.add({ ...heldRow('answer', deck.experimentId, deck.farmId, { audio, recordedAtUtc, language }), answer: { answerId: mintFisId(), ...meta } });
    });
}

/** His spoken conclusion, kept until heard; sent only after `decideKeptClose`. Returns the row's id. */
export async function keepCloseVoice(db: AgriLogDatabase, input: KeptClip & { experimentId: string; farmId: string; closeId: string; kind: 'done' | 'stopped' }): Promise<number> {
    return db.transaction('rw', [db.fisPendingAi], async () => {
        await setAsideWaiting(db, input.experimentId, r => r.kind === 'close');
        return db.fisPendingAi.add({
            ...heldRow('close', input.experimentId, input.farmId, input),
            close: { closeId: input.closeId, kind: input.kind, outcome: null, decidedAtUtc: null },
        });
    });
}

/** The outcome HE chose for a kept conclusion ("हो, नोंदवा"). */
export async function decideKeptClose(db: AgriLogDatabase, rowId: number, outcome: Exclude<OutcomeType, 'base'>): Promise<void> {
    const row = await db.fisPendingAi.get(rowId);
    if (!row?.close || row.status !== 'waiting') return;
    const now = nowIso();
    await db.fisPendingAi.update(rowId, { close: { ...row.close, outcome, decidedAtUtc: now }, updatedAt: now });
}

/** His spoken new objective, kept until heard; sent only after `decideKeptObjective`. Returns the row's id. */
export async function keepObjectiveVoice(db: AgriLogDatabase, input: KeptClip & { experimentId: string; farmId: string; dayNumber: number }): Promise<number> {
    return db.transaction('rw', [db.fisPendingAi], async () => {
        await setAsideWaiting(db, input.experimentId, r => r.kind === 'objective' && !r.objective?.placement);
        return db.fisPendingAi.add({
            ...heldRow('objective', input.experimentId, input.farmId, input),
            objective: { versionId: mintFisId(), placement: null, dayNumber: input.dayNumber },
        });
    });
}

/** Where HE put a kept objective: into this experiment, or noted for a separate one. */
export async function decideKeptObjective(db: AgriLogDatabase, rowId: number, placement: 'same' | 'new'): Promise<void> {
    const row = await db.fisPendingAi.get(rowId);
    if (!row?.objective || row.status !== 'waiting') return;
    await db.fisPendingAi.update(rowId, { objective: { ...row.objective, placement }, updatedAt: nowIso() });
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

/**
 * An observation still waiting only for his spoken follow-up goes with his main words BEFORE a close: the server takes no observation on a closed
 * experiment. The unheard follow-up clip stays on its row.
 */
async function queueHeldObservations(db: AgriLogDatabase, experimentId: string): Promise<void> {
    const rows = await db.fisPendingAi.where('experimentId').equals(experimentId).toArray();
    for (const r of rows) {
        if (r.kind !== 'observation' || r.status !== 'waiting' || r.addQueued || r.said === null || !r.observation || !r.observationId) continue;
        await addObservation({
            observationId: r.observationId, experimentId, planItemId: r.observation.planItemId, dayNumber: r.observation.dayNumber,
            recordedAtUtc: r.recordedAtUtc, said: r.said, saidMode: r.saidMode, outcome: r.observation.outcome, followUp: r.observation.followUp,
            reading: null, reviewed: false, stamp: null,
        });
        await db.fisPendingAi.update(r.id!, { addQueued: true, attempts: 0, updatedAt: nowIso() });
    }
}

/** The caller mints `closeId` once (for one press of the finish deck), so a retry of the same close never queues twice. */
export async function closeExperiment(input: {
    closeId: string;
    experimentId: string;
    kind: 'done' | 'stopped';
    conclusion: string;
    conclusionMode: 'voice' | 'typed';
    outcome: Exclude<OutcomeType, 'base'>;
    /** A kept spoken conclusion brings the moment he said yes. */
    closedAtUtc?: string;
}): Promise<string> {
    const { closedAtUtc, ...rest } = input;
    await queueHeldObservations(getDatabase(), input.experimentId);
    return enqueueFis(SyncMutationName.ExperimentClose, { ...rest, closedAtUtc: closedAtUtc ?? nowIso() });
}
