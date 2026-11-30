// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.observation.add - one observation of a running experiment, by anyone allowed on the plot. A NEW name. Missed days are never filled in.
//
//   - `observationId`: a FRESH id, and this mutation's clientRequestId.
//   - `said`: his words, verbatim (empty only for a photo-only observation). `outcome`: the farmer's own choice, or null.
//   - `reading`: Sathi's reading when there was one, or null (structured later by experiment.observation.structure).
//   - `reviewed` (P1): true ONLY when he saw this reading on the review card; false when `reading` is null. The server refuses reviewed=true with no
//     reading. Readiness counts measurements of reviewed observations only.
//   - `readingPromptVersion` / `readingPromptHash` / `readingModel`: the stamp of the reading, all null when there is none.
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';
import { FisPlanItemId, FisReading, Outcome, ZFisPromptHash, ZFisStampText } from './_fis.zod';

export const ExperimentObservationAddPayload = z
    .object({
        observationId: ZGuid,
        experimentId: ZGuid,
        planItemId: FisPlanItemId.nullable(),
        dayNumber: z.number().int().min(0).max(400),
        recordedAtUtc: ZIsoDate,
        said: z.string().max(2000),
        saidMode: z.enum(['voice', 'typed', 'photoOnly']),
        outcome: Outcome.nullable(),
        followUp: z
            .object({
                question: z.string().min(1).max(120),
                answer: z.string().max(600),
                mode: z.enum(['voice', 'typed', 'chip', 'unknown', 'skip']),
            })
            .strict()
            .nullable(),
        reading: FisReading.nullable(),
        reviewed: z.boolean(),
        readingPromptVersion: ZFisStampText.nullable(),
        readingPromptHash: ZFisPromptHash.nullable(),
        readingModel: ZFisStampText.nullable(),
    })
    .strict();

export type ExperimentObservationAddPayloadType = z.infer<typeof ExperimentObservationAddPayload>;
