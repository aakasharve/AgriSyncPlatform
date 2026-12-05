// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY review fix B006 - a split or a "same purchase" answer the server refused, or whose expense
 * never reached it, says so on the "not sent" page in words about the money (PROPOSED), read from the server's CODE.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { ConflictResolutionService } from '../ConflictResolutionService';

const NOW = '2026-12-04T00:00:00.000Z';

async function refused(mutationType: string, lastError: string, errorCode?: string) {
    await getDatabase().mutationQueue.add({
        deviceId: 'd', clientRequestId: `${mutationType}:x`, clientCommandId: `${mutationType}:x`, mutationType,
        payload: { costEntryId: 'x' }, status: 'REJECTED_USER_REVIEW', createdAt: NOW, updatedAt: NOW, retryCount: 1,
        lastError, ...(errorCode ? { errorCode } : {}),
    });
}

const hint = async (language: string) => (await ConflictResolutionService.list(language))[0].hint;

beforeEach(async () => { await getDatabase().mutationQueue.clear(); });

describe('the money refusals on the "not sent" page', () => {
    it.each([
        ['ShramSafal.SplitAlreadyStands', 'या खर्चाची वाटणी आधीच झाली आहे', 'already split'],
        ['ShramSafal.SplitPlotNotInRecord', 'या नोंदीत नसलेला प्लॉट होता', 'not in this record'],
    ])('%s is said in his language', async (code, marathi, english) => {
        await refused(SyncMutationName.AllocateGlobalExpense, 'The server refused this split.', code);
        expect(await hint('mr')).toContain(marathi);
        expect(await hint('en')).toContain(english);
    });

    it.each([SyncMutationName.AllocateGlobalExpense, SyncMutationName.CorrectCostEntry])('%s whose expense never arrived names the expense, not a daily record', async mutationType => {
        await refused(mutationType, 'DEPENDENCY_PARENT_UNRESOLVED: the server has no money entry x.');
        expect(await hint('mr')).toContain('तो खर्च सर्व्हरवर पोहोचला नाही');
        expect(await hint('mr')).not.toContain('दैनंदिन नोंद');
    });
});
