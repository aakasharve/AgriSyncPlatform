// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY review fix B006 - a split, or a "same purchase" answer, of an expense the server does not
 * hold yet is not sent and not charged: it waits for the expense. If the expense can never arrive, it is parked naming it.
 *
 * Real BackgroundSyncWorker + MutationQueue + Dexie (fake-indexeddb); only the network boundary is mocked.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { resetDatabase, getDatabase } from '../../storage/DexieDatabase';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({
    pushBatchMock: vi.fn(),
    pullChangesMock: vi.fn().mockResolvedValue({
        serverTimeUtc: '2026-12-04T12:00:00.000Z',
        nextCursorUtc: '2026-12-04T12:00:00.000Z',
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
import { AllocateGlobalExpenseCommand } from '../../../application/usecases/sync/AllocateGlobalExpenseCommand';
import { SyncMutationName } from '../SyncMutationCatalog';

type Sent = { clientRequestId: string; mutationType: string; payload: unknown };
const FARM = '0f5e7000-0000-4000-8000-0000000000f2';
const SPENT = '0f5e7000-0000-4000-8000-0000000000a1';
const A = '0f5e7000-0000-4000-8000-00000000000a';
const B = '0f5e7000-0000-4000-8000-00000000000b';

const money = () => AddCostEntryCommand.enqueue({
    costEntryId: SPENT, farmId: FARM, categoryId: 'fertilizer', description: 'युरिया', amount: 900, currencyCode: 'INR',
    entryDate: '2026-12-04', direction: 'Expense', attachments: [],
});
const split = () => AllocateGlobalExpenseCommand.enqueue({
    costEntryId: SPENT, allocationBasis: 'custom', allocations: [{ plotId: A, amount: 450 }, { plotId: B, amount: 450 }],
});
const row = async (mutationType: string) => (await getDatabase().mutationQueue.where('mutationType').equals(mutationType).toArray())[0];
const sentTypes = () => pushBatchMock.mock.calls.flatMap(call => (call[0] as { mutations: Sent[] }).mutations.map(m => m.mutationType));

describe('lane G-MONEY B006 - a split waits for its expense', () => {
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        pushBatchMock.mockReset();
        await mutationQueue.setCursor('2026-12-01T00:00:00.000Z');
        pushBatchMock.mockImplementation(async (request: { mutations: Sent[] }) => ({
            serverTimeUtc: '2026-12-04T12:00:00.000Z',
            results: request.mutations.map(m => ({ clientRequestId: m.clientRequestId, mutationType: m.mutationType, status: 'applied' as const, data: {} })),
        }));
    });

    it('while the expense is held on the phone, the split is not sent and not charged', async () => {
        await money();
        await split();
        const add = await row(SyncMutationName.AddCostEntry);
        await mutationQueue.markFailed(add.id as number, 'held', 'HELD', 'ShramSafal.EntitlementRequired');

        await backgroundSyncWorker.triggerNow();

        expect(sentTypes()).toEqual([]);
        expect(await row(SyncMutationName.AllocateGlobalExpense)).toMatchObject({ status: 'FAILED', retryCount: 0 });
    });

    it('goes in the same batch, after its expense, when both are ready', async () => {
        await money();
        await split();
        await backgroundSyncWorker.triggerNow();
        expect(sentTypes()).toEqual([SyncMutationName.AddCostEntry, SyncMutationName.AllocateGlobalExpense]);
    });

    it('when the expense was refused for good, the split is parked naming it and never sent', async () => {
        await money();
        await split();
        const add = await row(SyncMutationName.AddCostEntry);
        await mutationQueue.markRejectedUserReview(add.id as number, 'refused', 'ShramSafal.CostEntryRefused');

        await backgroundSyncWorker.triggerNow();

        expect(sentTypes()).toEqual([]);
        const parked = await row(SyncMutationName.AllocateGlobalExpense);
        expect(parked.status).toBe('REJECTED_USER_REVIEW');
        expect(parked.lastError).toContain('DEPENDENCY_PARENT_UNRESOLVED');
        expect(parked.lastError).toContain(SPENT);
    });
});
