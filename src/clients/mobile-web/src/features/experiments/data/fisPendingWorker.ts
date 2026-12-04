// spec: farmer-experiments-fis-2026-11-30 (Task P2) - the प्रयोग साथी work that waits for the network (`fisPendingAi`).
//
// When online, each waiting row is taken in the order it was made:
//   1. words not yet heard: the audio is transcribed (TranscribeStreamConsumer, mr-IN / codemix, with the farm);
//   2. an observation held as audio only gets its `experiment.observation.add` now, with the words (unreviewed, no reading). It cannot be queued
//      sooner: the server refuses a spoken observation with no words, and no mutation adds words to one later;
//   3. `readingId` is minted and STORED on the row BEFORE the Sathi call - a restart mid-call reuses it, and the queue keeps one row per id, so one
//      observation is structured once;
//   4. Sathi's reading is queued as `experiment.observation.structure` - UNREVIEWED: the farmer reviews it on the experiment page (P1).
// A spoken idea held as audio is only HEARD here: its words go into its deck row, and the creation deck asks Sathi with him there (the match check,
// D-209a, is his decision).
// A draft waiting for Sathi is asked for again and kept in `fisDrafts` (never over a draft already there); it is never given up, as nothing else
// would ask for it. A failure leaves the row waiting for the next run (an AI failure never blocks: the observation is already saved raw). A heard idea
// or an arrived draft is told to the open screens (`FIS_WAITING_WORK_EVENT`). It runs after every pull (`onExperimentsReconciled`) and when the phone
// comes online (`installFisPendingWorker`).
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

/**
 * A row that is the ONLY place his words are held (see `isOnlyCopy`), or a waiting draft, is never marked failed: after the tries above it is tried
 * again, but only once in this long.
 */
export const FIS_ONLY_COPY_RETRY_MS = 6 * 60 * 60 * 1000;

/** Told when a waiting spoken idea has been heard or a waiting draft has arrived, so the open list, page and creation deck can show it. */
export const FIS_WAITING_WORK_EVENT = 'agrisync:fis-waiting-work';

const IDEA_MAX = 2000;

async function transcribeWithStream(audio: Blob, recordedAtUtc: string, farmId: string, signal: AbortSignal): Promise<string | null> {
    let text: string | null = null;
    for await (const event of new TranscribeStreamConsumer().consume(audio, 'mr-IN', 'codemix', recordedAtUtc, signal, farmId)) {
        if (event.type === 'transcript_final') text = event.text;
        if (event.type === 'error') return null;
    }
    return text && text.trim().length > 0 ? text : null;
}

const nowIso = (): string => new Date().toISOString();

const tellWaitingWork = (experimentId: string): void => {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FIS_WAITING_WORK_EVENT, { detail: { experimentId } }));
};

/** An idea not yet heard, or an observation not yet queued: nothing else holds what he said, and a stopped row would drop out of sight. */
const isOnlyCopy = (row: FisPendingAiRow): boolean => (row.kind === 'idea' && row.said === null) || (row.kind === 'observation' && !row.addQueued);

async function failOnce(db: AgriLogDatabase, id: number): Promise<void> {
    const row = await db.fisPendingAi.get(id);
    if (!row || row.status !== 'waiting') return;
    const attempts = row.attempts + 1;
    const givenUp = attempts >= FIS_PENDING_MAX_ATTEMPTS && row.kind !== 'draft' && !isOnlyCopy(row);
    await db.fisPendingAi.update(id, { attempts, status: givenUp ? 'failed' : 'waiting', updatedAt: nowIso() });
}

/** A row past its tries (one that is never given up) rests between tries. */
const isResting = (row: FisPendingAiRow, now: number = Date.now()): boolean =>
    row.attempts >= FIS_PENDING_MAX_ATTEMPTS && now - Date.parse(row.updatedAt) < FIS_ONLY_COPY_RETRY_MS;

async function runObservation(db: AgriLogDatabase, row: FisPendingAiRow, api: FisPendingApi, deps: Required<FisPendingDeps>): Promise<void> {
    if (!row.observationId || !row.observation) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    let said = row.said;
    if (said === null) {
        if (!row.audio) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
        said = await deps.transcribe(row.audio, row.recordedAtUtc, row.farmId, new AbortController().signal);
        if (said === null) { await failOnce(db, row.id!); return; }
        await db.fisPendingAi.update(row.id!, { said, audio: null, updatedAt: nowIso() });
    }
    if (!row.addQueued) {
        await addObservation({
            observationId: row.observationId, experimentId: row.experimentId, planItemId: row.observation.planItemId, dayNumber: row.observation.dayNumber,
            recordedAtUtc: row.recordedAtUtc, said, saidMode: row.saidMode, outcome: row.observation.outcome, followUp: row.observation.followUp,
            reading: null, reviewed: false, stamp: null,
        });
        // his words are on their way now; the tries spent hearing them do not count against the reading
        await db.fisPendingAi.update(row.id!, { addQueued: true, attempts: 0, updatedAt: nowIso() });
    }

    const experiment = await getLocalExperiment(db, row.experimentId);
    if (!experiment?.version) { await failOnce(db, row.id!); return; }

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
        await failOnce(db, row.id!);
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
    if (!draft || !draft.experimentType) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    // he already has a draft (or has confirmed it): his corrections are never written over
    if (draft.draft || draft.confirmedAtUtc !== null) { await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() }); return; }
    const response = await api.fisDraft({
        farmId: draft.farmId, plotId: draft.plotId, cropCycleId: draft.cropCycleId, experimentId: draft.experimentId, ideaText: draft.ideaText,
        startKind: draft.startKind, experimentType: draft.experimentType as FisDraftRequestType['experimentType'], questions: draft.questions,
        answers: draft.answers, language: row.language,
    });
    if (response.source !== 'sathi' || !response.draft) { await failOnce(db, row.id!); return; }
    const arrived = response.draft;
    await db.transaction('rw', [db.fisDrafts, db.fisPendingAi], async () => {
        const held = await db.fisDrafts.get(row.experimentId);
        if (held && !held.draft && held.confirmedAtUtc === null) {
            await db.fisDrafts.update(row.experimentId, {
                draft: arrived, draftStamp: { promptVersion: response.promptVersion, promptHash: response.promptHash, model: response.model }, updatedAt: nowIso(),
            });
        }
        await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() });
    });
    tellWaitingWork(row.experimentId);
}

/** A spoken idea kept as audio: only its words are heard here, and put in its deck row. */
async function runIdea(db: AgriLogDatabase, row: FisPendingAiRow, deps: Required<FisPendingDeps>): Promise<void> {
    if (!(await db.fisDrafts.get(row.experimentId)) || (row.said === null && !row.audio)) {
        await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() });
        return;
    }
    const words = row.said ?? await deps.transcribe(row.audio!, row.recordedAtUtc, row.farmId, new AbortController().signal);
    if (words === null) { await failOnce(db, row.id!); return; }
    const heard = words.slice(0, IDEA_MAX);
    const applied = await db.transaction('rw', [db.fisDrafts, db.fisPendingAi], async () => {
        // he may have said or typed it again while this clip was being heard: then it is set aside, and nothing is overwritten
        const waiting = await db.fisPendingAi.get(row.id!);
        const draft = await db.fisDrafts.get(row.experimentId);
        if (!waiting || waiting.status !== 'waiting' || !draft) return false;
        await db.fisPendingAi.update(row.id!, { said: heard, audio: null, status: 'done', updatedAt: nowIso() });
        if (draft.ideaText.trim().length > 0) return false;
        await db.fisDrafts.update(row.experimentId, { ideaText: heard, ideaMode: 'voice', updatedAt: nowIso() });
        return true;
    });
    if (applied) tellWaitingWork(row.experimentId);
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
            if (!fresh || fresh.status !== 'waiting' || isResting(fresh)) continue;
            try {
                if (fresh.kind === 'observation') await runObservation(db, fresh, api, resolved);
                else if (fresh.kind === 'draft') await runDraft(db, fresh, api);
                else await runIdea(db, fresh, resolved);
            } catch {
                await failOnce(db, row.id!);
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
