// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.observation.review - the farmer's review of an unreviewed observation (a later Sathi reading, or one fed from a work log, D-209b). A NEW
// name. Append-only: every review is its own row; the observation's words are never changed.
//
//   - `reviewId`: a FRESH id per review, and this mutation's clientRequestId.
//   - `decision`: keep (हो, हे बरोबर) or notThis (हे या प्रयोगाचं नाही); `outcome`: his own choice, or null.
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';
import { Outcome } from './_fis.zod';

export const ExperimentObservationReviewPayload = z
    .object({
        reviewId: ZGuid,
        experimentId: ZGuid,
        observationId: ZGuid,
        decision: z.enum(['keep', 'notThis']),
        outcome: Outcome.nullable(),
        reviewedAtUtc: ZIsoDate,
    })
    .strict();

export type ExperimentObservationReviewPayloadType = z.infer<typeof ExperimentObservationReviewPayload>;
