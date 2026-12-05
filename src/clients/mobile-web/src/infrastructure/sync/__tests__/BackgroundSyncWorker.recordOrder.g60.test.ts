// @vitest-environment jsdom
/**
 * register G57 / G60, review fix round 1 (B001-B003) - the server never receives an action on a record (a move, a split)
 * ahead of an unsent change of that record which the action depends on, a queue row sent again included; and nothing is
 * held for ever.
 *
 * Real edit path, move, split, outbox and BackgroundSyncWorker over fake-indexeddb; only the network boundary is mocked.
 * The mocked server judges each mutation in the order it receives it, as `MoveDailyLogHandler` and
 * `AllocateGlobalExpenseHandler` do (a row's refusal does not stop the rows after it).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({
    pushBatchMock: vi.fn(),
    pullChangesMock: vi.fn().mockResolvedValue({
        serverTimeUtc: '2026-11-01T12:00:00.000Z',
        nextCursorUtc: '2026-11-01T12:00:00.000Z',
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
vi.mock('../../storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { AddCostEntryCommand } from '../../../application/usecases/sync/AddCostEntryCommand';
import { AllocateGlobalExpenseCommand } from '../../../application/usecases/sync/AllocateGlobalExpenseCommand';
import { CorrectLabourAssignmentCommand } from '../../../application/usecases/sync/CorrectLabourAssignmentCommand';
import { MoveDailyLogCommand } from '../../../application/usecases/sync/MoveDailyLogCommand';
import { ReviseLogContentCommand } from '../../../application/usecases/sync/ReviseLogContentCommand';
import { CANE, G1, G2, ON_CANE, ON_G1 } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { splitEqually } from '../../../features/finance/questions/sharedExpense';
import type { Share } from '../../../features/finance/confirmedSplits';
import { queueSavedEntryMove } from '../../../features/logs/components/correction/correctionCapabilities';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import { getDatabase } from '../../storage/DexieDatabase';
import { backgroundSyncWorker } from '../BackgroundSyncWorker';
import { mutationQueue } from '../MutationQueue';
import { MAX_AUTO_RETRY_COUNT } from '../retryCap';
import { SyncMutationName } from '../SyncMutationCatalog';
import {
    FARM, NOT_DECIDED, ON_TWO, TWO_PLOTS, awayAndBack, backOff, cycle, cycles, deps, keep, network, rows, server,
    splitNow, startAfresh, unfinished, type Kept,
} from './recordOrderHarness';

beforeEach(async () => { await startAfresh(pushBatchMock); });

// ---- the findings ----------------------------------------------------------------------------------------------------

describe('B001 - an undecided entry moved away and back with no network', () => {
    it('the move back reaches the server only after his answer did, and the money is on the plot he moved it back to', async () => {
        const { log, money } = await keep(ON_G1, 800);
        await awayAndBack(log);

        await cycles(5);

        expect(server.batches).toEqual([['money', 'move>CANE'], ['edit'], ['move>G1']]);
        expect(server.money.get(money)).toBe(G1);
        expect(await unfinished()).toEqual([]);
    });

    it('the same when the first money is only backing off: neither the answer nor the move back overtakes the move before it', async () => {
        const { log, money } = await keep(ON_G1, 800);
        await awayAndBack(log);
        await backOff(SyncMutationName.AddCostEntry);

        await cycle([SyncMutationName.AddCostEntry]);
        await cycle([SyncMutationName.AddCostEntry]);
        expect(server.batches).toEqual([['move>CANE refused LogMoveMoneyNotFound'], ['move>CANE refused LogMoveMoneyNotFound']]);

        // The money gets through while the first move is still backing off.
        await backOff(SyncMutationName.MoveDailyLog);
        await cycle([SyncMutationName.MoveDailyLog]);
        await cycle([SyncMutationName.MoveDailyLog]);
        expect(server.batches.slice(2)).toEqual([['money']]);

        await cycles(4);
        expect(server.batches.slice(3)).toEqual([['move>CANE'], ['edit'], ['move>G1']]);
        expect(server.money.get(money)).toBe(G1);
        expect(await unfinished()).toEqual([]);
    });
});

describe('B002 - an undecided entry answered and split with no network', () => {
    it('the split reaches the server only after the answer, and is taken', async () => {
        const { log, money } = await keep(ON_TWO, 3000);
        await queueSavedEntryMove(log, { scope: ON_TWO }, deps);
        await splitNow(money);

        await cycles(5);

        expect(server.batches).toEqual([['money'], ['edit'], ['split']]);
        expect((await rows(SyncMutationName.AllocateGlobalExpense)).map(r => r.status)).toEqual(['APPLIED']);
        expect(await unfinished()).toEqual([]);
    });
});

/** The money is on the server; a split of the still undecided entry was refused there; then he answers, with no network. */
async function refusedThenAnswered(): Promise<Kept> {
    const kept = await keep(ON_TWO, 3000);
    await cycle();
    network.online = false;
    server.batches.length = 0;
    await AllocateGlobalExpenseCommand.enqueue({ costEntryId: kept.money, allocationBasis: 'custom', allocations: splitEqually(3000, TWO_PLOTS) });
    const [refused] = await rows(SyncMutationName.AllocateGlobalExpense);
    await mutationQueue.markRejectedUserReview(refused.id as number, 'refused', NOT_DECIDED);
    await queueSavedEntryMove(kept.log, { scope: ON_TWO }, deps);
    return kept;
}

describe('B003 - a refused split sent again goes behind the answer given since', () => {
    it.each<[string, Share[]]>([
        ['the same parts', splitEqually(3000, TWO_PLOTS)],
        ['other parts', [{ plotId: G1, amount: 2500 }, { plotId: G2, amount: 500 }]],
    ])('split again with %s', async (_what, shares) => {
        const { money } = await refusedThenAnswered();
        await splitNow(money, shares);

        await cycles(4);

        expect(server.batches).toEqual([['edit'], ['split']]);
        expect(server.records.values().next().value?.splitStands).toBe(true);
        expect(await unfinished()).toEqual([]);
    });

    it('sent again from the "not sent" page', async () => {
        await refusedThenAnswered();
        const [refused] = await rows(SyncMutationName.AllocateGlobalExpense);
        await ConflictResolutionService.retry(refused.clientRequestId);

        await cycles(4);

        expect(server.batches).toEqual([['edit'], ['split']]);
    });

    it.each<[string, (key: string) => Promise<unknown>]>([
        ['"Retry all"', () => backgroundSyncWorker.retryAllFailed()],
        ['the one row\'s "Retry"', key => backgroundSyncWorker.retryFailed(key)],
    ])('a split out of tries, sent again by %s', async (_what, again) => {
        await refusedThenAnswered();
        const [row] = await rows(SyncMutationName.AllocateGlobalExpense);
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT });
        await again(row.clientRequestId);

        await cycles(4);

        expect(server.batches).toEqual([['edit'], ['split']]);
        expect((await rows(SyncMutationName.AllocateGlobalExpense)).map(r => r.status)).toEqual(['APPLIED']);
    });
});

describe('nothing is held for ever', () => {
    it('the answer refused for good: the split goes after it and is refused in the server\'s own words', async () => {
        const { log, money } = await keep(ON_TWO, 3000);
        await queueSavedEntryMove(log, { scope: ON_TWO }, deps);
        await splitNow(money);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');

        await cycles(5);

        expect(server.batches).toEqual([['money'], ['edit refused LogContent'], ['split refused SplitPlotNotDecided']]);
        expect(await unfinished()).toEqual([]);
    });

    it('a move refused for good: the answer and the move back still go', async () => {
        const { log } = await keep(ON_G1, 800);
        await awayAndBack(log);
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');

        await cycles(5);

        expect(server.batches).toEqual([['money', 'move>CANE refused LogMoveAttendance'], ['edit'], ['move>G1']]);
        expect(await unfinished()).toEqual([]);
    });

    it('an edit out of tries holds no move', async () => {
        const { log } = await keep(ON_TWO, 3000);
        await queueSavedEntryMove(log, { scope: ON_TWO }, deps);
        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        await getDatabase().mutationQueue.update(edit.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT });
        await queueSavedEntryMove((await getDatabase().logs.get(log.id))!.log, { scope: ON_CANE }, deps);

        await cycles(2);

        expect(server.batches).toEqual([['money', 'move>CANE']]);
    });

    it('first money refused for good: the move goes and is refused, and nothing is left waiting', async () => {
        const { log } = await keep(ON_G1, 800);
        await awayAndBack(log);
        server.refuseOnce.set(SyncMutationName.AddCostEntry, 'ShramSafal.CostEntry.Conflict');

        await cycles(6);

        expect(await unfinished()).toEqual([]);
    });
});

describe('the rest of the outbox flows as before', () => {
    const OTHER = '0f5e9000-0000-4000-8000-0000000000b1';
    const LOOSE = '0f5e9000-0000-4000-8000-0000000000b2';

    it('another record\'s move and money of no record go at once while one record waits', async () => {
        const { log } = await keep(ON_G1, 800);
        await awayAndBack(log);
        await backOff(SyncMutationName.AddCostEntry);
        await MoveDailyLogCommand.enqueue({ dailyLogId: OTHER, baseVersion: 1, newPlotIds: [CANE], revisedAtUtc: '2026-11-01T09:00:00.000Z' });
        await AddCostEntryCommand.enqueue({
            costEntryId: LOOSE, farmId: FARM, categoryId: 'other', description: 'डिझेल', amount: 90, currencyCode: 'INR',
            entryDate: '2026-10-26', direction: 'Expense', attachments: [],
        });
        const [held] = await rows(SyncMutationName.AddCostEntry);

        network.online = true;
        await getDatabase().mutationQueue.update(held.id as number, { nextRetryAfterMs: Date.now() + 3_600_000 });
        await backgroundSyncWorker.triggerNow();

        expect(server.batches).toEqual([['move>CANE refused LogMoveMoneyNotFound', 'move>CANE', 'money']]);
    });

    const edit = (baseVersion: number) => ReviseLogContentCommand.enqueue({
        dailyLogId: OTHER, baseVersion, content: { schema: 1 } as never, revisedAtUtc: '2026-11-01T09:00:00.000Z',
    });

    it('two edits of one record go one after the other, in the same cycle', async () => {
        await edit(1);
        await edit(2);

        await cycle();

        expect(server.batches).toEqual([['edit'], ['edit']]);
    });

    it('an edit backing off holds the edit after it', async () => {
        await edit(1);
        await backOff(SyncMutationName.ReviseLogContent);
        await edit(2);
        network.online = true;

        await backgroundSyncWorker.triggerNow();

        expect(server.batches).toEqual([]);
    });

    it('a worker count waits for the move queued before it', async () => {
        await MoveDailyLogCommand.enqueue({ dailyLogId: OTHER, baseVersion: 1, newPlotIds: [CANE], revisedAtUtc: '2026-11-01T09:00:00.000Z' });
        await CorrectLabourAssignmentCommand.enqueue({
            labourAssignmentId: LOOSE, dailyLogId: OTHER, farmId: FARM, quantity: { workerCount: 6 }, seen: { workerCount: 8 },
            correctedAtUtc: '2026-11-01T09:00:00.000Z',
        }, 2);

        await cycles(2);

        expect(server.batches).toEqual([['move>CANE'], ['count']]);
    });

    it('a split waits for an unsent correction of the same expense', async () => {
        const { log, money } = await keep(ON_TWO, 3000);
        await queueSavedEntryMove(log, { scope: ON_TWO }, deps);
        await cycles(2);
        server.batches.length = 0;
        await getDatabase().mutationQueue.add({
            deviceId: mutationQueue.getDeviceId(), clientRequestId: 'correction-1', clientCommandId: 'correction-1',
            mutationType: SyncMutationName.CorrectCostEntry, payload: { costEntryId: money, correctedAmount: 2800 }, status: 'FAILED',
            createdAt: '2026-11-01T09:00:00.000Z', updatedAt: '2026-11-01T09:00:00.000Z', retryCount: 1, nextRetryAfterMs: Date.now() + 3_600_000,
        } as never);
        await AllocateGlobalExpenseCommand.enqueue({ costEntryId: money, allocationBasis: 'custom', allocations: splitEqually(2800, TWO_PLOTS) });

        await cycle([SyncMutationName.CorrectCostEntry]);
        expect(server.batches).toEqual([]);

        await cycles(2);
        expect(server.batches).toEqual([['correction'], ['split']]);
    });
});
