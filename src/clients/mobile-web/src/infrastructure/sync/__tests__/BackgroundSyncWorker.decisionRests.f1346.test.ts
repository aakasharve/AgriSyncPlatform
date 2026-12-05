// @vitest-environment jsdom
/**
 * register G57 / G60, review fix round 3 (F1, F3, F4, F6) - what a confirm / doubt / bill approval rests on.
 *
 * Real edit path, outbox, "not sent" page and BackgroundSyncWorker over fake-indexeddb; only the network boundary is
 * mocked (`recordOrderHarness.ts` judges as the server does). The pull reconciler is mocked here, so "the server's copy
 * has come down" is said by the real `keepOwedReReads` it calls.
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

import { AddCostEntryCommand } from '../../../application/usecases/sync/AddCostEntryCommand';
import { CorrectCostEntryCommand } from '../../../application/usecases/sync/CorrectCostEntryCommand';
import { CorrectLabourAssignmentCommand, type CorrectLabourAssignmentPayload } from '../../../application/usecases/sync/CorrectLabourAssignmentCommand';
import { MoveDailyLogCommand } from '../../../application/usecases/sync/MoveDailyLogCommand';
import { VerifyLogCommand } from '../../../application/usecases/sync/VerifyLogCommand';
import { CANE, ON_G1 } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { approveBill } from '../../../features/finance/billApproval';
import { enqueueVerificationSteps } from '../../../features/labour/components/reviewSend';
import { queueSavedEntryMove } from '../../../features/logs/components/correction/correctionCapabilities';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import { keepOwedReReads } from '../../../features/sync/pull/logsRebuildMarker';
import { getDatabase, type MutationQueueItem } from '../../storage/DexieDatabase';
import type { QueueRowWithFacts } from '../queueRowFacts';
import { MAX_AUTO_RETRY_COUNT } from '../retryCap';
import { SyncMutationName } from '../SyncMutationCatalog';
import {
    FARM, ON_TWO, OWNER, changePrice, changeWork, confirmSeen, cycle, cycles, deps, network, phoneLog, rows, server, splitNow,
    startAfresh, synced,
} from './recordOrderHarness';

const NOT_SENT = 'DEPENDENCY_CHANGE_NOT_TAKEN';
const CORRECTION = 'f0000000-0000-4000-8000-0000000000cc';
const ASSIGNMENT = 'f0000000-0000-4000-8000-0000000000d1';

const SEND_OR_DISCARD = 'या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "पुन्हा प्रयत्न करा" किंवा "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.';
const COPY_AWAITED = 'या नोंदीतला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून तुमची मंजुरी / शंका पाठवली नाही. सर्व्हरची नोंद अजून फोनवर आलेली नाही. इंटरनेटवर सिंक झाल्यावर नोंद पाहून पुन्हा सांगा.';
const LOOK_AGAIN = 'या नोंदीतला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून त्यानंतरची तुमची मंजुरी / शंका पाठवली नाही. नोंद पाहून पुन्हा सांगा.';

const decisions = async () => (await rows()).filter(r => r.mutationType === SyncMutationName.VerifyLog || r.mutationType === SyncMutationName.VerifyLogV2)
    .sort((a, b) => (a.id as number) - (b.id as number));
const lastDecision = async () => (await decisions()).at(-1)!;
const confirmNoVersion = (logId: string) => VerifyLogCommand.enqueueOwnerConfirmation(logId, { verifierUserId: OWNER, reviewBasis: 'read' });
const notSentCard = async (row: MutationQueueItem) => (await ConflictResolutionService.list('mr')).find(c => c.mutationId === row.clientRequestId);
const correct = (costEntryId: string, correctedAmount = 700) => CorrectCostEntryCommand.enqueue({ financeCorrectionId: CORRECTION, costEntryId, correctedAmount, currencyCode: 'INR', reason: 'दर' });
const goOffline = () => { network.online = false; server.batches.length = 0; };
const copyCameDown = () => keepOwedReReads(getDatabase(), new Set(), '2026-11-01T12:00:00.000Z');
/** The outbox row as the build before this one wrote it: without the phone-only facts. */
const asAnOlderBuildQueuedIt = async (row: MutationQueueItem) => {
    await getDatabase().mutationQueue.where('id').equals(row.id as number).modify((kept: QueueRowWithFacts) => {
        delete kept.restsOn;
        delete kept.pairedWith;
    });
};

beforeEach(async () => {
    await startAfresh(pushBatchMock);
});

describe('F1 - a new decision rests on a refused change only while the phone still shows it', () => {
    it('a refused ₹700 correction: the phone shows the server amount again, and a new मंजूर of the bill goes', async () => {
        const { money } = await synced();
        await correct(money);
        server.refuseOnce.set(SyncMutationName.CorrectCostEntry, 'ShramSafal.Forbidden');
        await cycle();
        goOffline();

        await approveBill({ id: money, farmId: FARM, billVersion: 1 });
        await cycle();

        expect(server.batches).toEqual([['approve']]);
    });

    it('a record\'s मंजूर after a refused split of its expense goes', async () => {
        const { log, money } = await synced(ON_TWO, 3000);
        await splitNow(money);
        server.refuseOnce.set(SyncMutationName.AllocateGlobalExpense, 'ShramSafal.Forbidden');
        await cycle();
        goOffline();

        await confirmSeen(log.id);
        await cycle();

        expect(server.batches).toEqual([['confirm']]);
    });

    it('a bill\'s मंजूर is not held back by a refused edit of the record\'s words: the bill shows the server\'s figures', async () => {
        const { log, money } = await synced();
        await changePrice(log, 900);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        goOffline();

        await approveBill({ id: money, farmId: FARM, billVersion: 1 });
        await cycle();

        expect(server.batches).toEqual([['approve']]);
    });

    it('a refused edit still on the phone: a new मंजूर is kept back at once, and says what to do first', async () => {
        const { log } = await synced();
        await changeWork(log);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        goOffline();

        await confirmSeen(log.id);

        const parked = await lastDecision();
        expect(parked).toMatchObject({ status: 'REJECTED_USER_REVIEW', errorCode: NOT_SENT });
        expect(await notSentCard(parked)).toMatchObject({ hint: SEND_OR_DISCARD, closedByRule: true });

        // What the words say to do: the change's own button first. Then the kept-back मंजूर can go, and a new one would.
        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        await ConflictResolutionService.retry(edit.clientRequestId);
        expect(await notSentCard(parked)).toMatchObject({ closedByRule: false });
        await ConflictResolutionService.retry(parked.clientRequestId);
        await cycle();
        expect(server.batches).toEqual([['edit'], ['confirm']]);
    });

    it('a refused move: until the server\'s copy has come down the new मंजूर says so; after it, a new one goes', async () => {
        const { log } = await synced();
        await queueSavedEntryMove(await phoneLog(log.id), { scope: { ...ON_G1, selectedPlotIds: [CANE] } }, deps);
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');
        await cycle();
        goOffline();

        await confirmNoVersion(log.id);
        const parked = await lastDecision();
        expect(parked.errorCode).toBe(NOT_SENT);
        expect((await notSentCard(parked))?.hint).toBe(COPY_AWAITED);

        await copyCameDown();
        expect(await notSentCard(parked)).toMatchObject({ hint: LOOK_AGAIN, closedByRule: true });
        await confirmNoVersion(log.id);
        await cycle();
        expect(server.batches).toEqual([['confirm']]);
    });

    it('a move out of tries is still on the phone: kept back, and the words say to send or discard it', async () => {
        const { log } = await synced();
        await queueSavedEntryMove(await phoneLog(log.id), { scope: { ...ON_G1, selectedPlotIds: [CANE] } }, deps);
        const [move] = await rows(SyncMutationName.MoveDailyLog);
        await getDatabase().mutationQueue.update(move.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT });

        await confirmNoVersion(log.id);

        const parked = await lastDecision();
        expect(parked.errorCode).toBe(NOT_SENT);
        expect((await notSentCard(parked))?.hint).toBe(SEND_OR_DISCARD);
    });
});

describe('F3 - a confirm queued by the build before this one', () => {
    it('is treated as resting on every earlier change of that record or expense still in the outbox', async () => {
        const { log, money } = await synced();
        await correct(money);
        await confirmSeen(log.id);
        await asAnOlderBuildQueuedIt(await lastDecision());
        server.refuseOnce.set(SyncMutationName.CorrectCostEntry, 'ShramSafal.Forbidden');

        await cycles(3);

        expect(server.batches).toEqual([['correction refused Forbidden']]);
        expect((await lastDecision()).errorCode).toBe(NOT_SENT);
    });

    it('and goes when every earlier change was taken', async () => {
        const { log, money } = await synced();
        await correct(money);
        await confirmSeen(log.id);
        await asAnOlderBuildQueuedIt(await lastDecision());

        await cycles(2);

        expect(server.batches).toEqual([['correction'], ['confirm']]);
    });
});

describe('F4 - शंका on an unconfirmed record: confirm and doubt travel together', () => {
    const doubt = (logId: string) => enqueueVerificationSteps(logId, 'Draft', 'disputed', 'चूक');
    const PAIR = ['verify:confirmed', 'verify:disputed'];

    it('go in one push', async () => {
        const { log } = await synced();
        await doubt(log.id);

        await cycle();

        expect(server.batches).toEqual([PAIR]);
        expect(server.records.get(log.id)?.status).toBe('Disputed');
    });

    it('wait together behind a change that is backing off, then go in one push', async () => {
        const { log } = await synced();
        await changeWork(log);
        await doubt(log.id);
        await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.ReviseLogContent)
            .modify({ status: 'FAILED', retryCount: 1, nextRetryAfterMs: Date.now() + 3_600_000 });

        await cycle([SyncMutationName.ReviseLogContent]);
        expect(server.batches).toEqual([]);

        await cycle();
        expect(server.batches).toEqual([['edit'], PAIR]);
    });

    it('neither leaves while the other is not due', async () => {
        const { log } = await synced();
        await doubt(log.id);
        const second = await lastDecision();
        await getDatabase().mutationQueue.update(second.id as number, { nextRetryAfterMs: Date.now() + 3_600_000 });

        await cycle([SyncMutationName.VerifyLog]);

        expect(server.batches).toEqual([]);
    });

    it('are not cut apart by a full batch', async () => {
        const { log } = await synced();
        for (let i = 0; i < 49; i += 1) {
            await AddCostEntryCommand.enqueue({
                costEntryId: `f0000000-0000-4000-8000-0000000010${String(i).padStart(2, '0')}`, farmId: FARM, categoryId: 'other',
                description: 'x', amount: 1, currencyCode: 'INR', entryDate: '2026-10-30', direction: 'Expense', attachments: [],
            });
        }
        await doubt(log.id);

        await cycles(2);

        expect(server.batches.filter(batch => batch.some(label => label.startsWith('verify')))).toEqual([PAIR]);
    });

    it('are kept back together, and "discard" or "send again" on either acts on both', async () => {
        const { log } = await synced();
        await changeWork(log);
        await doubt(log.id);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycles(3);
        expect((await decisions()).map(r => r.errorCode)).toEqual([NOT_SENT, NOT_SENT]);

        const [edit] = await rows(SyncMutationName.ReviseLogContent);
        network.online = false;
        await ConflictResolutionService.retry(edit.clientRequestId);
        await ConflictResolutionService.retry((await lastDecision()).clientRequestId);
        expect((await decisions()).map(r => r.status)).toEqual(['PENDING', 'PENDING']);

        await ConflictResolutionService.discard((await decisions())[0].clientRequestId);
        expect((await decisions()).map(r => r.status)).toEqual(['REJECTED_DROPPED', 'REJECTED_DROPPED']);
    });

    it('the doubt refused for now, the confirm refused for good: the doubt does not go alone, nor the confirm without it', async () => {
        const { log } = await synced();
        await doubt(log.id);
        const [first, second] = await decisions();
        await getDatabase().mutationQueue.update(second.id as number, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.Forbidden' });
        await getDatabase().mutationQueue.update(first.id as number, { status: 'FAILED', retryCount: 1 });

        await cycles(2);

        expect(server.batches).toEqual([]);
        expect(server.records.get(log.id)?.status).toBe('Draft');
    });

    it('a pair queued by the build before this one goes in one push too', async () => {
        const { log } = await synced();
        await doubt(log.id);
        for (const row of await decisions()) await asAnOlderBuildQueuedIt(row);

        await cycle();

        expect(server.batches).toEqual([PAIR]);
    });
});

describe('F6 - a later change releases a refused one only when it covers all the refused one changed', () => {
    const move = (dailyLogId: string, change: { newPlotIds?: string[]; newLogDate?: string }, baseVersion: number) =>
        MoveDailyLogCommand.enqueue({ dailyLogId, baseVersion, ...change, revisedAtUtc: '2026-11-01T10:00:00.000Z' });
    const count = (dailyLogId: string, change: Pick<CorrectLabourAssignmentPayload, 'quantity' | 'durationHours'>, seenVersion: number) =>
        CorrectLabourAssignmentCommand.enqueue({
            labourAssignmentId: ASSIGNMENT, dailyLogId, farmId: FARM, ...change, seen: { workerCount: 4, durationHours: 8 },
            correctedAtUtc: '2026-11-01T10:00:00.000Z',
        }, seenVersion);

    it.each<[string, { newPlotIds?: string[]; newLogDate?: string }, boolean]>([
        ['a day-only move does not release a refused plot move', { newLogDate: '2026-10-29' }, false],
        ['a later plot move does', { newPlotIds: [CANE] }, true],
    ])('%s', async (_what, later, released) => {
        const { log } = await synced();
        await move(log.id, { newPlotIds: [CANE] }, 1);
        await move(log.id, later, 2);
        await confirmNoVersion(log.id);
        server.refuseOnce.set(SyncMutationName.MoveDailyLog, 'ShramSafal.LogMoveAttendance.Conflict');

        await cycle();

        expect(server.batches.flat()).toContain('move>CANE refused LogMoveAttendance');
        expect(server.batches.flat().includes('confirm')).toBe(released);
    });

    it.each<[string, Pick<CorrectLabourAssignmentPayload, 'quantity' | 'durationHours'>, boolean]>([
        ['an hours-only correction does not release a refused headcount', { durationHours: 6 }, false],
        ['a later headcount does', { quantity: { workerCount: 6 } }, true],
    ])('%s', async (_what, later, released) => {
        const { log } = await synced();
        await count(log.id, { quantity: { workerCount: 5 } }, 1);
        await count(log.id, later, 2);
        await confirmNoVersion(log.id);
        server.refuseOnce.set(SyncMutationName.CorrectLabourAssignment, 'ShramSafal.LabourCorrection.Conflict');

        await cycle();

        expect(server.batches.flat()).toContain('count refused LabourCorrection');
        expect(server.batches.flat().includes('confirm')).toBe(released);
    });
});
