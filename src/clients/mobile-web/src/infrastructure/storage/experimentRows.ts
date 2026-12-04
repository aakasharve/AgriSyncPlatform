// spec: farmer-experiments-fis-2026-11-30 (Task P1) - the rows of the nine Dexie v34 stores of शेतीतील प्रयोग.
//
// SEVEN SERVER-CACHE stores (P10): one row = what the server holds, as the last pull that carried `experiments` said (the list is FULL on every pull, so
// the reconciler replaces the seven stores whole). A change made on this phone and not yet answered is NOT a row here: it stays in the mutation queue,
// and `getLocalExperiments` (features/experiments/data/experimentsLocal.ts) lays it over these rows with a `pending` mark.
//
// TWO PHONE-OWNED stores: `fisPendingAi` (work waiting for Sathi; it keeps the `readingId` minted BEFORE the call, so a restart mid-structure reuses it)
// and `fisDrafts` (a creation deck in progress; it keeps the `versionId` minted once for confirm, so confirming twice queues one mutation).
//
// Farmer words, Sathi text and measurements stay in separate fields, exactly as the contract keeps them.
import {
    FisAnswer, FisDraft, FisQuestion, FisReading,
    type FisAnswerType, type FisDraftType, type FisQuestionType, type FisReadingType, type OutcomeType,
} from '../../../../../../sync-contract/schemas/payloads/_fis.zod';

export type ExperimentStatus = 'idea' | 'running' | 'done' | 'stopped';
export type ObservationSource = 'farmer' | 'work_log';
export type ReviewDecision = 'keep' | 'notThis';

export interface ExperimentCloseRow {
    kind: 'done' | 'stopped';
    outcome: Exclude<OutcomeType, 'base'> | null;
    byUserId: string | null;
    atUtc: string;
    /** null when this reader may not read the closer's words. */
    conclusion: string | null;
}

export interface ExperimentRow {
    id: string;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    status: ExperimentStatus;
    ideaText: string;
    ideaMode: 'voice' | 'typed';
    startKind: 'now' | 'started';
    /** YYYY-MM-DD, null before confirm. */
    startDate: string | null;
    remindersOn: boolean;
    createdByUserId: string | null;
    createdAtUtc: string;
    close: ExperimentCloseRow | null;
    /** false when the server sent `answers: null` (this reader may not read the creator's answers). */
    answersReadable: boolean;
}

export interface ExperimentVersionRow {
    id: string;
    experimentId: string;
    versionNo: number;
    protocol: FisDraftType;
    changeNote: string | null;
    byUserId: string | null;
    atUtc: string;
    promptVersion: string | null;
    promptHash: string | null;
    model: string | null;
}

export interface ExperimentAnswerRow {
    id: string;
    experimentId: string;
    question: FisQuestionType | null;
    answer: FisAnswerType;
    questionSource: 'sathi' | 'bank' | null;
    byUserId: string | null;
    answeredAtUtc: string;
}

export interface ExperimentObservationRow {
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
    /** true only when the farmer saw the reading on a review card when recording. A work-log observation is never reviewed at record. */
    reviewedAtRecord: boolean;
}

/** Sathi's reading of one observation (one per observation). */
export interface ExperimentReadingRow {
    observationId: string;
    experimentId: string;
    reading: FisReadingType;
}

/** The latest review of an observation, as the server sent it. */
export interface ExperimentReviewRow {
    id: string;
    observationId: string;
    experimentId: string;
    decision: ReviewDecision;
    outcome: OutcomeType | null;
    byUserId: string | null;
    atUtc: string;
}

export interface ExperimentLogLinkRow {
    id: string;
    experimentId: string;
    dailyLogId: string;
    observationId: string | null;
}

/**
 * `answer` / `close` / `objective` (register S2): something he answered BY VOICE that could not be heard then - a creation question, his conclusion,
 * a new objective. The row holds the clip until the words are heard and queued; set aside (he answered another way) = `done`, the clip stays.
 */
export type FisPendingKind = 'idea' | 'draft' | 'observation' | 'answer' | 'close' | 'objective';
export type FisPendingStatus = 'waiting' | 'done' | 'failed';

/** Work waiting for Sathi. `readingId` is minted and stored BEFORE the structure call, so a restart reuses it. */
export interface FisPendingAiRow {
    id?: number;
    kind: FisPendingKind;
    experimentId: string;
    observationId: string | null;
    farmId: string;
    status: FisPendingStatus;
    createdAt: string;
    updatedAt: string;
    attempts: number;
    /** The farmer's audio when the words are not yet heard (transcribed when online). */
    audio: Blob | null;
    /** The farmer's words as typed or heard; null while only the audio is held. */
    said: string | null;
    saidMode: 'voice' | 'typed' | 'photoOnly';
    recordedAtUtc: string;
    language: 'mr' | 'en';
    /** Minted and stored BEFORE the structure call; a restart reuses it, so one observation is structured once. */
    readingId: string | null;
    /** kind 'observation': where it sits in the plan, and the farmer's own choice of outcome. */
    observation: {
        planItemId: string | null;
        dayNumber: number;
        outcome: OutcomeType | null;
        followUp: { question: string; answer: string; mode: 'voice' | 'typed' | 'chip' | 'unknown' | 'skip' } | null;
    } | null;
    /** kind 'observation': true once its `experiment.observation.add` is queued (a voice-only one waits until its words are heard). */
    addQueued: boolean;
    /** kind 'observation': his spoken follow-up answer, not yet heard; the add waits for it. Not indexed, like the three below. */
    followAudio?: Blob | null;
    /** kind 'answer': what the spoken creation answer will be saved as once heard (`answerId` minted once). */
    answer?: {
        answerId: string;
        question: FisQuestionType;
        questionSource: 'sathi' | 'bank';
        promptVersion: string | null;
        promptHash: string | null;
    } | null;
    /** kind 'close': his spoken conclusion. Nothing is sent until HE has chosen the outcome. */
    close?: { closeId: string; kind: 'done' | 'stopped'; outcome: Exclude<OutcomeType, 'base'> | null; decidedAtUtc: string | null } | null;
    /** kind 'objective': his spoken new objective. Nothing is sent until HE has chosen where it goes. `versionId` minted once. */
    objective?: { versionId: string; placement: 'same' | 'new' | null; dayNumber: number } | null;
}

/** A creation deck in progress. `versionId` is minted once and reused by every confirm of this draft. */
export interface FisDraftRow {
    experimentId: string;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    ideaText: string;
    ideaMode: 'voice' | 'typed';
    startKind: 'now' | 'started';
    /** D-209a: the farmer's answer to "this is your running experiment" - null until asked. */
    matchDecision: { experimentId: string; accepted: boolean } | null;
    questions: FisQuestionType[];
    questionSource: 'sathi' | 'bank' | null;
    answers: FisAnswerType[];
    draft: FisDraftType | null;
    draftStamp: { promptVersion: string | null; promptHash: string | null; model: string | null } | null;
    /** The type Sathi named with the questions (`FisExperimentType`), sent back with the draft request. */
    experimentType: string | null;
    versionId: string;
    /** Set when confirm was queued; the row is kept so a second confirm reuses the same versionId. */
    confirmedAtUtc: string | null;
    updatedAt: string;
    /** His idea was kept as voice because it could not be heard then: the list shows it until it is an experiment. Not indexed. */
    keptIdea?: boolean;
    /** Question keys he answered by voice that is not written down yet (the clip waits on a `fisPendingAi` row, kind 'answer'). Not indexed. */
    keptVoice?: string[];
}

// ---- reading one pull entry ---------------------------------------------------------------------------------------------------------------------

export interface ExperimentRowSet {
    experiment: ExperimentRow;
    versions: ExperimentVersionRow[];
    answers: ExperimentAnswerRow[];
    observations: ExperimentObservationRow[];
    readings: ExperimentReadingRow[];
    reviews: ExperimentReviewRow[];
    logLinks: ExperimentLogLinkRow[];
    /** Child rows that could not be read (skipped, never stored half). */
    skipped: number;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isGuid = (v: unknown): v is string => typeof v === 'string' && GUID.test(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const guidOrNull = (v: unknown): string | null => (isGuid(v) ? v : null);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const asRecord = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** The server may send an enum as `Running` / `WorkLog` / `running` / `work_log`: one spelling here. */
const word = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\s_-]/g, '').toLowerCase() : '');

const STATUS: Record<string, ExperimentStatus> = { idea: 'idea', running: 'running', done: 'done', stopped: 'stopped' };
const OUTCOMES: Record<string, OutcomeType> = { base: 'base', up: 'up', same: 'same', down: 'down', odd: 'odd', maybe: 'maybe' };
const outcomeOf = (v: unknown): OutcomeType | null => OUTCOMES[word(v)] ?? null;
const SAID_MODES: Record<string, ExperimentObservationRow['saidMode']> = { voice: 'voice', typed: 'typed', photoonly: 'photoOnly' };
const DECISIONS: Record<string, ReviewDecision> = { keep: 'keep', notthis: 'notThis' };

/** One `experiments[]` entry of the pull as the seven stores' rows, or null when the experiment itself cannot be read. */
export function experimentRowsFromDto(input: unknown): ExperimentRowSet | null {
    const dto = asRecord(input);
    if (!dto || !isGuid(dto.id) || !isGuid(dto.farmId) || !isGuid(dto.plotId) || !isText(dto.ideaText) || !isText(dto.createdAtUtc)) return null;
    const status = STATUS[word(dto.status)];
    if (!status) return null;
    const experimentId = dto.id;
    let skipped = 0;

    const closeDto = asRecord(dto.close);
    const closeKind = word(closeDto?.kind);
    const closeOutcome = outcomeOf(closeDto?.outcome);
    const close: ExperimentCloseRow | null = closeDto && (closeKind === 'done' || closeKind === 'stopped') && isText(closeDto.atUtc)
        ? {
            kind: closeKind,
            outcome: closeOutcome === 'base' ? null : closeOutcome,
            byUserId: guidOrNull(closeDto.byUserId),
            atUtc: closeDto.atUtc,
            conclusion: textOrNull(closeDto.conclusion),
        }
        : null;

    const experiment: ExperimentRow = {
        id: experimentId,
        farmId: dto.farmId,
        plotId: dto.plotId,
        cropCycleId: guidOrNull(dto.cropCycleId),
        status,
        ideaText: dto.ideaText,
        ideaMode: word(dto.ideaMode) === 'voice' ? 'voice' : 'typed',
        startKind: word(dto.startKind) === 'started' ? 'started' : 'now',
        startDate: typeof dto.startDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dto.startDate) ? dto.startDate.slice(0, 10) : null,
        remindersOn: dto.remindersOn === true,
        createdByUserId: guidOrNull(dto.createdByUserId),
        createdAtUtc: dto.createdAtUtc,
        close,
        answersReadable: Array.isArray(dto.answers),
    };

    const versions: ExperimentVersionRow[] = [];
    for (const raw of list(dto.versions)) {
        const v = asRecord(raw);
        const protocol = FisDraft.safeParse(v?.protocol);
        if (!v || !isGuid(v.id) || typeof v.versionNo !== 'number' || !Number.isInteger(v.versionNo) || v.versionNo < 1 || !isText(v.atUtc) || !protocol.success) {
            skipped += 1;
            continue;
        }
        versions.push({
            id: v.id, experimentId, versionNo: v.versionNo, protocol: protocol.data, changeNote: textOrNull(v.changeNote), byUserId: guidOrNull(v.byUserId),
            atUtc: v.atUtc, promptVersion: textOrNull(v.promptVersion), promptHash: textOrNull(v.promptHash), model: textOrNull(v.model),
        });
    }

    const answers: ExperimentAnswerRow[] = [];
    for (const raw of list(dto.answers)) {
        const a = asRecord(raw);
        const answer = FisAnswer.safeParse(a?.answer);
        if (!a || !isGuid(a.id) || !isText(a.answeredAtUtc) || !answer.success) { skipped += 1; continue; }
        const question = FisQuestion.safeParse(a.question);
        const source = word(a.questionSource);
        answers.push({
            id: a.id, experimentId, question: question.success ? question.data : null, answer: answer.data,
            questionSource: source === 'sathi' || source === 'bank' ? source : null, byUserId: guidOrNull(a.byUserId), answeredAtUtc: a.answeredAtUtc,
        });
    }

    const observations: ExperimentObservationRow[] = [];
    const readings: ExperimentReadingRow[] = [];
    const reviews: ExperimentReviewRow[] = [];
    for (const raw of list(dto.observations)) {
        const o = asRecord(raw);
        const source = word(o?.source);
        const saidMode = SAID_MODES[word(o?.saidMode)];
        if (!o || !isGuid(o.id) || !isText(o.recordedAtUtc) || !(source === 'farmer' || source === 'worklog') || !saidMode
            || typeof o.dayNumber !== 'number' || !Number.isInteger(o.dayNumber) || o.dayNumber < 0) {
            skipped += 1;
            continue;
        }
        const isWorkLog = source === 'worklog';
        observations.push({
            id: o.id, experimentId, source: isWorkLog ? 'work_log' : 'farmer', dailyLogId: guidOrNull(o.dailyLogId), planItemId: textOrNull(o.planItemId),
            dayNumber: o.dayNumber, byUserId: guidOrNull(o.byUserId), recordedAtUtc: o.recordedAtUtc, said: isText(o.said) ? o.said : '', saidMode,
            outcome: outcomeOf(o.outcome),
            // A work-log observation is never reviewed at record (D-209b), whatever a row says.
            reviewedAtRecord: !isWorkLog && o.reviewedAtRecord === true,
        });
        if (o.reading !== null && o.reading !== undefined) {
            const reading = FisReading.safeParse(o.reading);
            if (reading.success) readings.push({ observationId: o.id, experimentId, reading: reading.data });
            else skipped += 1;
        }
        const r = asRecord(o.latestReview);
        if (r) {
            const decision = DECISIONS[word(r.decision)];
            if (decision && isText(r.atUtc)) {
                reviews.push({ id: `${o.id}|${r.atUtc}`, observationId: o.id, experimentId, decision, outcome: outcomeOf(r.outcome), byUserId: guidOrNull(r.byUserId), atUtc: r.atUtc });
            } else {
                skipped += 1;
            }
        }
    }

    const logLinks: ExperimentLogLinkRow[] = [];
    for (const raw of list(dto.logLinks)) {
        const l = asRecord(raw);
        if (!l || !isGuid(l.id) || !isGuid(l.dailyLogId)) { skipped += 1; continue; }
        logLinks.push({ id: l.id, experimentId, dailyLogId: l.dailyLogId, observationId: guidOrNull(l.observationId) });
    }

    return { experiment, versions, answers, observations, readings, reviews, logLinks, skipped };
}
