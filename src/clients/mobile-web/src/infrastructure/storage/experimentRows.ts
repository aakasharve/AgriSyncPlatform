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
import type {
    FisAnswerType, FisDraftType, FisQuestionType, FisReadingType, OutcomeType,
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

export type FisPendingKind = 'idea' | 'draft' | 'observation';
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
    readingId: string | null;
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
    versionId: string;
    updatedAt: string;
}
