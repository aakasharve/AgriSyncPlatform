// @vitest-environment jsdom
/**
 * register G58 / G65 (B2) - a record of labour alone whose plot is not decided says so on the server too: where the labour was
 * said to be travels beside the content buckets (`content.labourPlace`), with his later answer, and comes back on a pull.
 *
 * Real voice factory, real edit path, outbox, "not sent" page, BackgroundSyncWorker and pull reconciler over fake-indexeddb;
 * only the network boundary is mocked.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({ pushBatchMock: vi.fn(), pullChangesMock: vi.fn() }));

vi.mock('../../../../infrastructure/api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../../../infrastructure/api/AgriSyncClient')>('../../../../infrastructure/api/AgriSyncClient');
    return { ...actual, agriSyncClient: { pushSyncBatch: pushBatchMock, pullSyncChanges: pullChangesMock } };
});
vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'test-user', accessToken: 'test', expiresAtUtc: '2099-01-01T00:00:00Z' }),
    getSessionUserId: () => 'test-user',
}));
vi.mock('../../../../infrastructure/sync/AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { updateLog } from '../../../../application/usecases/UpdateLog';
import { G1, ON_G1, PROFILE, mixedNote, save } from '../../../../domain/logs/__tests__/openPlaceFixtures';
import { isOpenPlaceLog, placeAnsweredUpdates, withLabourPlace, type PlaceMarks } from '../../../../domain/logs/openPlace';
import type { DailyLogDto, SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../../infrastructure/storage/DexieLogsRepository';
import { FARM, cycle, network, phoneLog, rows, server, serve, startAfresh } from '../../../../infrastructure/sync/__tests__/recordOrderHarness';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog } from '../../../../types';
import { ConflictResolutionService } from '../../../sync/conflict/ConflictResolutionService';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import { logContentFor } from '../logContentPayload';

const WORKER = 'f0000000-0000-4000-8000-0000000000cc';
const OPEN = { placeKind: 'otherPlace', targetPlotName: 'ऊस प्लॉट', placeAnchor: [G1] };

/** चार जण होते, said to be at the sugarcane while द्राक्ष 1 was on screen: one record of labour alone, its plot not decided. */
function labourAlone(): DailyLog {
    const logs = save(mixedNote({
        cropActivities: [], irrigation: [], inputs: [],
        labour: [{ id: 'lab-1', type: 'HIRED', count: 4, sourceText: 'चार जण होते', provenanceVerified: true, placeSaid: 'उसाला', placeKind: 'otherPlace', targetPlotName: 'ऊस प्लॉट' }],
    }), ON_G1);
    const log = logs.find(isOpenPlaceLog)!;
    return { ...log, contentVersion: 1, meta: { ...log.meta, farmId: FARM }, labour: log.labour.map(line => ({ ...line, labourAssignmentId: WORKER })) } as DailyLog;
}

const documentOf = (log: DailyLog) => {
    const outcome = logContentFor(log, { evenIfEmpty: true });
    if (outcome.kind !== 'content') throw new Error(outcome.kind);
    return outcome.content as Record<string, unknown>;
};

async function onThePhone(held: DailyLog = labourAlone()) {
    const log = held;
    await getDatabase().logs.put({ id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: 'owner', isDeleted: 0 });
    server.records.set(log.id, { version: 1, plots: [G1], anchor: [G1], answered: false, splitStands: false, status: 'Draft' });
    return log;
}

/** "It was this plot", through the one edit path. */
const answer = async (log: DailyLog) =>
    updateLog({ logId: log.id, updatedData: placeAnsweredUpdates(await phoneLog(log.id)), actorId: 'owner', reason: 'ठिकाण' }, DexieLogsRepository.getInstance(), PROFILE);

const pulled = (id: string, labourPlace: unknown): DailyLogDto => ({
    id, farmId: FARM, plotId: G1, cropCycleId: 'cycle-g', operatorUserId: 'test-user', logDate: '2026-10-26', plotIds: [G1],
    createdAtUtc: '2026-10-26T05:00:00.000Z', modifiedAtUtc: '2026-10-29T05:00:01.000Z', tasks: [], verificationEvents: [], contentVersion: 2,
    content: { version: 2, document: { schema: 1, ...(labourPlace !== undefined && { labourPlace }) } },
    labour: [{
        labourAssignmentId: WORKER, dailyLogId: id, engagementType: 'Hired', workerCount: 4, maleCount: null, femaleCount: null,
        wagePerPerson: null, contractUnit: null, contractQuantity: null, totalCost: null, durationHours: 8, timeBasis: 'Assumed', shift: null,
        task: null, notes: null, workerNames: [], createdAtUtc: '2026-10-26T05:00:00.000Z', linkedActivityId: null, attributedOperators: [],
    }],
} as unknown as DailyLogDto);

async function pull(dto: DailyLogDto) {
    await reconcileLogs(getDatabase(), { dailyLogs: [dto] } as unknown as SyncPullResponse, new Map(), new Set(), '2026-11-01T12:00:00.000Z', true);
    return phoneLog(dto.id);
}

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    serve(pushBatchMock);
    pullChangesMock.mockReset();
    pullChangesMock.mockResolvedValue({
        serverTimeUtc: '2026-11-01T12:00:00.000Z', nextCursorUtc: '2026-11-01T12:00:00.000Z', farms: [], plots: [], cropCycles: [],
        dailyLogs: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    });
});

describe('B2 - content.labourPlace is sent', () => {
    it('a record of labour alone says where its labour was said to be, in the contract\'s shape and with no words of his', () => {
        expect(documentOf(labourAlone()).labourPlace).toEqual(OPEN);
    });

    it('labour on the chosen plot, or with no place reading, sends no mark', () => {
        for (const placeKind of ['chosen', undefined]) {
            const [log] = save(mixedNote({ cropActivities: [], irrigation: [], inputs: [], labour: [{ id: 'lab-1', type: 'HIRED', count: 4, ...(placeKind && { placeKind }) }] }), ON_G1);
            expect(Object.keys(documentOf(log))).not.toContain('labourPlace');
        }
    });

    it('his "it was this plot" is queued as a record version that says so, and is not called unsent', async () => {
        const log = await onThePhone();

        const result = await answer(log);

        expect(result).toMatchObject({ success: true, contentRevisionQueued: true, hasUnsentChanges: false });
        const [revision] = await rows(SyncMutationName.ReviseLogContent);
        expect((revision.payload as { content: Record<string, unknown> }).content.labourPlace).toEqual({ ...OPEN, placeAnswered: true });
        expect(isOpenPlaceLog(await phoneLog(log.id))).toBe(false);
    });

    it('that answer refused and removed, offline: the record reads "not decided" again', async () => {
        const log = await onThePhone();
        await answer(log);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        network.online = false;
        const [revision] = await rows(SyncMutationName.ReviseLogContent);
        expect(revision.status).toBe('REJECTED_USER_REVIEW');

        await ConflictResolutionService.discard(revision.clientRequestId);

        const kept = await phoneLog(log.id);
        expect(isOpenPlaceLog(kept)).toBe(true);
        expect(kept.labour[0]).toMatchObject({ placeSaid: 'उसाला', count: 4 });
        expect(kept.discardedEditStillShown).toBeUndefined();
    });
});

describe('B2 - content.labourPlace is read', () => {
    it('another phone: the engagement rows carry no place words, the record\'s mark makes it "not decided"', async () => {
        const id = 'f0000000-0000-4000-8000-0000000000f7';

        const log = await pull(pulled(id, OPEN));

        expect(log.labour[0]).toMatchObject({ ...OPEN, count: 4 });
        expect(isOpenPlaceLog(log)).toBe(true);
    });

    it('answered on the server: decided here too, and this phone keeps his place word', async () => {
        const mine = await onThePhone();

        const log = await pull(pulled(mine.id, { ...OPEN, placeAnswered: true }));

        expect(log.labour[0]).toMatchObject({ placeAnswered: true, placeSaid: 'उसाला' });
        expect(isOpenPlaceLog(log)).toBe(false);
    });

    it('a server that states no mark leaves this phone\'s own marks as they are; a mark it cannot read is ignored', async () => {
        const mine = await onThePhone();
        expect(isOpenPlaceLog(await pull(pulled(mine.id, undefined)))).toBe(true);
        expect(isOpenPlaceLog(await pull(pulled(mine.id, { placeKind: 'chosen', placeAnchor: [G1], placeAnswered: true })))).toBe(true);
    });
});

// ---- fix round 1: the record's one mark is never a line's own reading ---------------------------------------------------

const CREW_2 = 'f0000000-0000-4000-8000-0000000000cd';
const OWN_1 = { placeSaid: 'उसाला', placeKind: 'otherPlace', targetPlotName: 'ऊस प्लॉट', placeAnchor: [G1] };
const OWN_2 = { placeSaid: 'हळदीला', placeKind: 'otherPlace', targetPlotName: 'हळद प्लॉट', placeAnchor: [G1] };

/** Two crews of one record, each said to be at a DIFFERENT other plot, as a phone holds them. */
function twoCrews(): DailyLog {
    const log = labourAlone();
    const [first] = log.labour;
    return { ...log, labour: [{ ...first, ...OWN_1 }, { ...first, id: 'lab-2', labourAssignmentId: CREW_2, ...OWN_2 }] } as DailyLog;
}

/** Each labour line's own place marks, as the record holds them. */
const marksOf = (log: DailyLog) => log.labour.map(line => line as unknown as PlaceMarks & { targetPlotName?: string });

/** The server's two engagement rows of the same record: no place words on either. */
function pulledTwo(id: string, labourPlace: unknown): DailyLogDto {
    const dto = pulled(id, labourPlace);
    const [first] = (dto as unknown as { labour: Array<Record<string, unknown>> }).labour;
    return { ...dto, labour: [first, { ...first, labourAssignmentId: CREW_2 }] } as unknown as DailyLogDto;
}

describe('B2 - the record\'s one mark never replaces a line\'s own plot name or reading', () => {
    it('only a line with no plot name and no reading of its own takes the mark', () => {
        const lines = [{ id: 'own-name', targetPlotName: 'हळद प्लॉट' }, { id: 'chosen', placeKind: 'chosen' }, { id: 'open', ...OWN_2 }, { id: 'bare' }];

        const out = withLabourPlace(lines, OPEN);

        expect(out.slice(0, 3)).toEqual(lines.slice(0, 3));
        expect(out[3]).toEqual({ id: 'bare', ...OPEN });
    });

    it('a pull with the record\'s mark leaves each crew on the plot he said for it', async () => {
        const mine = await onThePhone(twoCrews());

        const log = await pull(pulledTwo(mine.id, OPEN));

        expect(marksOf(log).map(line => line.targetPlotName)).toEqual(['ऊस प्लॉट', 'हळद प्लॉट']);
        expect(marksOf(log).map(line => line.placeSaid)).toEqual(['उसाला', 'हळदीला']);
        expect(isOpenPlaceLog(log)).toBe(true);
    });

    it('answered on the server: both crews are answered here, each keeping its own plot name and word', async () => {
        const mine = await onThePhone(twoCrews());

        const log = await pull(pulledTwo(mine.id, { ...OPEN, placeAnswered: true }));

        expect(marksOf(log).map(line => line.targetPlotName)).toEqual(['ऊस प्लॉट', 'हळद प्लॉट']);
        expect(marksOf(log).map(line => line.placeAnswered)).toEqual([true, true]);
        expect(marksOf(log).map(line => line.placeSaid)).toEqual(['उसाला', 'हळदीला']);
        expect(isOpenPlaceLog(log)).toBe(false);
    });

    it('his answer refused and removed puts each crew back on its own plot name, not the record\'s one mark', async () => {
        const log = await onThePhone(twoCrews());
        await answer(log);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        network.online = false;
        const [revision] = await rows(SyncMutationName.ReviseLogContent);
        expect(revision.status).toBe('REJECTED_USER_REVIEW');
        expect(marksOf(await phoneLog(log.id)).map(line => line.placeAnswered)).toEqual([true, true]);

        await ConflictResolutionService.discard(revision.clientRequestId);

        const kept = await phoneLog(log.id);
        expect(marksOf(kept).map(line => [line.placeSaid, line.targetPlotName, line.placeAnswered])).toEqual([['उसाला', 'ऊस प्लॉट', undefined], ['हळदीला', 'हळद प्लॉट', undefined]]);
        expect(isOpenPlaceLog(kept)).toBe(true);
    });
});
