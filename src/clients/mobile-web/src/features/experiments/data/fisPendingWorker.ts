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
// Register S2, voice answers that could not be heard when he gave them. A creation question: heard, then saved as his answer of the moment he spoke
// (the draft is not asked while one waits). The follow-up of an observation: the add waits for it; after the tries the observation goes with his main
// words and the follow-up clip stays on the phone. His conclusion and a new objective: sent only once HE has made his choice, with his heard words;
// if the experiment has moved on meanwhile they are set aside. Each of these is the only copy of his words, so it is never given up.
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { FisPendingAiRow } from '../../../infrastructure/storage/experimentRows';
import type {
    FisDraftRequestType, FisDraftResponseType, FisObservationRequestType, FisObservationResponseType, FisQuestionsRequestType, FisQuestionsResponseType,
} from '../../../../../../../sync-contract/schemas/fis-api.zod';
import { TranscribeStreamConsumer } from '../../../infrastructure/ai/TranscribeStreamConsumer';
import { nextObjectiveId } from '../model/experimentModel';
import { withHeardAnswers } from '../model/keptVoice';
import { addObjective, addObservation, closeExperiment, mintFisId, saveAnswer, structureObservation } from './experimentCommands';
import { getLocalExperiment, type LocalExperiment } from './experimentsLocal';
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
const ANSWER_MAX = 600;
const CONCLUSION_MAX = 1000;
const OBJECTIVE_MAX = 200;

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

/** An idea not yet heard, an observation not yet queued, or a kept voice answer: nothing else holds what he said, and a stopped row would drop out of sight. */
const isOnlyCopy = (row: FisPendingAiRow): boolean =>
    (row.kind === 'idea' && row.said === null) || (row.kind === 'observation' && !row.addQueued)
    || row.kind === 'answer' || row.kind === 'close' || row.kind === 'objective';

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
    let followUp = row.observation.followUp;
    if (!row.addQueued) {
        if (followUp && row.followAudio && followUp.answer === '') {
            const heard = await deps.transcribe(row.followAudio, row.recordedAtUtc, row.farmId, new AbortController().signal);
            if (heard !== null) {
                followUp = { ...followUp, answer: heard.slice(0, ANSWER_MAX) };
                await db.fisPendingAi.update(row.id!, { observation: { ...row.observation, followUp }, followAudio: null, updatedAt: nowIso() });
            } else if (row.attempts + 1 < FIS_PENDING_MAX_ATTEMPTS) {
                await failOnce(db, row.id!);
                return;
            }
            // after the tries his main words are held back no longer; the follow-up clip stays on this row
        }
        await addObservation({
            observationId: row.observationId, experimentId: row.experimentId, planItemId: row.observation.planItemId, dayNumber: row.observation.dayNumber,
            recordedAtUtc: row.recordedAtUtc, said, saidMode: row.saidMode, outcome: row.observation.outcome, followUp,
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
    const response = await api.fisObservation({
        farmId: row.farmId, experimentId: row.experimentId, observationId: row.observationId, said, saidMode: row.saidMode, dueItem,
        criteria: experiment.version.criteria, designKind: experiment.version.design.kind,
        // a follow-up that was never heard is not shown to Sathi as an empty answer
        followUpAnswer: followUp && !(followUp.mode === 'voice' && followUp.answer === '') ? { question: followUp.question, text: followUp.answer, mode: followUp.mode } : null,
        language: row.language,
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
    const stored = await db.fisDrafts.get(row.experimentId);
    if (!stored || !stored.experimentType) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    // he already has a draft (or has confirmed it): his corrections are never written over
    if (stored.draft || stored.confirmedAtUtc !== null) { await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() }); return; }
    // never asked without an answer he gave by voice: it waits (no try counted) until those words are written down
    const draft = withHeardAnswers(stored, await db.fisPendingAi.where('experimentId').equals(row.experimentId).toArray());
    if ((draft.keptVoice?.length ?? 0) > 0) return;
    if (draft !== stored) await db.fisDrafts.update(row.experimentId, { answers: draft.answers, keptVoice: draft.keptVoice });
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

/** The words of a kept clip (heard once, then stored on the row), or null when it still cannot be heard. */
async function hearKept(db: AgriLogDatabase, row: FisPendingAiRow, deps: Required<FisPendingDeps>, max: number): Promise<string | null> {
    if (row.said !== null) return row.said;
    if (!row.audio) return null;
    const words = await deps.transcribe(row.audio, row.recordedAtUtc, row.farmId, new AbortController().signal);
    return words === null ? null : words.slice(0, max);
}

const stillWaiting = async (db: AgriLogDatabase, id: number): Promise<boolean> => (await db.fisPendingAi.get(id))?.status === 'waiting';

const finish = (db: AgriLogDatabase, id: number, said: string): Promise<unknown> =>
    db.fisPendingAi.update(id, { said, audio: null, status: 'done', updatedAt: nowIso() });

/** A spoken answer to a creation question: heard, saved as his answer of that moment, and put in the deck row (with the fills it makes). */
async function runAnswer(db: AgriLogDatabase, row: FisPendingAiRow, deps: Required<FisPendingDeps>): Promise<void> {
    const meta = row.answer;
    if (!meta || !(await db.fisDrafts.get(row.experimentId))) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    const said = await hearKept(db, row, deps, ANSWER_MAX);
    if (said === null) { await failOnce(db, row.id!); return; }
    // he may have answered it another way while the clip was being heard: then it is set aside, and nothing is sent
    if (!(await stillWaiting(db, row.id!))) return;
    const deck = (await db.fisDrafts.get(row.experimentId))!;
    const merged = withHeardAnswers(deck, [{ ...row, said, status: 'done' }]);
    const stamp = { experimentId: row.experimentId, questionSource: meta.questionSource, promptVersion: meta.promptVersion, promptHash: meta.promptHash };
    await saveAnswer({
        ...stamp, question: meta.question, answer: { key: meta.question.key, text: said, mode: 'voice' }, answerId: meta.answerId, answeredAtUtc: row.recordedAtUtc,
    });
    for (const filled of merged.answers.filter(a => a.mode === 'auto' && a.fromKey === meta.question.key)) {
        const question = merged.questions.find(q => q.key === filled.key);
        if (question) await saveAnswer({ ...stamp, question, answer: filled, answeredAtUtc: row.recordedAtUtc });
    }
    await db.transaction('rw', [db.fisDrafts, db.fisPendingAi], async () => {
        await finish(db, row.id!, said);
        const held = await db.fisDrafts.get(row.experimentId);
        if (!held || held.confirmedAtUtc !== null) return;
        const next = withHeardAnswers(held, [{ ...row, said, status: 'done' }]);
        if (next !== held) await db.fisDrafts.update(row.experimentId, { answers: next.answers, keptVoice: next.keptVoice, updatedAt: nowIso() });
    });
    tellWaitingWork(row.experimentId);
}

/** The experiment a kept conclusion or objective belongs to, only while it is still running. */
async function runningExperiment(db: AgriLogDatabase, id: string): Promise<LocalExperiment | null | 'moved-on'> {
    const experiment = await getLocalExperiment(db, id);
    if (!experiment) return null;
    return experiment.status === 'running' ? experiment : 'moved-on';
}

/** His spoken conclusion, once HE has chosen the outcome. */
async function runClose(db: AgriLogDatabase, row: FisPendingAiRow, deps: Required<FisPendingDeps>): Promise<void> {
    const close = row.close;
    if (!close) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    // waiting for him, not for the network: no try is counted
    if (!close.outcome) return;
    const experiment = await runningExperiment(db, row.experimentId);
    if (experiment === null) return;
    // closed another way meanwhile: the clip stays on the phone, nothing is sent
    if (experiment === 'moved-on') { await db.fisPendingAi.update(row.id!, { status: 'done', updatedAt: nowIso() }); return; }
    const said = await hearKept(db, row, deps, CONCLUSION_MAX);
    if (said === null) { await failOnce(db, row.id!); return; }
    if (!(await stillWaiting(db, row.id!))) return;
    await closeExperiment({
        closeId: close.closeId, experimentId: row.experimentId, kind: close.kind, conclusion: said, conclusionMode: 'voice', outcome: close.outcome,
        closedAtUtc: close.decidedAtUtc ?? row.recordedAtUtc,
    });
    await finish(db, row.id!, said);
    tellWaitingWork(row.experimentId);
}

/** His spoken new objective, once HE has chosen where it goes: added after the objectives the current version has. */
async function runObjective(db: AgriLogDatabase, row: FisPendingAiRow, deps: Required<FisPendingDeps>): Promise<void> {
    const objective = row.objective;
    if (!objective) { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    if (!objective.placement) return;
    const before = await runningExperiment(db, row.experimentId);
    if (before === null || (before !== 'moved-on' && !before.version)) return;
    if (before === 'moved-on') { await db.fisPendingAi.update(row.id!, { status: 'failed', updatedAt: nowIso() }); return; }
    const said = await hearKept(db, row, deps, ANSWER_MAX);
    if (said === null) { await failOnce(db, row.id!); return; }
    if (!(await stillWaiting(db, row.id!))) return;
    const experiment = await getLocalExperiment(db, row.experimentId);
    if (!experiment?.version) return;
    await addObjective({
        versionId: objective.versionId, experimentId: row.experimentId, baseVersionNo: experiment.versionNo,
        objective: { id: nextObjectiveId(experiment), text: said.slice(0, OBJECTIVE_MAX) }, criterion: null, placement: objective.placement, saidText: said,
    });
    await finish(db, row.id!, said);
    tellWaitingWork(row.experimentId);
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
        // spoken answers first: a draft is never asked before them
        const rank = (r: FisPendingAiRow): number => (r.kind === 'answer' ? 0 : 1);
        const rows = (await db.fisPendingAi.where('status').equals('waiting').toArray())
            .sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt));
        for (const row of rows) {
            if (!resolved.isOnline()) return;
            const fresh = await db.fisPendingAi.get(row.id!);
            if (!fresh || fresh.status !== 'waiting' || isResting(fresh)) continue;
            try {
                switch (fresh.kind) {
                    case 'observation': await runObservation(db, fresh, api, resolved); break;
                    case 'draft': await runDraft(db, fresh, api); break;
                    case 'idea': await runIdea(db, fresh, resolved); break;
                    case 'answer': await runAnswer(db, fresh, resolved); break;
                    case 'close': await runClose(db, fresh, resolved); break;
                    case 'objective': await runObjective(db, fresh, resolved); break;
                }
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
