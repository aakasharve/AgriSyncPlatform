// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review (finding 11) - "the expense was not found" is final, EXCEPT
 * while that expense is still on its way from this phone: then the correction waits for it, uncharged.
 *
 * Real BackgroundSyncWorker + MutationQueue + Dexie (fake-indexeddb); only the network boundary is mocked.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { resetDatabase, getDatabase } from '../../storage/DexieDatabase';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({
    pushBatchMock: vi.fn(),
    pullChangesMock: vi.fn().mockResolvedValue({
        serverTimeUtc: '2026-12-05T12:00:00.000Z',
        nextCursorUtc: '2026-12-05T12:00:00.000Z',
        farms: [], plots: [], cropCycles: [], dailyLogs: [], attachments: [], costEntries: [],
        financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    }),
}));

vi.mock('../../api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../api/AgriSyncClient')>('../../api/AgriSyncClient');
    return { ...actual, agriSyncClient: { pushSyncBatch: pushBatchMock, pullSyncChanges: pullChangesMock } };
});
vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'test-user', accessToken: 'test', expiresAtUtc: '2099-01-01T00:00:00Z' }),
}));
vi.mock('../../../features/sync/pull/SyncPullReconciler', () => ({ reconcileSyncPull: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));

Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });

import { mutationQueue } from '../MutationQueue';
import { backgroundSyncWorker } from '../BackgroundSyncWorker';
import { AddCostEntryCommand } from '../../../application/usecases/sync/AddCostEntryCommand';
import { CorrectCostEntryCommand } from '../../../application/usecases/sync/CorrectCostEntryCommand';
import { SyncMutationName } from '../SyncMutationCatalog';

type Sent = { clientRequestId: string; mutationType: string; payload: unknown };
const FARM = '0f5e7000-0000-4000-8000-0000000000f2';
const SPENT = '0f5e7000-0000-4000-8000-0000000000a1';

const money = () => AddCostEntryCommand.enqueue({
    costEntryId: SPENT, farmId: FARM, categoryId: 'fertilizer', description: 'युरिया', amount: 900, currencyCode: 'INR',
    entryDate: '2026-12-05', direction: 'Expense', attachments: [],
});
const correction = () => CorrectCostEntryCommand.enqueue({
    costEntryId: SPENT, financeCorrectionId: '0f5e7000-0000-4000-8000-0000000000c1', correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction',
});
const row = async (mutationType: string) => (await getDatabase().mutationQueue.where('mutationType').equals(mutationType).toArray())[0];
const sentTypes = () => pushBatchMock.mock.calls.flatMap(call => (call[0] as { mutations: Sent[] }).mutations.map(m => m.mutationType));
const answer = (verdicts: Record<string, string | undefined>) => pushBatchMock.mockImplementation(async (request: { mutations: Sent[] }) => ({
    serverTimeUtc: '2026-12-05T12:00:00.000Z',
    results: request.mutations.map(m => {
        const errorCode = verdicts[m.mutationType];
        return errorCode
            ? { clientRequestId: m.clientRequestId, mutationType: m.mutationType, status: 'failed' as const, errorCode, errorMessage: 'refused' }
            : { clientRequestId: m.clientRequestId, mutationType: m.mutationType, status: 'applied' as const, data: {} };
    }),
}));

describe('lane G-MONEY finding 11 - an expense the server does not find', () => {
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        pushBatchMock.mockReset();
        await mutationQueue.setCursor('2026-12-01T00:00:00.000Z');
    });

    it('with nothing of it waiting on this phone, the correction is parked at once', async () => {
        await correction();
        answer({ [SyncMutationName.CorrectCostEntry]: 'ShramSafal.CostEntryNotFound' });
        await backgroundSyncWorker.triggerNow();
        expect(await row(SyncMutationName.CorrectCostEntry)).toMatchObject({ status: 'REJECTED_USER_REVIEW' });
    });

    it('while the expense went in the same batch and did not land yet, the correction waits, uncharged', async () => {
        await money();
        await correction();
        answer({ [SyncMutationName.AddCostEntry]: 'ShramSafal.SomethingPassing', [SyncMutationName.CorrectCostEntry]: 'ShramSafal.CostEntryNotFound' });
        await backgroundSyncWorker.triggerNow();
        expect(await row(SyncMutationName.CorrectCostEntry)).toMatchObject({ status: 'FAILED', retryCount: 0 });
    });

    it('while the expense is held on this phone, the correction is not sent at all', async () => {
        await money();
        await correction();
        const add = await row(SyncMutationName.AddCostEntry);
        await mutationQueue.markFailed(add.id as number, 'held', 'HELD', 'ShramSafal.EntitlementRequired');
        answer({});
        await backgroundSyncWorker.triggerNow();
        expect(sentTypes()).toEqual([]);
        expect(await row(SyncMutationName.CorrectCostEntry)).toMatchObject({ status: 'FAILED', retryCount: 0 });
    });
});
