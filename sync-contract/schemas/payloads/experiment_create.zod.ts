// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.create - a farmer's experiment idea on one plot, in his own words (voice or keyboard). A NEW name. Queued only after the "is this one of
// the plot's running experiments?" decision (D-209a); until then the idea lives on the phone.
//
//   - `experimentId`: the experiment's own id, made on the phone, and this mutation's clientRequestId (FIS_REQUEST_ID_KEY). Only create uses it.
//   - `ideaText`: his words, kept verbatim, never Sathi text.
//   - `startKind`: आता करणार (now) or सुरू केलाय (started).
// The author is the caller (from the token), never a field of this payload. Who may start: D-208 (owner, co-owner, or a seat with प्रयोग switched on).
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';
import { FisIdeaMode, FisStartKind } from './_fis.zod';

export const ExperimentCreatePayload = z
    .object({
        experimentId: ZGuid,
        farmId: ZGuid,
        plotId: ZGuid,
        cropCycleId: ZGuid.nullable(),
        ideaText: z.string().min(1).max(2000),
        ideaMode: FisIdeaMode,
        startKind: FisStartKind,
        createdAtUtc: ZIsoDate,
    })
    .strict();

export type ExperimentCreatePayloadType = z.infer<typeof ExperimentCreatePayload>;
