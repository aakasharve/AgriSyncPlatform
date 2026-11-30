// @vitest-environment jsdom
/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - an observation photo (`create_attachment` linked to `ExperimentObservation`) waits for its
 * observation's `experiment.observation.add`, found by the observation's own id (its clientRequestId, FIS_REQUEST_ID_KEY). A photo of a daily log
 * keeps its old rule; a photo of any other kind is no dependency.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, resetDatabase, type MutationQueueStatus } from '../../storage/DexieDatabase';
import { SyncMutationName } from '../SyncMutationCatalog';
import { describeDependencyRejection, parentClientRequestIdForDailyLog, resolveDailyLogDependency } from '../MutationDependency';

const DEVICE = 'device-under-test';
const OBS = '44444444-4444-4444-8444-444444444444';
const AT = '2026-11-30T06:00:00.000Z';

const photo = (linkedEntityType: string) => ({ linkedEntityType, linkedEntityId: OBS });

async function seedObservation(status: MutationQueueStatus): Promise<void> {
    await getDatabase().mutationQueue.add({
        deviceId: DEVICE, clientRequestId: OBS, clientCommandId: OBS, mutationType: SyncMutationName.ExperimentObservationAdd, payload: { observationId: OBS },
        status, createdAt: AT, updatedAt: AT, retryCount: 0,
    });
}

beforeEach(async () => {
    await resetDatabase();
    await getDatabase().mutationQueue.clear();
});

describe('an observation photo waits for its observation', () => {
    it('waits while the observation is on its way', async () => {
        await seedObservation('PENDING');
        const verdict = await resolveDailyLogDependency(DEVICE, SyncMutationName.CreateAttachment, photo('ExperimentObservation'));
        expect(verdict).toMatchObject({ disposition: 'PARENT_IN_PROGRESS', parentKind: 'experiment observation', parentId: OBS, parentClientRequestId: OBS });
    });

    it('is parked, naming the observation, when it was refused', async () => {
        await seedObservation('REJECTED_USER_REVIEW');
        const verdict = await resolveDailyLogDependency(DEVICE, SyncMutationName.CreateAttachment, photo('experimentobservation'));
        expect(verdict.disposition).toBe('PARENT_UNRECOVERABLE');
        expect(describeDependencyRejection(verdict)).toContain(`experiment observation ${OBS}`);
    });

    it('is satisfied once the observation was applied', async () => {
        await seedObservation('APPLIED');
        expect((await resolveDailyLogDependency(DEVICE, SyncMutationName.CreateAttachment, photo('ExperimentObservation'))).disposition).toBe('NOT_A_DEPENDENCY');
    });

    it('a daily-log photo keeps its old key, and a farm photo is no dependency', async () => {
        const daily = await resolveDailyLogDependency(DEVICE, SyncMutationName.CreateAttachment, { linkedEntityType: 'dailylog', linkedEntityId: OBS });
        expect(daily.parentClientRequestId).toBe(parentClientRequestIdForDailyLog(OBS));
        expect((await resolveDailyLogDependency(DEVICE, SyncMutationName.CreateAttachment, photo('Farm'))).disposition).toBe('NOT_A_DEPENDENCY');
    });
});
