// @vitest-environment jsdom
/**
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A1b-phone) - "15 जण होती. त्यातल्या 5 जणांनी ... 10 जणांनी ...": the total
 * keeps its parts (design A0). The parts ride the record's content document (`content.labourParts`, one entry per labour row,
 * keyed by its `labourAssignmentId`), are clamped to the contract so the record is never refused over them, and come back on a
 * pull onto the same labour row.
 *
 * Real voice factory, real edit path, outbox, "not sent" page and pull reconciler over fake-indexeddb; only the network
 * boundary is mocked (the `labourPlace.g58.test.ts` harness).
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

import {
    LOG_CONTENT_ITEM_ID_MAX,
    LOG_CONTENT_LABOUR_PARTS_MAX,
    LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX,
    LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX,
    LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX,
    LogContentSchema,
} from '../../../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import { updateLog } from '../../../../application/usecases/UpdateLog';
import { LabourEventSchema } from '../../../../domain/ai/contracts/AgriLogResponseSchema';
import { G1, ON_G1, PROFILE, mixedNote, save } from '../../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLogDto, SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../../infrastructure/storage/DexieLogsRepository';
import { FARM, cycle, network, phoneLog, rows, server, serve, startAfresh } from '../../../../infrastructure/sync/__tests__/recordOrderHarness';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog, LabourEvent } from '../../../../types';
import { ConflictResolutionService } from '../../../sync/conflict/ConflictResolutionService';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import { logContentFor } from '../logContentPayload';

const TOTAL = 'f0000000-0000-4000-8000-0000000000c1';
const OTHER = 'f0000000-0000-4000-8000-0000000000c2';
const SAID = '15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. दोन जण औषध फवारायला होते.';
const PARTS = [
    { id: 'part_1', count: 5, sourceText: 'त्यातल्या 5 जणांनी नाती लावून घेतली' },
    { id: 'part_2', count: 10, activity: 'सरी काढणे', sourceText: '10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं' },
];

/** The 10:08 note as the sorting answers it (A1a): a row of 15 with its two parts, and a second crew with none. */
function tenOhEight(): DailyLog {
    const [log] = save(mixedNote({
        fullTranscript: SAID, cropActivities: [], inputs: [],
        irrigation: [{ id: 'w-1', sourceText: 'त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं', provenanceVerified: true }],
        labour: [
            { id: 'lab-1', type: 'HIRED', count: 15, sourceText: '15 जण होती', provenanceVerified: true, parts: PARTS },
            { id: 'lab-2', type: 'HIRED', count: 2, sourceText: 'दोन जण औषध फवारायला होते', provenanceVerified: true },
        ],
    }), ON_G1);
    const ids = [TOTAL, OTHER];
    return {
        ...log, contentVersion: 1, meta: { ...log.meta, farmId: FARM },
        labour: log.labour.map((line, i) => ({ ...line, labourAssignmentId: ids[i] })),
    } as DailyLog;
}

/** The same record with these labour rows instead (each keeps the assignment id it is given; any shape, as a stored row may be). */
const withRows = (labour: Array<Record<string, unknown>>): DailyLog =>
    ({ ...tenOhEight(), labour: labour.map((line, i) => ({ id: `lab-${i + 1}`, type: 'HIRED', ...line })) } as unknown as DailyLog);

const documentOf = (log: DailyLog) => {
    const outcome = logContentFor(log, { evenIfEmpty: true });
    if (outcome.kind !== 'content') throw new Error(`${outcome.kind} ${JSON.stringify(outcome)}`);
    return outcome.content as Record<string, unknown>;
};

const partsOf = (log: DailyLog, assignment: string) => log.labour.find(line => line.labourAssignmentId === assignment)?.parts;

async function onThePhone(held: DailyLog = tenOhEight()) {
    await getDatabase().logs.put({ id: held.id, schemaVersion: 2, log: held, date: held.date, createdByOperatorId: 'owner', isDeleted: 0 });
    server.records.set(held.id, { version: 1, plots: [G1], anchor: [G1], answered: false, splitStands: false, status: 'Draft' });
    return held;
}

const edit = async (log: DailyLog, updatedData: Partial<DailyLog>) =>
    updateLog({ logId: log.id, updatedData, actorId: 'owner', reason: 'दुरुस्ती' }, DexieLogsRepository.getInstance(), PROFILE);

const withoutParts = (log: DailyLog): LabourEvent[] => log.labour.map(line => {
    const { parts: _gone, ...rest } = line as LabourEvent & { parts?: unknown };
    return rest as LabourEvent;
});

const sentContent = async (): Promise<Record<string, unknown>> => {
    const [revision] = await rows(SyncMutationName.ReviseLogContent);
    return (revision.payload as { content: Record<string, unknown> }).content;
};

const ENGAGEMENT = {
    dailyLogId: '', engagementType: 'Hired', maleCount: null, femaleCount: null, wagePerPerson: null, contractUnit: null,
    contractQuantity: null, totalCost: null, durationHours: 8, timeBasis: 'Assumed', shift: null, task: null, notes: null,
    workerNames: [], createdAtUtc: '2026-10-26T05:00:00.000Z', linkedActivityId: null, attributedOperators: [],
};

/** The server's copy of the record: two engagement rows (15 and 2) and, when given, its stored document. */
const pulled = (id: string, document?: Record<string, unknown>): DailyLogDto => ({
    id, farmId: FARM, plotId: G1, cropCycleId: 'cycle-g', operatorUserId: 'test-user', logDate: '2026-10-26', plotIds: [G1],
    createdAtUtc: '2026-10-26T05:00:00.000Z', modifiedAtUtc: '2026-10-29T05:00:01.000Z', tasks: [], verificationEvents: [], contentVersion: 2,
    ...(document && { content: { version: 2, document: { schema: 1, ...document } } }),
    labour: [
        { ...ENGAGEMENT, dailyLogId: id, labourAssignmentId: TOTAL, workerCount: 15 },
        { ...ENGAGEMENT, dailyLogId: id, labourAssignmentId: OTHER, workerCount: 2 },
    ],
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

describe('A1b-phone - the sorting answer\'s parts reach the record', () => {
    it('the phone\'s parse keeps a labour row\'s parts, with any extra key the server adds', () => {
        const parsed = LabourEventSchema.parse({ id: 'lab-1', type: 'HIRED', count: 15, parts: [{ ...PARTS[0], reasonSaid: 'x' }] });

        expect(parsed.parts).toEqual([{ ...PARTS[0], reasonSaid: 'x' }]);
    });

    it('the save keeps them on the total\'s row and nowhere else', () => {
        const log = tenOhEight();

        expect(partsOf(log, TOTAL)).toEqual(PARTS);
        expect(partsOf(log, OTHER)).toBeUndefined();
    });
});

describe('A1b-phone - content.labourParts is sent', () => {
    it('writes labourParts keyed by labourAssignmentId', () => {
        const document = documentOf(tenOhEight());

        expect(document.labourParts).toEqual([{ id: TOTAL, parts: PARTS }]);
        expect(LogContentSchema.safeParse(document).success).toBe(true);
    });

    it('omits the key when no row has parts', () => {
        expect(Object.keys(documentOf(withRows([{ count: 15, labourAssignmentId: TOTAL }, { count: 2, labourAssignmentId: OTHER, parts: [] }])))).not.toContain('labourParts');
        // A row with no assignment id cannot be named on the wire, so its parts are not sent (the save gives every row one first).
        expect(Object.keys(documentOf(withRows([{ count: 15, parts: PARTS }])))).not.toContain('labourParts');
    });

    it('a 5000-character part sourceText is clamped and the record still goes', () => {
        const long = 'अ'.repeat(5000);

        const document = documentOf(withRows([{ count: 15, labourAssignmentId: TOTAL, parts: [{ id: 'part_1', count: 5, sourceText: long }] }]));

        const [entry] = document.labourParts as Array<{ parts: Array<{ sourceText: string }> }>;
        expect(entry.parts[0].sourceText).toBe(long.slice(0, LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX));
        expect(document.irrigation).toBeDefined();
    });

    it('a malformed part never withholds the record', () => {
        const document = documentOf(withRows([
            {
                count: 15, labourAssignmentId: TOTAL,
                parts: [
                    null, 'पाच जण', 7,
                    { count: 2.5, activity: 7, sourceText: '  अडीच जण  ' }, // a count that is not whole is dropped, never rounded
                    { id: 'part_9', count: 0 }, // says nothing: no count kept, no words, no job
                    { count: 'five', activity: '' },
                    { id: 42, count: 20000, activity: 'खुरपणी' }, // a count past the contract is dropped, never cut down to fit
                ],
            },
            { count: 2, labourAssignmentId: OTHER, parts: 'not a list' },
        ]));

        expect(document.labourParts).toEqual([{
            id: TOTAL,
            parts: [{ id: 'part_4', sourceText: 'अडीच जण' }, { id: 'part_7', activity: 'खुरपणी' }],
        }]);
        expect(LogContentSchema.safeParse(document).success).toBe(true);
    });

    it('over-limit parts are clamped to the contract, so the payload still parses', () => {
        const tooMany = Array.from({ length: LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX + 5 }, (_, k) => ({ id: `part_${k + 1}`, count: k + 1 }));
        const rowsOf = Array.from({ length: LOG_CONTENT_LABOUR_PARTS_MAX + 10 }, (_, i) => ({
            count: 1, labourAssignmentId: `f0000000-0000-4000-8000-${String(i).padStart(12, '0')}`, parts: [{ id: 'part_1', count: 1 }],
        }));
        const longId = 'p'.repeat(LOG_CONTENT_ITEM_ID_MAX + 50);

        const document = documentOf(withRows([
            { count: 15, labourAssignmentId: TOTAL, parts: [
                ...tooMany.slice(0, 3),
                { id: 'part_2', count: 9 }, // the same id again: the first stays
                { id: longId, activity: 'क'.repeat(LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX + 300) },
                ...tooMany.slice(3),
            ] },
            { count: 2, labourAssignmentId: 'x'.repeat(80), parts: [{ id: 'part_1', count: 2 }] }, // longer than an entry id may be: not sent
            { count: 3, labourAssignmentId: TOTAL, parts: [{ id: 'part_1', count: 3 }] }, // a second row with the same id: not sent
            ...rowsOf,
        ]));

        expect(LogContentSchema.safeParse(document).success).toBe(true);
        const entries = document.labourParts as Array<{ id: string; parts: Array<{ id: string; count?: number; activity?: string }> }>;
        expect(entries).toHaveLength(LOG_CONTENT_LABOUR_PARTS_MAX);
        expect(entries.filter(entry => entry.id === TOTAL)).toHaveLength(1);
        expect(entries.some(entry => entry.id.startsWith('x'))).toBe(false);
        const [total] = entries;
        expect(total.parts).toHaveLength(LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX);
        expect(total.parts.slice(0, 4).map(part => part.id)).toEqual(['part_1', 'part_2', 'part_3', longId.slice(0, LOG_CONTENT_ITEM_ID_MAX)]);
        expect(total.parts[3].activity).toHaveLength(LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX);
    });

    it('parts too big for the document are left off; the record and its details still go', () => {
        const huge = Array.from({ length: LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX }, (_, k) => ({
            id: `part_${k + 1}`, count: 1, sourceText: 'स'.repeat(LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX),
        }));
        const labour = Array.from({ length: 4 }, (_, i) => ({ count: 1, labourAssignmentId: `f0000000-0000-4000-8000-${String(i).padStart(12, '0')}`, parts: huge }));

        const outcome = logContentFor(withRows(labour), { evenIfEmpty: true });

        expect(outcome.kind).toBe('content');
        const document = (outcome as { content: Record<string, unknown> }).content;
        expect(Object.keys(document)).not.toContain('labourParts');
        expect(document.irrigation).toBeDefined();
        expect(LogContentSchema.safeParse(document).success).toBe(true);
    });
});

describe('A1b-phone - an edit says what became of the parts', () => {
    it('an edit that removed every part sends labourParts: []', async () => {
        const log = await onThePhone();

        const result = await edit(log, { labour: withoutParts(log) });

        expect(result).toMatchObject({ success: true, contentRevisionQueued: true, hasUnsentChanges: false });
        expect((await sentContent()).labourParts).toEqual([]);
        expect(partsOf(await phoneLog(log.id), TOTAL)).toBeUndefined();
    });

    it('an edit elsewhere sends the parts as they stand; a record that never had parts sends no key', async () => {
        const log = await onThePhone();
        await edit(log, { irrigation: [] });
        expect((await sentContent()).labourParts).toEqual([{ id: TOTAL, parts: PARTS }]);

        await startAfresh(pushBatchMock);
        const bare = await onThePhone({ ...tenOhEight(), labour: withoutParts(tenOhEight()) });
        await edit(bare, { irrigation: [] });
        expect(Object.keys(await sentContent())).not.toContain('labourParts');
    });

    it('that edit refused and removed, offline: the parts are back on their row', async () => {
        const log = await onThePhone();
        await edit(log, { labour: withoutParts(log) });
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.Conflict');
        await cycle();
        network.online = false;
        const [revision] = await rows(SyncMutationName.ReviseLogContent);
        expect(revision.status).toBe('REJECTED_USER_REVIEW');

        await ConflictResolutionService.discard(revision.clientRequestId);

        const kept = await phoneLog(log.id);
        expect(partsOf(kept, TOTAL)).toEqual(PARTS);
        expect(partsOf(kept, OTHER)).toBeUndefined();
    });
});

describe('A1b-phone - content.labourParts is read', () => {
    it('pull puts parts back on the right labour row', async () => {
        const id = 'f0000000-0000-4000-8000-0000000000f8';

        const log = await pull(pulled(id, { labourParts: [{ id: TOTAL, parts: PARTS }] }));

        expect(log.labour.map(line => line.count)).toEqual([15, 2]);
        expect(partsOf(log, TOTAL)).toEqual(PARTS);
        expect(partsOf(log, OTHER)).toBeUndefined();
        expect(Object.keys(log.labour[1])).not.toContain('parts');
    });

    it('the server\'s stored record decides: no entry, no parts; a server that states no record keeps this phone\'s', async () => {
        const mine = await onThePhone();

        expect(partsOf(await pull(pulled(mine.id)), TOTAL)).toEqual(PARTS);
        expect(partsOf(await pull(pulled(mine.id, {})), TOTAL)).toBeUndefined();
    });

    it('a stored entry the phone cannot read is shed part by part, never the record', async () => {
        const id = 'f0000000-0000-4000-8000-0000000000f9';

        const log = await pull(pulled(id, { labourParts: [{ id: TOTAL, parts: [PARTS[0], { id: 'part_2' }, 'x'] }, { id: 'no-such-row', parts: PARTS }, null] }));

        expect(partsOf(log, TOTAL)).toEqual([PARTS[0]]);
        expect(partsOf(log, OTHER)).toBeUndefined();
    });
});
