// @vitest-environment jsdom
/**
 * register G60, review fix round 3 (F5) - a discarded edit does not stay shown as the record, even when the server's copy
 * states no details to put in its place; his own words are not lost; where nothing can be put back the record says so and
 * no confirm of it is sent.
 *
 * Real edit path, outbox, "not sent" page, BackgroundSyncWorker AND pull reconciler over fake-indexeddb; only the network
 * boundary is mocked (`recordOrderHarness.ts` judges as the server does).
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

import { ON_G1 } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { readRefusedChange, refusalLines } from '../../../features/logs/components/correction/refusedRevision';
import { ConflictResolutionService } from '../../../features/sync/conflict/ConflictResolutionService';
import type { DailyLog } from '../../../types';
import { getDatabase } from '../../storage/DexieDatabase';
import type { QueueRowWithFacts } from '../queueRowFacts';
import { SyncMutationName } from '../SyncMutationCatalog';
import { FARM, changeWork, confirmSeen, cycle, network, phoneLog, rows, server, serve, startAfresh, synced } from './recordOrderHarness';

const AT = '2026-11-01T12:00:00.000Z';
let record = '';
/** What the server states of the record's details; `undefined` = its copy has no content document. */
let stated: { document: Record<string, unknown> } | undefined;
let statedAt = '2026-10-29T05:00:01.000Z';

const asTheServerHoldsIt = (id: string) => {
    const held = server.records.get(id)!;
    return {
        id, farmId: FARM, plotId: held.plots[0], cropCycleId: 'cycle-g', operatorUserId: 'test-user', logDate: '2026-11-01',
        createdAtUtc: '2026-10-29T05:00:00.000Z', modifiedAtUtc: statedAt, scope: 'Plot', plotIds: held.plots,
        contentVersion: held.version, tasks: [], verificationEvents: [], ...(stated && { content: stated }),
    };
};

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    serve(pushBatchMock);
    record = '';
    stated = undefined;
    statedAt = '2026-10-29T05:00:01.000Z';
    pullChangesMock.mockReset();
    pullChangesMock.mockImplementation(async (since: string) => ({
        serverTimeUtc: AT, nextCursorUtc: AT,
        farms: [], plots: [], cropCycles: [], dailyLogs: record && (since === '0' || stated) ? [asTheServerHoldsIt(record)] : [],
        attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    }));
});

const productOf = (log: DailyLog) => (log.inputs ?? [])[0]?.productName;
const edits = async () => (await rows(SyncMutationName.ReviseLogContent) as QueueRowWithFacts[]).sort((a, b) => (a.id as number) - (b.id as number));
const refuseNow = async (row: QueueRowWithFacts) => {
    await getDatabase().mutationQueue.update(row.id as number, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.LogContent.Conflict' });
};
const lastConfirm = async () => (await rows(SyncMutationName.VerifyLogV2)).sort((a, b) => (a.id as number) - (b.id as number)).at(-1)!;

/** A record this phone made (product "Solomon"), then an edit of it that the server refused. */
async function refusedEdit() {
    const { log } = await synced(ON_G1);
    record = log.id;
    const original = await phoneLog(log.id);
    await changeWork(log);
    server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
    await cycle();
    network.online = false;
    server.batches.length = 0;
    expect(productOf(await phoneLog(log.id))).toBe('Confidor');
    return { log, original };
}

describe('F5 - a discarded edit is not shown as the record', () => {
    it('the earlier version is put back at once, his words with it, and stays after the server\'s silent copy', async () => {
        const { log, original } = await refusedEdit();

        await ConflictResolutionService.discard((await edits())[0].clientRequestId);

        const back = await phoneLog(log.id);
        expect(productOf(back)).toBe('Solomon');
        expect(back.fullTranscript).toBe(original.fullTranscript);
        expect(back.discardedEditStillShown).toBeUndefined();
        // Nothing is left "only on this phone", so the बदला screen and the result screen say nothing of it.
        expect(await readRefusedChange(log.id)).toBeNull();

        await cycle();
        const read = await phoneLog(log.id);
        expect(productOf(read)).toBe('Solomon');
        expect(read.fullTranscript).toBe(original.fullTranscript);

        await confirmSeen(log.id);
        await cycle();
        expect(server.batches).toEqual([['confirm']]);
    });

    it('two refused edits: discarding the first keeps what the second says; discarding that too brings back the original', async () => {
        const { log } = await synced(ON_G1);
        record = log.id;
        await changeWork(log, 'Confidor');
        await changeWork(log, 'Movento');
        for (const row of await edits()) if (row.status !== 'APPLIED') await refuseNow(row);
        const [first, second] = (await edits()).filter(row => row.status !== 'APPLIED');

        await ConflictResolutionService.discard(first.clientRequestId);
        expect(productOf(await phoneLog(log.id))).toBe('Movento');

        await ConflictResolutionService.discard(second.clientRequestId);
        expect(productOf(await phoneLog(log.id))).toBe('Solomon');
    });

    it('nothing to put back (an edit queued by the build before): the record says so and no confirm of it is sent, until the server states it', async () => {
        const { log, original } = await refusedEdit();
        const [edit] = await edits();
        await getDatabase().mutationQueue.where('id').equals(edit.id as number).modify((row: QueueRowWithFacts) => { delete row.beforeEdit; });

        await ConflictResolutionService.discard(edit.clientRequestId);
        await cycle();

        const shown = await phoneLog(log.id);
        expect(shown.discardedEditStillShown).toBe(true);
        expect(shown.fullTranscript).toBe(original.fullTranscript);
        // The record's own screens say what it still shows.
        const note = await readRefusedChange(log.id);
        expect(note).toMatchObject({ kind: 'revision', reason: 'removedStillShown' });
        expect(refusalLines(note!, 'mr')).toEqual(['तुम्ही काढून टाकलेला बदल या नोंदीत अजून दिसतो. आधीची माहिती परत ठेवता आली नाही, म्हणून या नोंदीची मंजुरी / शंका पाठवली जात नाही.']);
        expect(refusalLines(note!, 'en')).toEqual(['A change you removed still shows in this entry. The earlier version could not be put back, so approval or doubt of this entry is not sent.']);

        network.online = false;
        await confirmSeen(log.id);
        const parked = await lastConfirm();
        expect(parked).toMatchObject({ status: 'REJECTED_USER_REVIEW', errorCode: 'DEPENDENCY_CHANGE_NOT_TAKEN' });
        const card = (await ConflictResolutionService.list('mr')).find(c => c.mutationId === parked.clientRequestId);
        expect(card).toMatchObject({
            closedByRule: true,
            hint: 'तुम्ही काढून टाकलेला बदल या नोंदीत अजून दिसतो. आधीची माहिती परत ठेवता आली नाही, म्हणून या नोंदीची मंजुरी / शंका पाठवली जात नाही.',
        });
        await cycle();
        expect(server.batches).toEqual([]);

        stated = { document: { inputs: original.inputs, fullTranscript: original.fullTranscript } };
        statedAt = '2026-10-29T06:00:00.000Z';
        await cycle();
        const now = await phoneLog(log.id);
        expect(now.discardedEditStillShown).toBeUndefined();
        expect(productOf(now)).toBe('Solomon');
        expect(await readRefusedChange(log.id)).toBeNull();

        network.online = false;
        await confirmSeen(log.id);
        await cycle();
        expect(server.batches).toEqual([['confirm']]);
    });
});
