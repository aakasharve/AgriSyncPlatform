// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0b: the FIS API shapes, used by A3, P2, P6 and P7)
//
// The three Sathi calls of शेतीतील प्रयोग (questions with the match check, draft, observation), as REST shapes, not sync mutations. The shared shapes
// (FisQuestion, FisAnswer, FisPlanItem, FisDraft, FisReading, ...) live once in payloads/_fis.zod.ts and are re-exported here.
//
//   - /fis/questions: the server reads the plot's RUNNING experiments that the caller may read (title, change, expectation); the phone never sends
//     them. `match` is one of those experiments or null; the server's normaliser nulls any id not in that list (D-209a). `matchChecked` is false when
//     no check ran (the fixed bank, Sathi off). At most 7 questions; `source: 'bank'` is the fixed bank (fis-question-bank.json).
//   - /fis/draft: `draft` is null with `source: 'pending'` when Sathi is not available; the phone retries after `retryAfterSeconds`.
//   - /fis/observation: `reading` is null with `source: 'pending'` when Sathi is not available; the observation is saved raw and structured later.
// An AI failure never blocks (Global Constraints). No response schema is sent to the model: these shapes are enforced by the server normaliser.
import { z } from 'zod';
import { ZGuid } from './payloads/_shared.zod';
import {
    FisAnswer,
    FisCriterion,
    FisDesignKind,
    FisDraft,
    FisExperimentType,
    FisIdeaMode,
    FisLanguage,
    FisPlanItem,
    FisQuestion,
    FisReading,
    FisStartKind,
    ZFisPromptHash,
    ZFisStampText,
} from './payloads/_fis.zod';

export {
    EvidenceKind,
    FIS_LITERATURE_LINE,
    FIS_PROTOCOL_SCHEMA,
    FisAnswer,
    FisCriterion,
    FisDraft,
    FisExperimentType,
    FisMeasurement,
    FisObjective,
    FisPlanItem,
    FisQuestion,
    FisReading,
    Outcome,
} from './payloads/_fis.zod';

export const FIS_CONTRACT_VERSION = 1;

const stamp = {
    promptVersion: ZFisStampText.nullable(),
    promptHash: ZFisPromptHash.nullable(),
    model: ZFisStampText.nullable(),
};

/** The idea is one of the plot's running experiments (D-209a): which one, and Sathi's neutral reason. */
export const FisMatch = z
    .object({
        experimentId: ZGuid,
        reason: z.string().max(160),
    })
    .strict();

export const FisQuestionsRequest = z
    .object({
        farmId: ZGuid,
        plotId: ZGuid,
        cropCycleId: ZGuid.nullable(),
        ideaText: z.string().min(1).max(2000),
        ideaMode: FisIdeaMode,
        varietyHint: z.string().max(80).nullable(),
        language: FisLanguage,
    })
    .strict();

export const FisQuestionsResponse = z
    .object({
        experimentType: FisExperimentType,
        typeLabel: z.string().min(1).max(80),
        typeEn: z.string().min(1).max(120),
        understood: z
            .object({
                change: z.string().max(200),
                expectation: z.string().max(200),
            })
            .strict(),
        known: z.array(z.string().min(1).max(120)).max(6),
        match: FisMatch.nullable(),
        matchChecked: z.boolean(),
        questions: z.array(FisQuestion).min(1).max(7),
        source: z.enum(['sathi', 'bank']),
        ...stamp,
    })
    .strict();

export const FisDraftRequest = z
    .object({
        farmId: ZGuid,
        plotId: ZGuid,
        cropCycleId: ZGuid.nullable(),
        experimentId: ZGuid,
        ideaText: z.string().min(1).max(2000),
        startKind: FisStartKind,
        experimentType: FisExperimentType,
        questions: z.array(FisQuestion).max(7),
        answers: z.array(FisAnswer).max(7),
        language: FisLanguage,
    })
    .strict();

export const FisDraftResponse = z
    .object({
        draft: FisDraft.nullable(),
        source: z.enum(['sathi', 'pending']),
        retryAfterSeconds: z.number().int().min(0).nullable(),
        ...stamp,
    })
    .strict();

export const FisObservationRequest = z
    .object({
        farmId: ZGuid,
        experimentId: ZGuid,
        observationId: ZGuid,
        said: z.string().max(2000),
        saidMode: z.enum(['voice', 'typed', 'photoOnly']),
        dueItem: FisPlanItem.nullable(),
        criteria: z.array(FisCriterion).max(12),
        designKind: FisDesignKind,
        followUpAnswer: z
            .object({
                question: z.string().min(1).max(120),
                text: z.string().max(600),
                mode: z.enum(['voice', 'typed', 'chip', 'unknown', 'skip']),
            })
            .strict()
            .nullable(),
        language: FisLanguage,
    })
    .strict();

export const FisObservationResponse = z
    .object({
        reading: FisReading.nullable(),
        source: z.enum(['sathi', 'pending']),
        ...stamp,
    })
    .strict();

export type FisMatchType = z.infer<typeof FisMatch>;
export type FisQuestionsRequestType = z.infer<typeof FisQuestionsRequest>;
export type FisQuestionsResponseType = z.infer<typeof FisQuestionsResponse>;
export type FisDraftRequestType = z.infer<typeof FisDraftRequest>;
export type FisDraftResponseType = z.infer<typeof FisDraftResponse>;
export type FisObservationRequestType = z.infer<typeof FisObservationRequest>;
export type FisObservationResponseType = z.infer<typeof FisObservationResponse>;
