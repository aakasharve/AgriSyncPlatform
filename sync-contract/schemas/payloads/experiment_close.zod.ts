// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.close - the farmer finishes (done) or stops (stopped) an experiment, with his own closing words. A NEW name.
//
//   - `closeId`: minted ONCE when the finish deck opens and kept in its state, and this mutation's clientRequestId (never the experimentId). The
//     same closeId again is saved; another close of a closed experiment is refused.
//   - `outcome`: his own choice; never `base` at the end.
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';

export const ExperimentClosePayload = z
    .object({
        closeId: ZGuid,
        experimentId: ZGuid,
        kind: z.enum(['done', 'stopped']),
        conclusion: z.string().min(1).max(1000),
        conclusionMode: z.enum(['voice', 'typed']),
        outcome: z.enum(['up', 'same', 'down', 'odd', 'maybe']),
        closedAtUtc: ZIsoDate,
    })
    .strict();

export type ExperimentClosePayloadType = z.infer<typeof ExperimentClosePayload>;
