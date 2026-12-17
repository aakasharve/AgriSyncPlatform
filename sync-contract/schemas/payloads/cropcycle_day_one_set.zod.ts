// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, land preparation; founder picture r16-prep)
//
// cropcycle.day_one.set - "लागवड झाली? दिवस १ निवडा": the crop's day 1 on a season that began with land preparation. Once: the
// same day again is a success that writes nothing; another day after one is recorded is refused. The season's start (the
// preparation day) never moves. Who may: whoever may add the season. A NEW name.
//
// The server also refuses a day before the preparation day, a day after the farm's today (India) and a season with no
// preparation day.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';

const ZLogDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

export const CropcycleDayOneSetPayload = z
    .object({
        cropCycleId: ZGuid,
        farmId: ZGuid,
        plotId: ZGuid,
        dayOneOn: ZLogDate,
    })
    .strict();

export type CropcycleDayOneSetPayloadType = z.infer<typeof CropcycleDayOneSetPayload>;
