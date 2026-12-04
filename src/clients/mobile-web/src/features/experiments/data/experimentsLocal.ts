// spec: farmer-experiments-fis-2026-11-30 (Task P2; P10) - experiments AS THIS PHONE KNOWS THEM: the server's rows (the seven v34 cache stores, the
// truth) with this phone's unanswered `experiment.*` changes laid over them in the order they were made, each marked `pending`, and the Sathi work
// still waiting (`fisPendingAi`) marked `sathiPending`. Queued intent is never drawn as saved. A change the server refused (parked) is not laid over.
//
// The reviewed rule (P1): an observation is `reviewed` only when the farmer saw its reading on a review card when recording (`reviewedAtRecord`) or
// kept it on a later review (`latestReview.decision === 'keep'`). A reading structured later, and every work-log observation, is unreviewed until then.
import type { AgriLogDatabase, MutationQueueStatus } from '../../../infrastructure/storage/DexieDatabase';
import type {
    ExperimentCloseRow, ExperimentLogLinkRow, ExperimentRow, ExperimentStatus, ObservationSource, ReviewDecision,
} from '../../../infrastructure/storage/experimentRows';
import { EXPERIMENT_MUTATION_NAMES } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import type {
    FisAnswerType, FisDraftType, FisQuestionType, FisReadingType, OutcomeType,
} from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { nextDue as nextDueOf, type DueItem } from '../model/experimentModel';

export interface LocalReview {
    decision: ReviewDecision;
    outcome: OutcomeType | null;
    byUserId: string | null;
    atUtc: string;
}

export interface LocalObservation {
    id: string;
    experimentId: string;
    source: ObservationSource;
    dailyLogId: string | null;
    planItemId: string | null;
    dayNumber: number;
    byUserId: string | null;
    recordedAtUtc: string;
    said: string;
    saidMode: 'voice' | 'typed' | 'photoOnly';
    outcome: OutcomeType | null;
    reading: FisReadingType | null;
    reviewedAtRecord: boolean;
    latestReview: LocalReview | null;
    /** P1: counts toward readiness only when true. */
    reviewed: boolean;
    /** Some change of it is still waiting to reach the server. */
    pending: boolean;
    /** Sathi has not read it yet (it waits for the network). */
    waitingForSathi: boolean;
    /** Something he said here is still only his voice on this phone (the words, or the follow-up answer). */
    voiceKept?: boolean;
}

export interface LocalAnswer {
    id: string;
    question: FisQuestionType | null;
    answer: FisAnswerType;
    questionSource: 'sathi' | 'bank' | null;
    answeredAtUtc: string;
    pending: boolean;
}

export interface LocalExperiment {
    id: string;
    /** 1, 2, 3 ... per farm, in the order the experiments were made. */
    displayNo: number;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    cropName: string | null;
    plotName: string | null;
    status: ExperimentStatus;
    ideaText: string;
    ideaMode: 'voice' | 'typed';
    startKind: 'now' | 'started';
    startDate: string | null;
    remindersOn: boolean;
    /** The current protocol (the newest version), null before confirm. */
    version: FisDraftType | null;
    /** 0 before confirm. */
    versionNo: number;
    answers: LocalAnswer[];
    /** false when the server sent no answers to this reader (not theirs to read). */
    answersReadable: boolean;
    observations: LocalObservation[];
    logLinks: ExperimentLogLinkRow[];
    close: ExperimentCloseRow | null;
    createdByUserId: string | null;
    createdAtUtc: string;
    pending: boolean;
    sathiPending: boolean;
    /** A drafted experiment waits on THIS phone for his yes (only the phone that told the idea holds its draft): its review card can be opened. */
    draftReady: boolean;
    /** The next plan point due on or after today (local), or null. */
    nextDue: DueItem | null;
    /** true when the create is still queued on this phone: the one using it made the experiment. */
    createdHere?: boolean;
    /** Creation questions he answered by voice that is not written down yet. */
    waitingAnswers?: { key: string; question: FisQuestionType }[];
    /** His spoken conclusion kept on this phone; `outcome` is null until he has chosen it. */
    keptClose?: { rowId: number; closeId: string; kind: 'done' | 'stopped'; outcome: Exclude<OutcomeType, 'base'> | null } | null;
    /** His spoken new objective kept on this phone; `placement` is null until he has chosen it. */
    keptObjective?: { rowId: number; placement: 'same' | 'new' | null; dayNumber: number } | null;
}

/** An idea he spoke that could not be heard then and is not an experiment yet. `words` is null while it has not been heard. */
export interface WaitingIdea {
    id: string;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    cropName: string | null;
    plotName: string | null;
    words: string | null;
}

const WAITING: ReadonlySet<MutationQueueStatus> = new Set<MutationQueueStatus>(['PENDING', 'SENDING', 'FAILED']);
const FIS_TYPES: readonly string[] = EXPERIMENT_MUTATION_NAMES;

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});
const nameOf = (payload: unknown, key: string): string | null => {
    const v = asRecord(payload)[key];
    return typeof v === 'string' && v.trim().length > 0 ? v : null;
};

/** Today on this phone, YYYY-MM-DD in local time. */
export const localToday = (now: Date = new Date()): string =>
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const isReviewed = (o: { reviewedAtRecord: boolean; latestReview: LocalReview | null }): boolean =>
    o.reviewedAtRecord || o.latestReview?.decision === 'keep';

async function serverExperiment(db: AgriLogDatabase, row: ExperimentRow): Promise<LocalExperiment> {
    const [versions, answers, observations, readings, reviews, logLinks] = await Promise.all([
        db.experimentVersions.where('experimentId').equals(row.id).toArray(),
        db.experimentAnswers.where('experimentId').equals(row.id).toArray(),
        db.experimentObservations.where('experimentId').equals(row.id).toArray(),
        db.experimentReadings.where('experimentId').equals(row.id).toArray(),
        db.experimentReviews.where('experimentId').equals(row.id).toArray(),
        db.experimentLogLinks.where('experimentId').equals(row.id).toArray(),
    ]);
    const latest = versions.sort((a, b) => b.versionNo - a.versionNo)[0] ?? null;
    const readingOf = new Map(readings.map(r => [r.observationId, r.reading]));
    const reviewOf = new Map<string, LocalReview>();
    for (const r of reviews.sort((a, b) => a.atUtc.localeCompare(b.atUtc))) {
        reviewOf.set(r.observationId, { decision: r.decision, outcome: r.outcome, byUserId: r.byUserId, atUtc: r.atUtc });
    }
    return {
        id: row.id, displayNo: 0, farmId: row.farmId, plotId: row.plotId, cropCycleId: row.cropCycleId, cropName: null, plotName: null,
        status: row.status, ideaText: row.ideaText, ideaMode: row.ideaMode, startKind: row.startKind, startDate: row.startDate, remindersOn: row.remindersOn,
        version: latest?.protocol ?? null, versionNo: latest?.versionNo ?? 0,
        answers: answers.map(a => ({ id: a.id, question: a.question, answer: a.answer, questionSource: a.questionSource, answeredAtUtc: a.answeredAtUtc, pending: false })),
        answersReadable: row.answersReadable,
        observations: observations.map(o => {
            const latestReview = reviewOf.get(o.id) ?? null;
            return {
                ...o, reading: readingOf.get(o.id) ?? null, latestReview, reviewed: isReviewed({ reviewedAtRecord: o.reviewedAtRecord, latestReview }),
                pending: false, waitingForSathi: false,
            };
        }),
        logLinks, close: row.close, createdByUserId: row.createdByUserId, createdAtUtc: row.createdAtUtc, pending: false, sathiPending: false,
        draftReady: false, nextDue: null,
    };
}

/** Lays one queued change over the experiments (in the order made). */
function layOver(all: Map<string, LocalExperiment>, type: string, payload: Record<string, unknown>): void {
    const experimentId = nameOf(payload, 'experimentId');
    if (!experimentId) return;
    if (type === SyncMutationName.ExperimentCreate) {
        if (all.has(experimentId)) { all.get(experimentId)!.pending = true; return; }
        all.set(experimentId, {
            id: experimentId, displayNo: 0, farmId: String(payload.farmId), plotId: String(payload.plotId), cropCycleId: nameOf(payload, 'cropCycleId'),
            cropName: null, plotName: null, status: 'idea', ideaText: String(payload.ideaText ?? ''), ideaMode: payload.ideaMode === 'voice' ? 'voice' : 'typed',
            startKind: payload.startKind === 'started' ? 'started' : 'now', startDate: null, remindersOn: false, version: null, versionNo: 0, answers: [],
            answersReadable: true, observations: [], logLinks: [], close: null, createdByUserId: null, createdAtUtc: String(payload.createdAtUtc ?? ''),
            pending: true, sathiPending: false, draftReady: false, nextDue: null, createdHere: true,
        });
        return;
    }
    const e = all.get(experimentId);
    if (!e) return;
    e.pending = true;
    switch (type) {
        case SyncMutationName.ExperimentAnswerSave: {
            const answer = payload.answer as FisAnswerType;
            e.answers = e.answers.filter(a => a.answer.key !== answer.key);
            e.answers.push({
                id: String(payload.answerId), question: payload.question as FisQuestionType, answer,
                questionSource: payload.questionSource === 'sathi' ? 'sathi' : 'bank', answeredAtUtc: String(payload.answeredAtUtc), pending: true,
            });
            break;
        }
        case SyncMutationName.ExperimentConfirm:
            e.version = payload.draft as FisDraftType;
            e.versionNo = Math.max(e.versionNo, 0) + 1;
            e.status = 'running';
            e.startDate = String(payload.startDate);
            e.remindersOn = payload.remindersOn === true;
            break;
        case SyncMutationName.ExperimentPlanUpdate:
            if (e.version) { e.version = { ...e.version, plan: payload.plan as FisDraftType['plan'] }; e.versionNo += 1; }
            break;
        case SyncMutationName.ExperimentObjectiveAdd:
            if (e.version) {
                const criterion = payload.criterion as FisDraftType['criteria'][number] | null;
                e.version = {
                    ...e.version,
                    objectives: [...e.version.objectives, payload.objective as FisDraftType['objectives'][number]],
                    criteria: criterion ? [...e.version.criteria, criterion] : e.version.criteria,
                };
                e.versionNo += 1;
            }
            break;
        case SyncMutationName.ExperimentObservationAdd: {
            const id = String(payload.observationId);
            if (e.observations.some(o => o.id === id)) { e.observations.find(o => o.id === id)!.pending = true; break; }
            const reading = (payload.reading ?? null) as FisReadingType | null;
            e.observations.push({
                id, experimentId, source: 'farmer', dailyLogId: null, planItemId: nameOf(payload, 'planItemId'), dayNumber: Number(payload.dayNumber),
                byUserId: null, recordedAtUtc: String(payload.recordedAtUtc), said: String(payload.said ?? ''),
                saidMode: (payload.saidMode as LocalObservation['saidMode']) ?? 'typed', outcome: (payload.outcome ?? null) as OutcomeType | null, reading,
                reviewedAtRecord: payload.reviewed === true && reading !== null, latestReview: null,
                reviewed: payload.reviewed === true && reading !== null, pending: true, waitingForSathi: false,
            });
            break;
        }
        case SyncMutationName.ExperimentObservationStructure: {
            const o = e.observations.find(x => x.id === payload.observationId);
            if (o) { o.reading = payload.reading as FisReadingType; o.pending = true; }
            break;
        }
        case SyncMutationName.ExperimentObservationReview: {
            const o = e.observations.find(x => x.id === payload.observationId);
            if (o) {
                o.latestReview = {
                    decision: payload.decision === 'notThis' ? 'notThis' : 'keep', outcome: (payload.outcome ?? null) as OutcomeType | null, byUserId: null,
                    atUtc: String(payload.reviewedAtUtc),
                };
                if (o.latestReview.outcome) o.outcome = o.latestReview.outcome;
                o.reviewed = isReviewed(o);
                o.pending = true;
            }
            break;
        }
        case SyncMutationName.ExperimentClose:
            e.status = payload.kind === 'stopped' ? 'stopped' : 'done';
            e.close = {
                kind: payload.kind === 'stopped' ? 'stopped' : 'done', outcome: (payload.outcome ?? null) as ExperimentCloseRow['outcome'], byUserId: null,
                atUtc: String(payload.closedAtUtc), conclusion: String(payload.conclusion ?? ''),
            };
            break;
    }
}

async function placeNames(db: AgriLogDatabase, plotId: string, cropCycleId: string | null): Promise<{ plotName: string | null; cropName: string | null }> {
    const plot = await db.plots.get(plotId);
    const cycle = cropCycleId ? await db.cropCycles.get(cropCycleId) : (await db.cropCycles.where('plotId').equals(plotId).toArray())[0];
    return { plotName: nameOf(plot?.payload, 'name'), cropName: nameOf(cycle?.payload, 'cropName') };
}

/** One farm's kept ideas that are not experiments yet (none whose id is already among `experiments`), oldest first. */
export async function getWaitingIdeas(db: AgriLogDatabase, farmId: string, experiments: readonly { id: string }[]): Promise<WaitingIdea[]> {
    const made = new Set(experiments.map(e => e.id));
    const rows = (await db.fisDrafts.toArray())
        .filter(r => r.keptIdea === true && r.farmId === farmId && r.confirmedAtUtc === null && !made.has(r.experimentId))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    return Promise.all(rows.map(async r => ({
        id: r.experimentId, farmId: r.farmId, plotId: r.plotId, cropCycleId: r.cropCycleId, ...(await placeNames(db, r.plotId, r.cropCycleId)),
        words: r.ideaText.trim() || null,
    })));
}

async function buildAll(db: AgriLogDatabase, today: string): Promise<LocalExperiment[]> {
    const all = new Map<string, LocalExperiment>();
    for (const row of await db.experiments.toArray()) all.set(row.id, await serverExperiment(db, row));

    const queued = (await db.mutationQueue.where('mutationType').anyOf([...FIS_TYPES]).filter(r => WAITING.has(r.status)).toArray())
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id ?? 0) - (b.id ?? 0));
    for (const row of queued) layOver(all, row.mutationType, asRecord(row.payload));

    // Sathi work still waiting: an observation held as audio only is shown (its words come when heard); every waiting one is marked.
    for (const p of await db.fisPendingAi.where('status').equals('waiting').toArray()) {
        const e = all.get(p.experimentId);
        if (!e) continue;
        e.sathiPending = true;
        if (p.kind === 'answer' && p.answer) {
            const key = p.answer.question.key;
            e.waitingAnswers = [...(e.waitingAnswers ?? []).filter(a => a.key !== key), { key, question: p.answer.question }];
        }
        if (p.kind === 'close' && p.close && e.status === 'running') {
            e.keptClose = { rowId: p.id!, closeId: p.close.closeId, kind: p.close.kind, outcome: p.close.outcome };
        }
        if (p.kind === 'objective' && p.objective && e.status === 'running') {
            e.keptObjective = { rowId: p.id!, placement: p.objective.placement, dayNumber: p.objective.dayNumber };
        }
        if (p.kind !== 'observation' || !p.observationId) continue;
        const voiceKept = (p.said === null && p.audio !== null) || Boolean(p.followAudio);
        const o = e.observations.find(x => x.id === p.observationId);
        if (o) { o.waitingForSathi = true; o.voiceKept = voiceKept; continue; }
        if (!p.addQueued && p.observation) {
            e.observations.push({
                id: p.observationId, experimentId: e.id, source: 'farmer', dailyLogId: null, planItemId: p.observation.planItemId,
                dayNumber: p.observation.dayNumber, byUserId: null, recordedAtUtc: p.recordedAtUtc, said: p.said ?? '', saidMode: p.saidMode,
                outcome: p.observation.outcome, reading: null, reviewedAtRecord: false, latestReview: null, reviewed: false, pending: true, waitingForSathi: true,
                voiceKept,
            });
        }
    }

    const list = [...all.values()];
    const byFarm = new Map<string, LocalExperiment[]>();
    for (const e of list) byFarm.set(e.farmId, [...(byFarm.get(e.farmId) ?? []), e]);
    for (const group of byFarm.values()) {
        group.sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc) || a.id.localeCompare(b.id)).forEach((e, i) => { e.displayNo = i + 1; });
    }
    for (const e of list) {
        e.observations.sort((a, b) => a.dayNumber - b.dayNumber || a.recordedAtUtc.localeCompare(b.recordedAtUtc));
        Object.assign(e, await placeNames(db, e.plotId, e.cropCycleId));
        const deck = e.status === 'idea' ? await db.fisDrafts.get(e.id) : undefined;
        e.draftReady = Boolean(deck?.draft) && deck?.confirmedAtUtc === null;
        e.nextDue = nextDueOf(e, today);
    }
    return list.sort((a, b) => a.farmId.localeCompare(b.farmId) || a.displayNo - b.displayNo);
}

/** Every experiment this phone may show (no plotId = all of them, for the list), or one plot's. */
export async function getLocalExperiments(db: AgriLogDatabase, options: { plotId?: string; today?: string } = {}): Promise<LocalExperiment[]> {
    const all = await buildAll(db, options.today ?? localToday());
    return options.plotId ? all.filter(e => e.plotId === options.plotId) : all;
}

export async function getLocalExperiment(db: AgriLogDatabase, id: string, today?: string): Promise<LocalExperiment | null> {
    return (await buildAll(db, today ?? localToday())).find(e => e.id === id) ?? null;
}
