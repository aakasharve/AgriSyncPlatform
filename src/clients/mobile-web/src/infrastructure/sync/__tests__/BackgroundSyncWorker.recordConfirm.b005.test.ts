// @vitest-environment jsdom
/**
 * register G57 / G60, review fix round 2 (B005, B006) - everything that changes or confirms a record or its expenses
 * reaches the server in the order he made it; a confirmation made on a change the server did not take is not sent.
 *
 * Real edit path, move, split, confirm, outbox and BackgroundSyncWorker over fake-indexeddb; only the network boundary
 * is mocked (`recordOrderHarness.ts` judges as the server does).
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
    getSessionUserId: () => 'test-user',
}));
vi.mock('../../../features/sync/pull/SyncPullReconciler', () => ({ reconcileSyncPull: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { CorrectCostEntryCommand } from '../../../application/usecases/sync/CorrectCostEntryCommand';
import { verifyLog } from '../../../application/usecases/VerifyLog';
import { ON_CANE, ON_G1 } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { approveBill } from '../../../features/finance/billApproval';
import { enqueueVerificationSteps } from '../../../features/labour/components/reviewSend';
import { queueSavedEntryMove } from '../../../features/logs/components/correction/correctionCapabilities';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import { readPendingLogIds } from '../../../features/sync/pull/internal/pendingMutations';
import { getDatabase } from '../../storage/DexieDatabase';
import { MAX_AUTO_RETRY_COUNT } from '../retryCap';
import { SyncMutationName } from '../SyncMutationCatalog';
import {
    FARM, ON_TWO, OWNER, awayAndBack, backOff, changePrice, changeWork, confirmSeen, cycle, cycles, deps, keep, network,
    phoneLog, rows, server, splitNow, startAfresh, synced, unfinished,
} from './recordOrderHarness';

const NOT_SENT = 'DEPENDENCY_CHANGE_NOT_TAKEN';
const CORRECTION = 'f0000000-0000-4000-8000-0000000000cc';
const statusOf = (logId: string) => server.records.get(logId)?.status;
const held = async (logId: string) => (await readPendingLogIds(getDatabase())).has(logId);
const decisions = async () => (await rows()).filter(r => r.mutationType === SyncMutationName.VerifyLog || r.mutationType === SyncMutationName.VerifyLogV2);
const pulledFromTheBeginning = () => pullChangesMock.mock.calls.some(call => call[0] === '0');
const moveTo = async (logId: string, scope = ON_CANE) => queueSavedEntryMove(await phoneLog(logId), { scope }, deps);

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    pullChangesMock.mockClear();
});

describe('B005 - a confirmation reaches the server after the changes he confirmed', () => {
    it('a work line and the plot changed in one save, then पक्कं आहे: edit, move, confirm - and the confirm is taken', async () => {
        const { log } = await synced();
        await changeWork(log);
        await moveTo(log.id);
        await confirmSeen(log.id);

        await cycle();

        expect(server.batches).toEqual([['edit'], ['move>CANE'], ['confirm']]);
        expect(statusOf(log.id)).toBe('Verified');
        expect(await unfinished()).toEqual([]);
        expect(await held(log.id)).toBe(false);
    });

    it('moved away and back, then confirmed', async () => {
        const { log } = await synced();
        await awayAndBack(log);
        await confirmSeen(log.id);

        await cycle();

        expect(server.batches).toEqual([['move>CANE'], ['move>G1'], ['confirm']]);
        expect(statusOf(log.id)).toBe('Verified');
    });

    it('the labour sheet\'s मंजूर with no version waits for the move: the record is not put back to Draft after it', async () => {
        const { log } = await synced();
        await changeWork(log);
        await moveTo(log.id);
        await enqueueVerificationSteps(log.id, 'Draft', 'verified');

        await cycle();

        // review fix round 3 (F4): the two steps of one tap go in the same push.
        expect(server.batches).toEqual([['edit'], ['move>CANE'], ['verify:confirmed', 'verify:verified']]);
        expect(statusOf(log.id)).toBe('Verified');
    });

    it('a change that is only backing off holds the confirmation until it has gone', async () => {
        const { log } = await synced();
        await changeWork(log);
        await backOff(SyncMutationName.ReviseLogContent);
        await confirmSeen(log.id);

        await cycle([SyncMutationName.ReviseLogContent]);
        expect(server.batches).toEqual([]);

        await cycle();
        expect(server.batches).toEqual([['edit'], ['confirm']]);
        expect(statusOf(log.id)).toBe('Verified');
    });
});

describe('B005 - a confirmation made on a change the server did not take is not sent', () => {
    it('the edit refused: nothing is confirmed, and the "not sent" page says why', async () => {
        const { log } = await synced();
        await changeWork(log);
        await confirmSeen(log.id);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');

        await cycles(3);

        expect(server.batches).toEqual([['edit refused LogContent']]);
        expect(statusOf(log.id)).toBe('Draft');
        const [confirm] = await decisions();
        expect(confirm).toMatchObject({ status: 'REJECTED_USER_REVIEW', errorCode: NOT_SENT });
        const card = (await ConflictResolutionService.list('mr')).find(r => r.mutationId === confirm.clientRequestId);
        // review fix round 3 (F1): the refused edit still shows on the phone, so the words say what to do with it first.
        expect(card?.hint).toBe('या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "पुन्हा प्रयत्न करा" किंवा "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.');
        expect(await unfinished()).toEqual([]);
    });

    it('the move refused: the confirmation is not sent, holds nothing, and the server\'s version is asked for', async () => {
        const { log } = await synced();
        await moveTo(log.id);
        await confirmSeen(log.id);
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');

        await cycle();

        expect(server.batches).toEqual([['move>CANE refused LogMoveAttendance']]);
        expect((await decisions()).map(r => [r.status, r.errorCode])).toEqual([['REJECTED_USER_REVIEW', NOT_SENT]]);
        expect(await held(log.id)).toBe(false);
        expect(pulledFromTheBeginning()).toBe(true);
    });

    it('the labour sheet\'s two steps are both kept back', async () => {
        const { log } = await synced();
        await moveTo(log.id);
        await enqueueVerificationSteps(log.id, 'Draft', 'verified');
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');

        await cycles(3);

        expect(server.batches).toEqual([['move>CANE refused LogMoveAttendance']]);
        expect((await decisions()).map(r => r.errorCode)).toEqual([NOT_SENT, NOT_SENT]);
    });

    it('the change out of tries: the confirmation is not left waiting, and is not sent', async () => {
        const { log } = await synced();
        await changeWork(log);
        await confirmSeen(log.id);
        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        await getDatabase().mutationQueue.update(edit.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT });

        await cycles(2);

        expect(server.batches).toEqual([]);
        expect((await decisions()).map(r => r.errorCode)).toEqual([NOT_SENT]);
    });

    it('confirmed while a refused edit still shows on the phone: not sent either (a version-less मंजूर included)', async () => {
        const { log } = await synced();
        await changeWork(log);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        network.online = false;
        server.batches.length = 0;

        await enqueueVerificationSteps(log.id, 'Confirmed', 'verified');
        await cycle();

        expect(server.batches).toEqual([]);
        expect((await decisions()).map(r => r.errorCode)).toEqual([NOT_SENT]);
    });

    it('a refused edit that a later accepted edit replaced keeps nothing back', async () => {
        const { log } = await synced();
        await changeWork(log, 'Confidor');
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        await changeWork(log, 'Movento');
        await cycle();
        network.online = false;
        server.batches.length = 0;

        await enqueueVerificationSteps(log.id, 'Confirmed', 'verified');
        await cycle();

        expect(server.batches).toEqual([['verify:verified']]);
    });

    it('sent again after the refused change was sent again: both go, in order', async () => {
        const { log } = await synced();
        await changeWork(log);
        await enqueueVerificationSteps(log.id, 'Confirmed', 'verified');
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        server.batches.length = 0;
        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        const [confirm] = await decisions();

        network.online = false;
        await ConflictResolutionService.retry(edit.clientRequestId);
        await ConflictResolutionService.retry(confirm.clientRequestId);
        await cycle();

        expect(server.batches).toEqual([['edit'], ['verify:verified']]);
        expect(statusOf(log.id)).toBe('Verified');
    });

    it('a bill\'s मंजूर after a correction the server refused is not sent', async () => {
        const { money } = await synced();
        await CorrectCostEntryCommand.enqueue({ financeCorrectionId: CORRECTION, costEntryId: money, correctedAmount: 700, currencyCode: 'INR', reason: 'दर' });
        await approveBill({ id: money, farmId: FARM, billVersion: 1 });
        server.refuseOnce.set(SyncMutationName.CorrectCostEntry, 'ShramSafal.Forbidden');

        await cycles(3);

        expect(server.batches).toEqual([['correction refused Forbidden']]);
        const [approval] = await rows(SyncMutationName.ApproveCostEntry);
        expect(approval).toMatchObject({ status: 'REJECTED_USER_REVIEW', errorCode: NOT_SENT });
        const card = (await ConflictResolutionService.list('mr')).find(r => r.mutationId === approval.clientRequestId);
        expect(card?.hint).toBe('या खर्चातला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून त्यानंतरची तुमची मंजुरी पाठवली नाही. बिल पाहून पुन्हा मंजूर करा.');
    });

    it('a confirmation the server itself refuses as stale no longer holds the record from the pull', async () => {
        const { log } = await synced();
        server.records.get(log.id)!.version = 4; // changed from another phone
        await verifyLog({ logId: log.id, verifierId: OWNER, action: 'approve', logVersion: 1 }, {} as never, { append: async () => undefined } as never, {} as never);

        await cycle();

        expect(server.batches).toEqual([['confirm refused LogVersion']]);
        expect(await held(log.id)).toBe(false);
        expect(pulledFromTheBeginning()).toBe(true);
    });
});

describe('B005 - rows waiting their turn do not crowd out other records', () => {
    it('more changes waiting behind one backing-off change than a batch holds: another record\'s change still goes', async () => {
        const stuck = await synced();
        const other = await synced();
        for (let i = 0; i < 52; i += 1) await changeWork(stuck.log, `Confidor ${i}`);
        await changeWork(other.log);
        const [head] = (await rows(SyncMutationName.ReviseLogContent))
            .filter(r => r.status === 'PENDING').sort((a, b) => (a.id as number) - (b.id as number));
        await getDatabase().mutationQueue.update(head.id as number, { status: 'FAILED', retryCount: 1, nextRetryAfterMs: Date.now() + 3_600_000 });

        await cycle([SyncMutationName.ReviseLogContent]);

        expect(server.batches).toEqual([['edit']]);
        expect(server.records.get(other.log.id)?.version).toBe(2);
        expect(server.records.get(stuck.log.id)?.version).toBe(1);
    });
});

describe('B006 - nothing overtakes a split that is still waiting', () => {
    /** An undecided entry of ₹3,000 on two plots, answered and split with no network. */
    async function answeredAndSplit(moneySent: boolean) {
        const kept = await keep(ON_TWO, 3000);
        if (moneySent) await cycle();
        network.online = false;
        server.batches.length = 0;
        await queueSavedEntryMove(kept.log, { scope: ON_TWO }, deps);
        await splitNow(kept.money);
        return kept;
    }

    it.each<[string, boolean, string[][]]>([
        ['its money on the server', true, [['edit'], ['split'], ['edit']]],
        ['its money not yet sent', false, [['money'], ['edit'], ['split'], ['edit']]],
    ])('a price changed after the split (%s): the split divides the ₹3,000 he split, then the price changes', async (_what, moneySent, expected) => {
        const { log, money } = await answeredAndSplit(moneySent);
        await changePrice(log, 3500);

        await cycle();

        expect(server.batches).toEqual(expected);
        expect(server.splitAmounts.get(money)).toBe(3000);
        expect(server.amounts.get(money)).toBe(3500);
        expect(await unfinished()).toEqual([]);
    });

    it.each<[string, boolean]>([['its money on the server', true], ['its money not yet sent', false]])(
        'a money-book correction after the split (%s) goes after it', async (_what, moneySent) => {
            const { money } = await answeredAndSplit(moneySent);
            await CorrectCostEntryCommand.enqueue({ financeCorrectionId: CORRECTION, costEntryId: money, correctedAmount: 3500, currencyCode: 'INR', reason: 'दर' });

            await cycle();

            expect(server.batches.slice(-2)).toEqual([['split'], ['correction']]);
            expect(server.splitAmounts.get(money)).toBe(3000);
        });

    it('a record with nothing waiting on its money still sends that first money at the price the line has now', async () => {
        const { log, money } = await keep(ON_G1, 800, false);
        await changePrice(log, 900);

        await cycles(2);

        expect(server.batches).toEqual([['money'], ['edit']]);
        expect(server.amounts.get(money)).toBe(900);
    });
});
