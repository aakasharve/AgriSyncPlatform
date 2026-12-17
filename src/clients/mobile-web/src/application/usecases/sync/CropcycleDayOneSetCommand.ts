import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder picture r16-prep) - `cropcycle.day_one.set`, the wire twin of
 * sync-contract/schemas/payloads/cropcycle_day_one_set.zod.ts: "लागवड झाली? दिवस १ निवडा" on a plot added during land preparation.
 * The server keeps day 1 once (the same day again writes nothing; another day is refused), so the request id is the season's own:
 * asking twice from this phone collapses into one queue row.
 */
export interface CropcycleDayOneSetPayload {
    cropCycleId: string;
    farmId: string;
    plotId: string;
    /** YYYY-MM-DD */
    dayOneOn: string;
}

export class CropcycleDayOneSetCommand {
    static requestIdFor(cropCycleId: string): string {
        return `${SyncMutationName.CropcycleDayOneSet}:${cropCycleId}`;
    }

    static async enqueue(payload: CropcycleDayOneSetPayload): Promise<string> {
        const clientRequestId = CropcycleDayOneSetCommand.requestIdFor(payload.cropCycleId);
        const wire: CropcycleDayOneSetPayload = {
            cropCycleId: payload.cropCycleId, farmId: payload.farmId, plotId: payload.plotId, dayOneOn: payload.dayOneOn,
        };
        return mutationQueue.enqueue(SyncMutationName.CropcycleDayOneSet, wire, { clientRequestId, clientCommandId: clientRequestId });
    }
}
