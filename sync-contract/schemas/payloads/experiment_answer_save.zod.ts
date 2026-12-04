// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a)
//
// experiment.answer.save - one answer to one question of the creation deck. A NEW name.
//
//   - `answerId`: a NEW id for every save, and this mutation's clientRequestId. An edit is a new answer; the latest by `answeredAtUtc` wins.
//   - `question`: the question as asked (Sathi's or the fixed bank's, `questionSource`), with its prompt version and 64-char hash when Sathi asked it.
//   - `answer`: his words (or माहीत नाही / सोडा / a chip / filled from an earlier answer).
import { z } from 'zod';
import { ZGuid, ZIsoDate } from './_shared.zod';
import { FisAnswer, FisQuestion, ZFisPromptHash } from './_fis.zod';

export const ExperimentAnswerSavePayload = z
    .object({
        answerId: ZGuid,
        experimentId: ZGuid,
        question: FisQuestion,
        answer: FisAnswer,
        questionSource: z.enum(['sathi', 'bank']),
        promptVersion: z.string().min(1).max(120).nullable(),
        promptHash: ZFisPromptHash.nullable(),
        answeredAtUtc: ZIsoDate,
    })
    .strict();

export type ExperimentAnswerSavePayloadType = z.infer<typeof ExperimentAnswerSavePayload>;
