// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.confirm - the farmer corrected and confirmed the draft: version 1 is locked. A NEW name.
//
//   - `versionId`: minted ONCE per creation and kept on the phone (fisDrafts), and this mutation's clientRequestId. A replayed or double-tapped
//     confirm, or a restart while offline, sends the same versionId and makes one version 1 (the server answers the same id again as saved).
//   - `draft`: the protocol as he confirmed it (Sathi's text after his corrections); `promptVersion` / `promptHash` / `model` stamp the Sathi draft.
//   - `startDate`: day 0 of the plan; `remindersOn`: त्या दिवशी फोनवर आठवण (the phone asks Android in flow).
import { z } from 'zod';
import { ZGuid } from './_shared.zod';
import { FisDraft, ZFisDate, ZFisPromptHash, ZFisStampText } from './_fis.zod';

export const ExperimentConfirmPayload = z
    .object({
        versionId: ZGuid,
        experimentId: ZGuid,
        draft: FisDraft,
        startDate: ZFisDate,
        remindersOn: z.boolean(),
        promptVersion: ZFisStampText.nullable(),
        promptHash: ZFisPromptHash.nullable(),
        model: ZFisStampText.nullable(),
    })
    .strict();

export type ExperimentConfirmPayloadType = z.infer<typeof ExperimentConfirmPayload>;
