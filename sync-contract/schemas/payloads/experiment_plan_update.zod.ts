// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.plan.update - a change to the observation plan after confirm: a NEW dated version, never an edit of version 1. A NEW name.
//
//   - `versionId`: a FRESH id per change, and this mutation's clientRequestId (a second change on the same experiment is applied, never a duplicate).
//   - `baseVersionNo`: the version he changed; a stale base is refused (no silent overwrite).
//   - `plan`: the whole new plan; `changeNote`: his words about why (may be empty).
import { z } from 'zod';
import { ZGuid } from './_shared.zod';
import { FisPlanItem } from './_fis.zod';

export const ExperimentPlanUpdatePayload = z
    .object({
        versionId: ZGuid,
        experimentId: ZGuid,
        baseVersionNo: z.number().int().min(1),
        plan: z.array(FisPlanItem).min(1).max(12),
        changeNote: z.string().max(200),
    })
    .strict();

export type ExperimentPlanUpdatePayloadType = z.infer<typeof ExperimentPlanUpdatePayload>;
