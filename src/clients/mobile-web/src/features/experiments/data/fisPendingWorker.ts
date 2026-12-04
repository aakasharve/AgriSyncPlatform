// spec: farmer-experiments-fis-2026-11-30 (Task P2) - the प्रयोग साथी work that waits for the network (`fisPendingAi`).
//
// When online, each waiting row is taken in the order it was made:
//   1. words not yet heard: the audio is transcribed (TranscribeStreamConsumer, mr-IN / codemix, with the farm);
//   2. an observation held as audio only gets its `experiment.observation.add` now, with the words (unreviewed, no reading);
//   3. `readingId` is minted and STORED on the row BEFORE the Sathi call - a restart mid-call reuses it, and the queue keeps one row per id, so one
//      observation is structured once;
//   4. Sathi's reading is queued as `experiment.observation.structure` - UNREVIEWED: the farmer reviews it on the experiment page (P1).
// A draft waiting for Sathi is asked for again and kept in `fisDrafts`. A failure leaves the row waiting for the next run (an AI failure never blocks:
// the observation is already saved raw). It runs after every pull (`onExperimentsReconciled`) and when the phone comes online (`installFisPendingWorker`).
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { FisPendingAiRow } from '../../../infrastructure/storage/experimentRows';
import type {
    FisDraftRequestType, FisDraftResponseType, FisObservationRequestType, FisObservationResponseType, FisQuestionsRequestType, FisQuestionsResponseType,
} from '../../../../../../../sync-contract/schemas/fis-api.zod';
import { TranscribeStreamConsumer } from '../../../infrastructure/ai/TranscribeStreamConsumer';
import { addObservation, mintFisId, structureObservation } from './experimentCommands';
import { getLocalExperiment } from './experimentsLocal';
import { subscribeExperimentsReconciled } from './experimentsEvents';

export interface FisPendingApi {
    fisQuestions(request: FisQuestionsRequestType): Promise<FisQuestionsResponseType>;
    fisDraft(request: FisDraftRequestType): Promise<FisDraftResponseType>;
    fisObservation(request: FisObservationRequestType): Promise<FisObservationResponseType>;
}

export interface FisPendingDeps {
    /** The heard words of a clip, or null when nothing was heard (the row keeps waiting). */
    transcribe?: (audio: Blob, recordedAtUtc: string, farmId: string, signal: AbortSignal) => Promise<string | null>;
    isOnline?: () => boolean;
}

/** After this many failed tries a row stops being asked automatically (it stays, marked failed, never deleted). */
export const FIS_PENDING_MAX_ATTEMPTS = 8;

async function transcribeWithStream(audio: Blob, recordedAtUtc: string, farmId: string, signal: AbortSignal): Promise<string | null> {
    let text: string | null = null;
    for await (const event of new TranscribeStreamConsumer().consume(audio, 'mr-IN', 'codemix', recordedAtUtc, signal, farmId)) {
        if (event.type === 'transcript_final') text = event.text;
        if (event.type === 'error') return null;
    }
    return text && text.trim().length > 0 ? text : null;
}

const nowIso = (): string => new Date().toISOString();

async function failOnce(db: AgriLogDatabase, row: FisPendingAiRow): Promise<void> {
    const attempts = row.attempts + 1;
    await db.fisPendingAi.update(row.id!, { attempts, status: attempts >= FIS_PENDING_MAX_ATTEMPTS ? 'failed' : 'waiting', updatedAt: nowIso() });
}

async function runObservation(db: AgriLogDatabase, row: FisPendingAiRow, api: FisPendingApi, deps: Required<FisPendingDeps>): Promise<void> {
    if (!row.observationId || !row.observation) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    let said = row.said;
    if (said === null) {
        if (!row.audio) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
        said = await deps.transcribe(row.audio, row.recordedAtUtc, row.farmId, new AbortController().signal);
        if (said === null) { await failOnce(db, row); return; }
        await db.fisPendingAi.update(row.id!, { said, audio: null, updatedAt: nowIso() });
    }
    if (!row.addQueued) {
        await addObservation({
            observationId: row.observationId, experimentId: row.experimentId, planItemId: row.observation.planItemId, dayNumber: row.observation.dayNumber,
            recordedAtUtc: row.recordedAtUtc, said, saidMode: row.saidMode, outcome: row.observation.outcome, followUp: row.observation.followUp,
            reading: null, reviewed: false, stamp: null,
        });
        await db.fisPendingAi.update(row.id!, { addQueued: true, updatedAt: nowIso() });
    }

    const experiment = await getLocalExperiment(db, row.experimentId);
    if (!experiment?.version) { await failOnce(db, row); return; }

    // minted and kept BEFORE the call: a restart reuses it
    let readingId = row.readingId;
    if (!readingId) {
        readingId = mintFisId();
        await db.fisPendingAi.update(row.id!, { readingId, updatedAt: nowIso() });
    }

    const dueItem = experiment.version.plan.find(p => p.id === row.observation!.planItemId) ?? null;
    const followUp = row.observation.followUp;
    const response = await api.fisObservation({
        farmId: row.farmId, experimentId: row.experimentId, observationId: row.observationId, said, saidMode: row.saidMode, dueItem,
        criteria: experiment.version.criteria, designKind: experiment.version.design.kind,
        followUpAnswer: followUp ? { question: followUp.question, text: followUp.answer, mode: followUp.mode } : null, language: row.language,
    });
    if (response.source !== 'sathi' || !response.reading || !response.promptVersion || !response.promptHash || !response.model) {
        await failOnce(db, { ...row, readingId });
        return;
    }
    await structureObservation({
        readingId, observationId: row.observationId, experimentId: row.experimentId, reading: response.reading,
        promptVersion: response.promptVersion, promptHash: response.promptHash, model: response.model,
    });
    await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() });
}

async function runDraft(db: AgriLogDatabase, row: FisPendingAiRow, api: FisPendingApi): Promise<void> {
    const draft = await db.fisDrafts.get(row.experimentId);
    if (!draft || !draft.experimentType) { await failOnce(db, row); return; }
    const response = await api.fisDraft({
        farmId: draft.farmId, plotId: draft.plotId, cropCycleId: draft.cropCycleId, experimentId: draft.experimentId, ideaText: draft.ideaText,
        startKind: draft.startKind, experimentType: draft.experimentType as FisDraftRequestType['experimentType'], questions: draft.questions,
        answers: draft.answers, language: row.language,
    });
    if (response.source !== 'sathi' || !response.draft) { await failOnce(db, row); return; }
    await db.fisDrafts.update(draft.experimentId, {
        draft: response.draft, draftStamp: { promptVersion: response.promptVersion, promptHash: response.promptHash, model: response.model }, updatedAt: nowIso(),
    });
    await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() });
}

async function runIdea(db: AgriLogDatabase, row: FisPendingAiRow, api: FisPendingApi, deps: Required<FisPendingDeps>): Promise<void> {
    const draft = await db.fisDrafts.get(row.experimentId);
    if (!draft) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    let ideaText = row.said ?? draft.ideaText;
    if (!ideaText && row.audio) {
        const heard = await deps.transcribe(row.audio, row.recordedAtUtc, row.farmId, new AbortController().signal);
        if (heard === null) { await failOnce(db, row); return; }
        ideaText = heard;
        await db.fisPendingAi.update(row.id!, { said: heard, audio: null, updatedAt: nowIso() });
    }
    const response = await api.fisQuestions({
        farmId: draft.farmId, plotId: draft.plotId, cropCycleId: draft.cropCycleId, ideaText, ideaMode: draft.ideaMode, varietyHint: null, language: row.language,
    });
    await db.fisDrafts.update(draft.experimentId, {
        questions: response.questions, questionSource: response.source, experimentType: response.experimentType, updatedAt: nowIso(),
    });
    await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() });
}

let running: Promise<void> | null = null;

/** Runs every waiting row once (never two runs at the same time). Never throws. */
export function runFisPending(db: AgriLogDatabase, api: FisPendingApi, deps: FisPendingDeps = {}): Promise<void> {
    if (running) return running;
    const resolved: Required<FisPendingDeps> = {
        transcribe: deps.transcribe ?? transcribeWithStream,
        isOnline: deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false),
    };
    running = (async () => {
        if (!resolved.isOnline()) return;
        const rows = (await db.fisPendingAi.where('status').equals('waiting').toArray()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        for (const row of rows) {
            if (!resolved.isOnline()) return;
            const fresh = await db.fisPendingAi.get(row.id!);
            if (!fresh || fresh.status !== 'waiting') continue;
            try {
                if (fresh.kind === 'observation') await runObservation(db, fresh, api, resolved);
                else if (fresh.kind === 'draft') await runDraft(db, fresh, api);
                else await runIdea(db, fresh, api, resolved);
            } catch {
                const now = await db.fisPendingAi.get(row.id!);
                if (now && now.status === 'waiting') await failOnce(db, now);
            }
        }
    })().catch(() => undefined).finally(() => { running = null; });
    return running;
}

/** Runs the waiting work after every pull and whenever the phone comes online. Returns the stop. */
export function installFisPendingWorker(getDb: () => AgriLogDatabase, api: FisPendingApi, deps: FisPendingDeps = {}): () => void {
    const run = () => { void runFisPending(getDb(), api, deps); };
    const stopPull = subscribeExperimentsReconciled(db => runFisPending(db, api, deps));
    if (typeof window !== 'undefined') window.addEventListener('online', run);
    return () => {
        stopPull();
        if (typeof window !== 'undefined') window.removeEventListener('online', run);
    };
}
