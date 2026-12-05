// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY (founder D-18; audit B10) - the server says "this may be a repeat" only in its answer to
 * the push (`isPotentialDuplicate`). The phone keeps it, so he can be shown both entries and asked. It changes no money.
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
import { SyncMutationName } from '../SyncMutationCatalog';
import { readQuestionMarks } from '../../../features/finance/questions/questionMarks';

type Sent = { clientRequestId: string; mutationType: string; payload: unknown };
const FARM = '0f5e7000-0000-4000-8000-0000000000f2';
const FIRST = '0f5e7000-0000-4000-8000-0000000000a1';
const SECOND = '0f5e7000-0000-4000-8000-0000000000a2';

const money = (costEntryId: string) => AddCostEntryCommand.enqueue({
    costEntryId, farmId: FARM, categoryId: 'fertilizer', description: 'युरिया', amount: 900, currencyCode: 'INR',
    entryDate: '2026-12-04', direction: 'Expense', attachments: [],
});

describe('lane G-MONEY - the server\'s possible-repeat answer is kept', () => {
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        pushBatchMock.mockReset();
        await mutationQueue.setCursor('2026-12-01T00:00:00.000Z');
        pushBatchMock.mockImplementation(async (request: { mutations: Sent[] }) => ({
            serverTimeUtc: '2026-12-04T12:00:00.000Z',
            results: request.mutations.map(m => {
                const id = (m.payload as { costEntryId?: string }).costEntryId;
                return {
                    clientRequestId: m.clientRequestId, mutationType: m.mutationType, status: 'applied' as const,
                    data: { costEntryId: id, isPotentialDuplicate: id === SECOND },
                };
            }),
        }));
    });

    it('keeps the flag for the flagged entry only, and sends no correction', async () => {
        await money(FIRST);
        await money(SECOND);

        await backgroundSyncWorker.triggerNow();

        const marks = await readQuestionMarks();
        expect(Object.keys(marks.serverRepeat)).toEqual([SECOND]);
        expect(await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CorrectCostEntry).count()).toBe(0);
    });
});
