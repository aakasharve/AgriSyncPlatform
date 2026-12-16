import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

// spec: plr-d10-redesign-real-integration-2026-10-25 (I9 — X3). The wire twin of
// sync-contract/schemas/payloads/create_crop_cycle.zod.ts, with `cropCycleId` required here
// for the same reason as `CreatePlotCommand.plotId`: a log on this plot is attributed to
// this cycle by id before the server has ever seen it.
export interface CreateCropCyclePayload {
    cropCycleId: string;
    farmId: string;
    plotId: string;
    cropName: string;
    stage: string;
    /** YYYY-MM-DD */
    startDate: string;
    endDate?: string;
    /**
     * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - YYYY-MM-DD, the day land preparation started; when sent it equals
     * `startDate`. `dayOneOn`, when known, is the crop's day 1. Both absent for an ordinary season (as every older phone sends).
     */
    preparationStartedOn?: string;
    dayOneOn?: string;
}

export class CreateCropCycleCommand {
    static async enqueue(payload: CreateCropCyclePayload): Promise<string> {
        const clientRequestId = `${SyncMutationName.CreateCropCycle}:${payload.cropCycleId}`;
        return mutationQueue.enqueue(SyncMutationName.CreateCropCycle, payload, {
            clientRequestId,
            clientCommandId: clientRequestId,
        });
    }
}
