// @vitest-environment jsdom
/**
 * register G60, review fix round 2 (B008) - a re-read asked for after a refusal stays owed until the record has actually
 * been merged: a full pull that skips it (a change of his still guards it) does not count.
 *
 * Real move, edit, outbox, BackgroundSyncWorker AND pull reconciler over fake-indexeddb; only the network boundary is
 * mocked (`recordOrderHarness.ts` judges as the server does). Like the server, the mocked pull sends the unchanged
 * record only when asked from the beginning: this phone's cursor is already past it.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({ pushBatchMock: vi.fn(), pullChangesMock: vi.fn() }));

vi.mock('../../api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../api/AgriSyncClient')>('../../api/AgriSyncClient');
    return { ...actual, agriSyncClient: { pushSyncBatch: pushBatchMock, pullSyncChanges: pullChangesMock } };
});
vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'test-user', accessToken: 'test', expiresAtUtc: '2099-01-01T00:00:00Z' }),
    getSessionUserId: () => 'test-user',
}));
vi.mock('../AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { G1, ON_CANE, ON_G1 } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { queueSavedEntryMove } from '../../../features/logs/components/correction/correctionCapabilities';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import { readOwedReReads } from '../../../features/sync/pull/logsRebuildMarker';
import { getDatabase } from '../../storage/DexieDatabase';
import { SyncMutationName } from '../SyncMutationCatalog';
import { FARM, changeWork, cycle, deps, phoneLog, rows, server, serve, startAfresh, synced } from './recordOrderHarness';

const AT = '2026-11-01T12:00:00.000Z';
let record = '';

/** The server's record, as a pull from the beginning carries it. */
const asTheServerHoldsIt = (id: string) => {
    const held = server.records.get(id)!;
    return {
        id, farmId: FARM, plotId: held.plots[0], cropCycleId: 'cycle-g', operatorUserId: 'test-user', logDate: '2026-11-01',
        createdAtUtc: '2026-10-29T05:00:00.000Z', modifiedAtUtc: '2026-10-29T05:00:01.000Z', scope: 'Plot', plotIds: held.plots,
        contentVersion: held.version, tasks: [], verificationEvents: [],
    };
};
const pulledFrom = () => pullChangesMock.mock.calls.map(call => call[0] as string);
const owed = () => readOwedReReads(getDatabase());
const moves = async () => (await rows(SyncMutationName.MoveDailyLog)).sort((a, b) => (a.id as number) - (b.id as number));

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    serve(pushBatchMock);
    record = '';
    pullChangesMock.mockReset();
    pullChangesMock.mockImplementation(async (since: string) => ({
        serverTimeUtc: AT, nextCursorUtc: AT,
        farms: [], plots: [], cropCycles: [], dailyLogs: since === '0' && record ? [asTheServerHoldsIt(record)] : [],
        attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    }));
});

/** Offline: moved away and back. The server refuses the first move; the move back has not been answered yet. */
async function refusedMoveWithTheNextOneWaiting() {
    const { log } = await synced(ON_G1);
    record = log.id;
    await queueSavedEntryMove(await queueSavedEntryMove(log, { scope: ON_CANE }, deps), { scope: ON_G1 }, deps);
    const [, back] = await moves();
    await getDatabase().mutationQueue.update(back.id as number, { status: 'FAILED', retryCount: 1, nextRetryAfterMs: Date.now() + 3_600_000 });
    server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');
    pullChangesMock.mockClear();
    await cycle([SyncMutationName.MoveDailyLog]);
    return log;
}

describe('B008 - the re-read after a refusal is owed until the record is merged', () => {
    it('a full pull that skips the record leaves its re-read owed; the record is read again once nothing guards it', async () => {
        const log = await refusedMoveWithTheNextOneWaiting();
        expect(pulledFrom()).toEqual(['0']);
        expect((await phoneLog(log.id)).contentVersion).not.toBe(1); // skipped: his move back still guards it
        expect(await owed()).toEqual([log.id]);

        pullChangesMock.mockClear();
        await cycle(); // the move back is answered, then the pull

        expect(pulledFrom()).toEqual(['0']);
        const merged = await phoneLog(log.id);
        expect(merged.contentVersion).toBe(server.records.get(log.id)!.version);
        expect(merged.context.selection.flatMap(s => s.selectedPlotIds)).toEqual([G1]);
        expect(await owed()).toEqual([]);

        pullChangesMock.mockClear();
        await cycle();
        expect(pulledFrom()).toEqual([AT]); // met: ordinary pulls again
    });

    it('while the change that guards it keeps waiting, the pulls stay ordinary (no full pull every cycle)', async () => {
        const log = await refusedMoveWithTheNextOneWaiting();
        pullChangesMock.mockClear();

        await cycle([SyncMutationName.MoveDailyLog]);
        await cycle([SyncMutationName.MoveDailyLog]);

        expect(pulledFrom()).toEqual([AT, AT]);
        expect(await owed()).toEqual([log.id]);
    });

    it('a refused content change holds the record: the re-read waits for his discard, then the server\'s record lands', async () => {
        const { log } = await synced(ON_G1);
        record = log.id;
        await changeWork(log);
        await queueSavedEntryMove(await phoneLog(log.id), { scope: ON_CANE }, deps);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.InvalidCommand');
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveStale.Conflict');
        pullChangesMock.mockClear();

        await cycle();
        await cycle();

        expect(pulledFrom()).toEqual(['0', AT]);
        expect(await owed()).toEqual([log.id]);

        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        await ConflictResolutionService.discard(edit.clientRequestId);
        pullChangesMock.mockClear();
        await cycle();

        expect(pulledFrom()).toEqual(['0']);
        expect((await phoneLog(log.id)).contentVersion).toBe(1);
        expect(await owed()).toEqual([]);
    });
});
