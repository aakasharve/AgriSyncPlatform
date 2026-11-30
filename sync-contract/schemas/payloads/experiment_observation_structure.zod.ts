// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.observation.structure - Sathi's reading of an observation that was saved raw (offline, or Sathi was not available). A NEW name. The
// reading is UNREVIEWED (P1): he did not see it on a review card, so it is shown on the experiment page for review and counts only after review.
//
//   - `readingId`: a FRESH id, kept on the phone's pending row so a restart reuses it, and this mutation's clientRequestId. One reading per observation.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';
import { FisReading, ZFisPromptHash, ZFisStampText } from './_fis.zod';

export const ExperimentObservationStructurePayload = z
    .object({
        readingId: ZGuid,
        observationId: ZGuid,
        experimentId: ZGuid,
        reading: FisReading,
        promptVersion: ZFisStampText,
        promptHash: ZFisPromptHash,
        model: ZFisStampText,
    })
    .strict();

export type ExperimentObservationStructurePayloadType = z.infer<typeof ExperimentObservationStructurePayload>;
