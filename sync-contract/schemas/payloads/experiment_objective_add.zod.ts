// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.objective.add - one more question for a running experiment ("मण्यांचा गोडवा पण वाढतो का?"): a NEW dated version. A NEW name.
//
//   - `versionId`: a FRESH id, and this mutation's clientRequestId.
//   - `placement`: `same` = the same method with one more measurement (`criterion`); `new` = वेगळा प्रयोग, kept as a note (CTO call 10).
//   - `saidText`: his own words for the new question.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';
import { FisCriterion, FisObjective } from './_fis.zod';

export const ExperimentObjectiveAddPayload = z
    .object({
        versionId: ZGuid,
        experimentId: ZGuid,
        baseVersionNo: z.number().int().min(1),
        objective: FisObjective,
        criterion: FisCriterion.nullable(),
        placement: z.enum(['same', 'new']),
        saidText: z.string().max(600),
    })
    .strict();

export type ExperimentObjectiveAddPayloadType = z.infer<typeof ExperimentObjectiveAddPayload>;
