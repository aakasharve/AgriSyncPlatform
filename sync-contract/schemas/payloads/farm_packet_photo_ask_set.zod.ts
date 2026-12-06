// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G15; founder 19 Nov: the product packet photo is not compulsory, and the OWNER
// chooses whether it is asked for every time)
//
// farm.packet_photo_ask.set - the farm's switch: while it is ON, the phone asks for the product packet photo every time. It is only an ask: no record
// is refused, held or changed for want of a photo. Only the farm's primary account holder may set it; anyone else is refused. The same value again =
// saved, nothing written. A NEW name.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';

export const FarmPacketPhotoAskSetPayload = z
    .object({
        farmId: ZGuid,
        ask: z.boolean(),
    })
    .strict();

export type FarmPacketPhotoAskSetPayloadType = z.infer<typeof FarmPacketPhotoAskSetPayload>;
