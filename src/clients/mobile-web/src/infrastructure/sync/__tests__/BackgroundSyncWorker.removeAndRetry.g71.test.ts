// @vitest-environment jsdom
/**
 * register G71 - what removing a refused edit and "send again" may leave behind.
 *
 *  A1 - nothing shows as approved on the phone's own say-so: not after a removed edit, not after an unsent move or worker
 *       count; the server's own copy is what brings an approval back.
 *  A2 - "send again" on one half of a two-part doubt sends both; a half kept back only for the other never names an
 *       "earlier change".
 *  A6 - removing is one write: an app closed half way leaves the row to be removed again.
 *
 * Real edit path, move, outbox, "not sent" page, BackgroundSyncWorker AND pull reconciler over fake-indexeddb; only the
 * network boundary is mocked (`recordOrderHarness.ts` judges as the server does).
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
// Pass-through wrappers: a test makes one of them throw once, as code that is not a database write could (register G71, A6).
vi.mock('../../../application/usecases/editSnapshot', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../application/usecases/editSnapshot')>();
    return { ...actual, putBack: vi.fn(actual.putBack) };
});
vi.mock('../../../features/sync/pull/logsRebuildMarker', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../features/sync/pull/logsRebuildMarker')>();
    return { ...actual, recordIdsOf: vi.fn(actual.recordIdsOf) };
});
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { updateLog } from '../../../application/usecases/UpdateLog';
import { ON_G1, PROFILE } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { enqueueVerificationSteps } from '../../../features/labour/components/reviewSend';
import { queueSavedEntryMove } from '../../../features/logs/components/correction/correctionCapabilities';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import { readUnsentDecisions } from '../../../features/sync/conflict/unsentDecisions';
import { LOGS_REBUILD_MARKER_KEY, readOwedReReads, recordIdsOf } from '../../../features/sync/pull/logsRebuildMarker';
import { putBack } from '../../../application/usecases/editSnapshot';
import { LogVerificationStatus, type DailyLog } from '../../../types';
import { getDatabase } from '../../storage/DexieDatabase';
import { DexieLogsRepository } from '../../storage/DexieLogsRepository';
import { backgroundSyncWorker } from '../BackgroundSyncWorker';
import type { QueueRowWithFacts } from '../queueRowFacts';
import { MAX_AUTO_RETRY_COUNT } from '../retryCap';
import { SyncMutationName } from '../SyncMutationCatalog';
import { FARM, OWNER, changeWork, cycle, deps, network, phoneLog, rows, server, serve, startAfresh, synced } from './recordOrderHarness';

const AT = '2026-11-01T12:00:00.000Z';
const WORKER = 'f0000000-0000-4000-8000-0000000000cc';
let record = '';

const asTheServerHoldsIt = (id: string) => {
    const held = server.records.get(id)!;
    return {
        id, farmId: FARM, plotId: held.plots[0], cropCycleId: 'cycle-g', operatorUserId: 'test-user', logDate: '2026-10-26',
        createdAtUtc: '2026-10-26T05:00:00.000Z', modifiedAtUtc: '2026-10-29T05:00:01.000Z', scope: 'Plot', plotIds: held.plots,
        contentVersion: held.version, tasks: [], lastVerificationStatus: held.status,
        verificationEvents: [{ id: 'f0000000-0000-4000-8000-0000000000ee', status: held.status, verifiedByUserId: OWNER, occurredAtUtc: AT }],
    };
};

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    serve(pushBatchMock);
    record = '';
    pullChangesMock.mockReset();
    // The whole records come down only when the phone asks from the beginning (a re-read).
    pullChangesMock.mockImplementation(async (since: string) => ({
        serverTimeUtc: AT, nextCursorUtc: AT,
        farms: [], plots: [], cropCycles: [], dailyLogs: record && since === '0' ? [asTheServerHoldsIt(record)] : [],
        attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    }));
});

const APPROVED_LOOKING = [LogVerificationStatus.APPROVED, LogVerificationStatus.AUTO_APPROVED, LogVerificationStatus.VERIFIED, LogVerificationStatus.CONFIRMED];
const productOf = (log: DailyLog) => (log.inputs ?? [])[0]?.productName;
const edits = async () => (await rows(SyncMutationName.ReviseLogContent) as QueueRowWithFacts[]).sort((a, b) => (a.id as number) - (b.id as number));
const doubtRows = async () => (await rows(SyncMutationName.VerifyLog) as QueueRowWithFacts[]).sort((a, b) => (a.id as number) - (b.id as number));

async function shownStanding(id: string) {
    const row = (await getDatabase().logs.get(id))!;
    return { log: row.log.verification?.status, column: row.verificationStatus };
}
async function expectNotShownApproved(id: string) {
    const shown = await shownStanding(id);
    expect(APPROVED_LOOKING).not.toContain(shown.log);
    expect(shown.column).toBe(shown.log);
    expect((await phoneLog(id)).verification?.verifiedByOperatorId).toBeUndefined();
}

/** A record of this phone, on the server, that both show as confirmed, with one worker line. */
async function confirmed(status: LogVerificationStatus = LogVerificationStatus.VERIFIED) {
    const { log } = await synced(ON_G1);
    record = log.id;
    const row = (await getDatabase().logs.get(log.id))!;
    const kept: DailyLog = {
        ...row.log,
        labour: [{ id: 'lab-g71', labourAssignmentId: WORKER, type: 'HIRED', count: 4 } as never],
        verification: { status, required: true, verifiedByOperatorId: OWNER, verifiedAtISO: AT },
    };
    await getDatabase().logs.put({ ...row, log: kept, verificationStatus: status });
    // A worker count is queued only for a record whose farm this phone knows: from its plot.
    await getDatabase().plots.put({ id: ON_G1.selectedPlotIds[0], payload: { id: ON_G1.selectedPlotIds[0], farmId: FARM } } as never);
    server.records.get(log.id)!.status = 'Verified';
    return kept;
}

async function countWorkers(id: string, count: number) {
    const now = await phoneLog(id);
    const result = await updateLog(
        { logId: id, updatedData: { labour: (now.labour ?? []).map(line => ({ ...line, count })) }, actorId: 'owner', reason: 'चूक' },
        DexieLogsRepository.getInstance(), PROFILE);
    if (!result.success) throw new Error(result.error);
}

/** An edit of a confirmed record that the server refused (and so still holds its approval). */
async function refusedEditOfConfirmed(status?: LogVerificationStatus) {
    const log = await confirmed(status);
    await changeWork(log);
    server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
    await cycle();
    network.online = false;
    server.batches.length = 0;
    const [edit] = await edits();
    expect(edit.status).toBe('REJECTED_USER_REVIEW');
    return { log, edit };
}

describe('G71 A1 - no approval on this phone\'s own say-so', () => {
    for (const status of [LogVerificationStatus.APPROVED, LogVerificationStatus.VERIFIED, LogVerificationStatus.CONFIRMED]) {
        it(`a removed edit of a ${status} record: not shown as approved until the server's copy says so`, async () => {
            const { log, edit } = await refusedEditOfConfirmed(status);

            await ConflictResolutionService.discard(edit.clientRequestId);

            expect(productOf(await phoneLog(log.id))).toBe('Solomon');
            await expectNotShownApproved(log.id);

            await cycle();
            expect((await shownStanding(log.id)).log).toBe(LogVerificationStatus.VERIFIED);
        });
    }

    it('a later unsent worker count: removing the refused edit does not bring the approval back; the server re-opens it', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        await countWorkers(log.id, 6);

        await ConflictResolutionService.discard(edit.clientRequestId);

        expect((await phoneLog(log.id)).labour?.[0].count).toBe(6);
        await expectNotShownApproved(log.id);

        // The server re-opens the record when the count arrives (`CorrectLabourHandler`), and its copy says so.
        server.records.get(log.id)!.status = 'Draft';
        await cycle();
        expect(server.batches).toEqual([['count']]);
        const after = await shownStanding(log.id);
        expect(APPROVED_LOOKING).not.toContain(after.log);
        expect(after.column).toBe(after.log);
    });

    it('a later unsent move: the same', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        await queueSavedEntryMove(await phoneLog(log.id), { dateKey: '2026-10-24' }, deps);

        await ConflictResolutionService.discard(edit.clientRequestId);

        expect((await phoneLog(log.id)).date).toBe('2026-10-24');
        await expectNotShownApproved(log.id);
    });

    it('an approval kept beside an edit by an older build is not put back either', async () => {
        const { log, edit } = await refusedEditOfConfirmed(LogVerificationStatus.APPROVED);
        await getDatabase().mutationQueue.where('id').equals(edit.id as number).modify((row: QueueRowWithFacts) => {
            row.beforeEdit = { ...row.beforeEdit, verification: { status: 'APPROVED', required: false, verifiedByOperatorId: OWNER } };
        });

        await ConflictResolutionService.discard(edit.clientRequestId);

        await expectNotShownApproved(log.id);
    });

    it('nothing to put back, and the older build had left it confirmed: it is not shown as confirmed', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        const row = (await getDatabase().logs.get(log.id))!;
        await getDatabase().logs.put({ ...row, log: { ...row.log, verification: { status: LogVerificationStatus.VERIFIED, required: true, verifiedByOperatorId: OWNER } }, verificationStatus: LogVerificationStatus.VERIFIED });
        await getDatabase().mutationQueue.where('id').equals(edit.id as number).modify((queued: QueueRowWithFacts) => { delete queued.beforeEdit; });

        await ConflictResolutionService.discard(edit.clientRequestId);

        expect((await phoneLog(log.id)).discardedEditStillShown).toBe(true);
        await expectNotShownApproved(log.id);
    });

    // The server re-opens a record that stands confirmed OR verified for a changed day, plot, person or detail (`GetNextStatusForEdit`).
    for (const status of [LogVerificationStatus.VERIFIED, LogVerificationStatus.CONFIRMED]) {
        it(`a ${status} record moved or re-counted offline is not shown as confirmed before that is sent`, async () => {
            const moved = await confirmed(status);
            await queueSavedEntryMove(await phoneLog(moved.id), { dateKey: '2026-10-24' }, deps);
            await expectNotShownApproved(moved.id);

            const counted = await confirmed(status);
            await countWorkers(counted.id, 7);
            await expectNotShownApproved(counted.id);
        });

        it(`a ${status} record whose details are edited offline goes back to a draft, as the server re-opens it`, async () => {
            const log = await confirmed(status);
            await changeWork(log);

            await expectNotShownApproved(log.id);
            expect((await shownStanding(log.id)).log).toBe(LogVerificationStatus.DRAFT);
            expect(productOf(await phoneLog(log.id))).not.toBe('Solomon');
        });

        it(`a ${status} record saved with nothing changed stays as it was`, async () => {
            const log = await confirmed(status);
            const result = await updateLog({ logId: log.id, updatedData: {}, actorId: 'owner', reason: 'x' }, DexieLogsRepository.getInstance(), PROFILE);
            expect(result.success).toBe(true);
            expect((await shownStanding(log.id)).log).toBe(status);
            expect(await edits()).toHaveLength(0);
        });
    }

    it('a CONFIRMED record: removing its refused edit does not bring the confirmation back, even when a pulled copy had left it confirmed', async () => {
        const { log, edit } = await refusedEditOfConfirmed(LogVerificationStatus.CONFIRMED);
        const row = (await getDatabase().logs.get(log.id))!;
        await getDatabase().logs.put({ ...row, log: { ...row.log, verification: { status: LogVerificationStatus.CONFIRMED, required: true, verifiedByOperatorId: OWNER } }, verificationStatus: LogVerificationStatus.CONFIRMED });

        await ConflictResolutionService.discard(edit.clientRequestId);

        await expectNotShownApproved(log.id);
        expect((await shownStanding(log.id)).log).toBe(LogVerificationStatus.DRAFT);
    });
});

describe('G71 A6 - removing a refused edit is one write', () => {
    it('the app closed half way: after it opens again the edit is still on the "not sent" page, and removing it works', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        const before = await phoneLog(log.id);
        const closes = vi.spyOn(getDatabase().appMeta, 'delete').mockImplementationOnce(() => { throw new Error('app closed'); });

        await expect(ConflictResolutionService.discard(edit.clientRequestId)).rejects.toThrow('app closed');
        closes.mockRestore();
        getDatabase().close();
        await getDatabase().open();

        const [still] = await edits();
        expect(still.status).toBe('REJECTED_USER_REVIEW');
        expect(still.takenBack).toBeUndefined();
        expect(await phoneLog(log.id)).toEqual(before);
        expect(await readOwedReReads(getDatabase())).not.toContain(log.id);
        expect((await ConflictResolutionService.list('mr')).map(card => card.mutationId)).toContain(edit.clientRequestId);

        await ConflictResolutionService.discard(edit.clientRequestId);

        const [removed] = await edits();
        expect(removed).toMatchObject({ status: 'REJECTED_DROPPED', takenBack: true });
        expect(productOf(await phoneLog(log.id))).toBe('Solomon');
        expect(await readOwedReReads(getDatabase())).toContain(log.id);
    });

    it('taking the edit back cannot be worked out (a throw that is no database write): the change is still removed, the record says it may still show it, never as approved', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        vi.mocked(putBack).mockImplementationOnce(() => { throw new Error('cannot put back'); });

        try {
            await expect(ConflictResolutionService.discard(edit.clientRequestId)).resolves.toBeUndefined();
        } finally {
            vi.mocked(putBack).mockReset();
        }

        const [removed] = await edits();
        expect(removed).toMatchObject({ status: 'REJECTED_DROPPED', takenBack: false });
        expect((await ConflictResolutionService.list('mr')).map(card => card.mutationId)).not.toContain(edit.clientRequestId);
        expect((await phoneLog(log.id)).discardedEditStillShown).toBe(true);
        await expectNotShownApproved(log.id);
        expect(await readOwedReReads(getDatabase())).toContain(log.id);
        // The same row removed again (a second tap) changes nothing and does not fail.
        await expect(ConflictResolutionService.discard(edit.clientRequestId)).resolves.toBeUndefined();
    });

    it('the record of the change cannot be named (a throw that is no database write): it is still removed, and every record is asked for again', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        const at = '2026-11-01T12:00:00.000Z';
        await getDatabase().appMeta.put({ key: LOGS_REBUILD_MARKER_KEY, value: { rebuiltAtUtc: at }, updatedAt: at });
        vi.mocked(recordIdsOf).mockImplementationOnce(() => { throw new Error('unreadable payload'); });

        try {
            await expect(ConflictResolutionService.discard(edit.clientRequestId)).resolves.toBeUndefined();
        } finally {
            vi.mocked(recordIdsOf).mockReset();
        }

        const [removed] = await edits();
        expect(removed.status).toBe('REJECTED_DROPPED');
        expect(await getDatabase().appMeta.get(LOGS_REBUILD_MARKER_KEY)).toBeUndefined();
        expect(await readOwedReReads(getDatabase())).not.toContain(log.id);
        expect(productOf(await phoneLog(log.id))).toBe('Solomon');
    });

    it('a database write that fails still undoes the whole removal (only code that writes nothing is forgiven)', async () => {
        const { log, edit } = await refusedEditOfConfirmed();
        const before = await phoneLog(log.id);
        const fails = vi.spyOn(getDatabase().auditEvents, 'add').mockImplementationOnce(() => { throw new Error('disk full'); });

        await expect(ConflictResolutionService.discard(edit.clientRequestId)).rejects.toThrow('disk full');
        fails.mockRestore();

        const [still] = await edits();
        expect(still.status).toBe('REJECTED_USER_REVIEW');
        expect(await phoneLog(log.id)).toEqual(before);
    });
});

describe('G71 A2 - the two halves of a doubt', () => {
    async function doubted() {
        const { log } = await synced(ON_G1);
        record = log.id;
        await enqueueVerificationSteps(log.id, 'Draft', 'disputed', 'मजूर कमी होते');
        const [first, second] = await doubtRows();
        return { log, first, second };
    }
    const outOfTries = async (row: QueueRowWithFacts) => {
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount: MAX_AUTO_RETRY_COUNT });
    };

    for (const half of ['first', 'second'] as const) {
        it(`"send again" on the ${half} half sends both`, async () => {
            const pair = await doubted();
            await outOfTries(pair.first);
            await outOfTries(pair.second);
            network.online = true;

            await backgroundSyncWorker.retryFailed(pair[half].clientRequestId);

            expect(server.batches).toEqual([['verify:confirmed', 'verify:disputed']]);
            expect((await doubtRows()).map(row => row.status)).toEqual(['APPLIED', 'APPLIED']);
        });
    }

    const keptBack = async (row: QueueRowWithFacts) => {
        await getDatabase().mutationQueue.update(row.id as number, {
            status: 'REJECTED_USER_REVIEW', errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN', retryCount: 0,
        });
    };

    for (const [half, other] of [['first', 'second'], ['second', 'first']] as const) {
        it(`"Retry All": the ${half} half out of tries, the ${other} kept back - both go in one push, as one tap`, async () => {
            const pair = await doubted();
            await outOfTries(pair[half]);
            await keptBack(pair[other]);
            network.online = true;

            const result = await backgroundSyncWorker.retryAllFailed();

            expect(result.mutations).toBe(2);
            expect(server.batches).toEqual([['verify:confirmed', 'verify:disputed']]);
            expect((await doubtRows()).map(row => row.status)).toEqual(['APPLIED', 'APPLIED']);
        });
    }

    it('"Retry All": both halves out of tries, and a lone row beside them - all go, and nothing is counted twice', async () => {
        const pair = await doubted();
        await outOfTries(pair.first);
        await outOfTries(pair.second);
        network.online = true;

        const result = await backgroundSyncWorker.retryAllFailed();

        expect(result.mutations).toBe(2);
        expect(server.batches).toEqual([['verify:confirmed', 'verify:disputed']]);
        expect((await doubtRows()).map(row => row.status)).toEqual(['APPLIED', 'APPLIED']);
    });

    it('"Retry All" does not touch a kept-back row whose twin is not stuck (it has its own page)', async () => {
        const pair = await doubted();
        await keptBack(pair.second);
        network.online = true;

        const result = await backgroundSyncWorker.retryAllFailed();

        expect(result.mutations).toBe(0);
        expect(server.batches).toEqual([]);
        expect((await doubtRows()).map(row => row.status)).not.toContain('APPLIED');
    });

    it('a half kept back only because the other was refused says so, and names no earlier change', async () => {
        const { log, first, second } = await doubted();
        await getDatabase().mutationQueue.update(first.id as number, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.Forbidden' });

        await cycle();

        expect(server.batches).toEqual([]);
        const [, kept] = await doubtRows();
        expect(kept).toMatchObject({ clientRequestId: second.clientRequestId, status: 'REJECTED_USER_REVIEW', errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN' });
        const hintIn = async (language: string) => (await ConflictResolutionService.list(language)).find(card => card.mutationId === kept.clientRequestId)?.hint;
        expect(await hintIn('mr')).toBe('तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. नोंद पाहून पुन्हा सांगा.');
        expect(await hintIn('en')).toBe('Your approval or doubt did not reach the server. Look at the entry and say it again.');
        expect((await readUnsentDecisions([log.id], 'mr')).get(log.id)?.lines).toEqual(['तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. नोंद पाहून पुन्हा सांगा.']);
    });
});
