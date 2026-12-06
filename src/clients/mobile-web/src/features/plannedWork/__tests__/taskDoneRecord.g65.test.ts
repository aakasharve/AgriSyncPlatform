// @vitest-environment jsdom
/**
 * register S9 / G65 (B1; CTO ruling, fix round 1) - a record saved for a task ("काम झालं"). The create says which task it is the
 * done-record of ONLY when the record holds nothing this person may record anyway (every part water / spray / crop work, each closed
 * to him, no money): then it keeps them, beside its content and ahead of `plannedwork.complete`. Else the save is as without a task.
 *
 * The REAL save (`LogCommandServiceImpl.confirmAndSave`), the REAL enqueue, the real outbox and BackgroundSyncWorker over
 * fake-indexeddb; only the network boundary is mocked.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pushBatchMock, pullChangesMock, who } = vi.hoisted(() => ({ pushBatchMock: vi.fn(), pullChangesMock: vi.fn(), who: { id: 'worker-user' } }));

vi.mock('../../../infrastructure/api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../../infrastructure/api/AgriSyncClient')>('../../../infrastructure/api/AgriSyncClient');
    return { ...actual, agriSyncClient: { pushSyncBatch: pushBatchMock, pullSyncChanges: pullChangesMock } };
});
vi.mock('../../../infrastructure/storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: who.id, accessToken: 'test', expiresAtUtc: '2099-01-01T00:00:00Z' }),
    getSessionUserId: () => who.id,
}));
vi.mock('../../../infrastructure/sync/AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

import { LogCommandServiceImpl } from '../../../application/services/LogCommandService';
import { G1, G2, ON_G1, mixedNote, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import type { LogScope } from '../../../types';
import { ACCESS_SCOPES_META_KEY } from '../../../infrastructure/storage/accessScopeStore';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../infrastructure/storage/DexieLogsRepository';
import type { PlannedWorkRow } from '../../../infrastructure/storage/plannedWorkRow';
import { FARM, cycle, network, rows, server, serve, startAfresh, type Mutation } from '../../../infrastructure/sync/__tests__/recordOrderHarness';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog } from '../../../types';
import { contentForCreate } from '../../logs/services/logContentPayload';
import { enqueueLogsForSync } from '../../logs/services/logSyncMutationService';
import { WorkKindsClosedError, kindsNotSavedOf } from '../../workKinds/closedKinds';
import { PlannedWorkCommands } from '../data/plannedWorkCommands';
import type { CompletingTask } from '../doneFlow/completingTask';
import { setTaskBeingDoneProvider } from '../doneFlow/taskBeingDone';
import { taskWaitsForARecord } from '../doneFlow/taskRecord';

const TASK = 'f0000000-0000-4000-8000-0000000000d1';
const OWNER_USER = 'owner-user';

const task: CompletingTask = {
    plannedWorkId: TASK, farmId: FARM, title: 'पाणी द्या', plotIds: [G1], savedAtStart: null, openedAtISO: '2026-10-26T04:00:00.000Z',
};

const row = (over: Partial<PlannedWorkRow> = {}) => ({
    id: TASK, farmId: FARM, title: 'पाणी द्या', scope: 'Plot', status: 'Assigned', assigneeUserId: 'worker-user', createdByUserId: OWNER_USER,
    createdAtUtc: '2026-10-25T05:00:00.000Z', modifiedAtUtc: '2026-10-25T05:00:00.000Z', recordedOn: '2026-10-25', linkedDailyLogIds: [],
    plots: [{ plotId: G1, status: 'Pending', doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: [] }], ...over,
}) as unknown as PlannedWorkRow;

/** Water on the task's plot, as the real voice factory builds it, dated 26 Oct. */
const water = (over: Record<string, unknown> = {}): DailyLog[] =>
    save(mixedNote({ cropActivities: [], labour: [], inputs: [], ...over }), ON_G1).map(log => ({ ...log, date: '2026-10-26' }));

async function limitTo(workKinds: string[] | undefined) {
    await getDatabase().appMeta.put({
        key: ACCESS_SCOPES_META_KEY,
        value: { receivedAtUtc: 'x', scopes: [{ farmId: FARM, ownRecordsOnly: false, seeMoney: false, seeWages: false, seeAttendance: false, seeTests: false, seeCompliance: false, seeFarmOverview: false, ...(workKinds && { workKinds }) }] },
        updatedAt: 'x',
    } as never);
}

/** The ONE save and the one enqueue, as `useLogCommands` calls them. */
async function saveLogs(logs: DailyLog[]) {
    await new LogCommandServiceImpl(DexieLogsRepository.getInstance()).confirmAndSave(logs);
    await enqueueLogsForSync(logs, { triggerSync: false });
    return logs;
}

type Create = { dailyLogId: string; completesPlannedTaskId?: string; content?: Record<string, unknown[]>; labour?: Array<{ workerCount?: number }> };
const creates = async () => (await rows(SyncMutationName.CreateDailyLog)).sort((a, b) => (a.id as number) - (b.id as number));
const payloadOf = async (index = 0) => (await creates())[index].payload as Create;

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    serve(pushBatchMock);
    who.id = 'worker-user';
    pullChangesMock.mockReset();
    pullChangesMock.mockResolvedValue({
        serverTimeUtc: '2026-11-01T12:00:00.000Z', nextCursorUtc: '2026-11-01T12:00:00.000Z', farms: [], plots: [], cropCycles: [],
        dailyLogs: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
    });
    const db = getDatabase();
    await db.farms.put({ id: FARM, payload: { id: FARM }, updatedAt: 'x' } as never);
    for (const plotId of [G1, G2]) {
        await db.plots.put({ id: plotId, payload: { id: plotId, farmId: FARM } } as never);
        const cycleId = `c0000000-0000-4000-8000-0000000000${plotId.slice(-2)}`;
        await db.cropCycles.put({ id: cycleId, plotId, payload: { id: cycleId, plotId, cropName: 'Grapes', startDate: '2026-01-01', modifiedAtUtc: '2026-01-01T00:00:00Z' } } as never);
    }
    await db.plannedWork.put(row());
    setTaskBeingDoneProvider(() => task);
});

describe('B1 - the create says which task it is the done-record of', () => {
    beforeEach(async () => limitTo(['labour']));

    it('carries the task id beside the content, and reaches the server before plannedwork.complete', async () => {
        const [log] = await saveLogs(water());
        await PlannedWorkCommands.complete({ plannedWorkId: TASK, farmId: FARM, plotIds: [G1], dailyLogIds: [log.id], somethingLeft: false });

        const sent = await payloadOf();
        expect(sent.completesPlannedTaskId).toBe(TASK);
        expect(sent.content?.irrigation).toHaveLength(1);
        await cycle();
        expect(server.batches.flat()).toEqual([SyncMutationName.CreateDailyLog, SyncMutationName.PlannedworkComplete]);
    });

    it('survives the app closing: the record and the queued create still name the task', async () => {
        const [log] = await saveLogs(water());
        getDatabase().close();
        await getDatabase().open();

        expect((await getDatabase().logs.get(log.id))!.log.completesPlannedTaskId).toBe(TASK);
        expect((await payloadOf()).completesPlannedTaskId).toBe(TASK);
    });

    it('with no task in force the save is as before: closed water writes nothing', async () => {
        setTaskBeingDoneProvider(() => null);
        await expect(saveLogs(water())).rejects.toBeInstanceOf(WorkKindsClosedError);
        expect(await creates()).toHaveLength(0);
    });

    it('a task id a record was copied with is taken off', async () => {
        await limitTo(undefined);
        setTaskBeingDoneProvider(() => null);
        const [log] = await saveLogs(water().map(candidate => ({ ...candidate, completesPlannedTaskId: TASK })));

        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
        expect((await getDatabase().logs.get(log.id))!.log.completesPlannedTaskId).toBeUndefined();
    });

    it('a seat with no limit sends no task id: it may record the work anyway, and the save is as without a task', async () => {
        await limitTo(undefined);
        const [log] = await saveLogs(water());

        expect(log.irrigation).toHaveLength(1);
        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
    });

    it('a record on a plot the task does not name, or of another farm\'s task, is not the task\'s: closed water writes nothing', async () => {
        setTaskBeingDoneProvider(() => ({ ...task, plotIds: [G2] }));
        await expect(saveLogs(water())).rejects.toBeInstanceOf(WorkKindsClosedError);
        setTaskBeingDoneProvider(() => ({ ...task, farmId: 'f0000000-0000-4000-8000-000000000009' }));
        await expect(saveLogs(water())).rejects.toBeInstanceOf(WorkKindsClosedError);

        expect(await creates()).toHaveLength(0);
    });
});

describe('B1 - the task\'s own kinds stay on its done-record', () => {
    beforeEach(async () => limitTo(['labour']));

    it('a seat closed to water records the task handed to it: the water stays, in the record and in the content', async () => {
        const [log] = await saveLogs(water());

        expect(log.irrigation).toHaveLength(1);
        expect(kindsNotSavedOf([log])).toEqual([]);
        expect((await payloadOf()).content?.irrigation).toHaveLength(1);
        expect((await payloadOf()).completesPlannedTaskId).toBe(TASK);
    });

    const refusedToKeep: Array<[string, () => Promise<unknown>]> = [
        ['a reminder he made for himself', () => getDatabase().plannedWork.put(row({ createdByUserId: 'worker-user' }))],
        ['a task that stands on someone else', () => getDatabase().plannedWork.put(row({ assigneeUserId: 'someone-else' }))],
        ['a cancelled task', () => getDatabase().plannedWork.put(row({ status: 'Cancelled' }))],
        ['a plot already done', () => getDatabase().plannedWork.put(row({ plots: [{ plotId: G1, status: 'Done', doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: [] }] }))],
        ['a plot that already has a record of the task', () => getDatabase().plannedWork.put(row({ plots: [{ plotId: G1, status: 'Pending', doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: ['another-log'] }] }))],
        ['a record dated before the task was made', () => getDatabase().plannedWork.put(row({ createdAtUtc: '2026-10-27T05:00:00.000Z' }))],
        ['a task this phone does not hold', () => getDatabase().plannedWork.clear()],
    ];
    for (const [what, arrange] of refusedToKeep) {
        it(`${what}: the closed kind is taken out as before`, async () => {
            await arrange();
            await expect(saveLogs(water())).rejects.toBeInstanceOf(WorkKindsClosedError);
            expect(await creates()).toHaveLength(0);
        });
    }

    it('one record per plot: while the first done-record is queued, a second one keeps nothing closed', async () => {
        await saveLogs(water());
        await expect(saveLogs(water().map(log => ({ ...log, id: 'f0000000-0000-4000-8000-0000000000f3' })))).rejects.toBeInstanceOf(WorkKindsClosedError);
        expect(await creates()).toHaveLength(1);
    });

    it('the server says no: the record is parked with the kinds refusal, the task is not completed, and sending again sends the same', async () => {
        const [log] = await saveLogs(water());
        await PlannedWorkCommands.complete({ plannedWorkId: TASK, farmId: FARM, plotIds: [G1], dailyLogIds: [log.id], somethingLeft: false });
        // The real server refuses the create, and then the "done" that names a record it does not hold.
        server.refuseOnce.set(SyncMutationName.CreateDailyLog, 'ShramSafal.WorkKind.Forbidden');
        server.refuseOnce.set(SyncMutationName.PlannedworkComplete, 'ShramSafal.DailyLogNotFound');

        await cycle();

        const [refused] = await creates();
        expect(refused).toMatchObject({ status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.WorkKind.Forbidden' });
        const [complete] = await rows(SyncMutationName.PlannedworkComplete);
        expect(complete.status).toBe('REJECTED_USER_REVIEW');
        expect(server.batches.flat()).toEqual([
            `${SyncMutationName.CreateDailyLog} refused WorkKind`, `${SyncMutationName.PlannedworkComplete} refused DailyLogNotFound`,
        ]);

        getDatabase().close();
        await getDatabase().open();
        network.online = true;
        server.batches.length = 0;
        const { ConflictResolutionService } = await import('../../sync/conflict/ConflictResolutionService');
        await ConflictResolutionService.retry(refused.clientRequestId);
        await cycle();

        expect((await payloadOf()).completesPlannedTaskId).toBe(TASK);
        expect(server.batches.flat()[0]).toBe(SyncMutationName.CreateDailyLog);
        expect((await creates())[0].status).toBe('APPLIED');
    });

    it('before the voice hand-over: only the task handed to him, on its farm, from its day, still waits for a record', async () => {
        expect(await taskWaitsForARecord(task, FARM, '2026-10-26')).toBe(true);
        expect(await taskWaitsForARecord(task, 'f0000000-0000-4000-8000-000000000009', '2026-10-26')).toBe(false);
        expect(await taskWaitsForARecord(task, FARM, '2026-10-24')).toBe(false);
        expect(await taskWaitsForARecord(null, FARM, '2026-10-26')).toBe(false);
        who.id = OWNER_USER;
        expect(await taskWaitsForARecord(task, FARM, '2026-10-26')).toBe(false);
    });
});

// ---- the server's rule as written -------------------------------------------------------------------------------------

type Line = Record<string, unknown>;
const LIMITABLE = ['cropActivities', 'irrigation', 'inputs', 'labour', 'machinery', 'activityExpenses'];
const OPENABLE = ['cropActivities', 'irrigation', 'inputs'];

/**
 * `WorkKindGate` + `AssignedTaskWork.ForCreateAsync` + `AssignedTaskKinds` for this seat: a create carrying a kind closed to it is
 * taken only when it names the task and EVERY line of that kind is the task's work; otherwise the WHOLE create is refused.
 * `itsWork` stands in for the server's reading of the task's title.
 */
function judgeAsTheServer(seat: readonly string[], itsWork: (kind: string, line: Line) => boolean) {
    const harness = pushBatchMock.getMockImplementation() as (request: { mutations: Mutation[] }) => Promise<{ results: object[] }>;
    const refused = (m: Mutation) => {
        if (m.mutationType !== SyncMutationName.CreateDailyLog) return false;
        const payload = m.payload as unknown as Create;
        const sent: Record<string, unknown> = { ...payload.content, ...(payload.labour && { labour: payload.labour }) };
        return LIMITABLE.filter(kind => !seat.includes(kind) && ((sent[kind] as Line[] | undefined)?.length ?? 0) > 0)
            .some(kind => !OPENABLE.includes(kind) || payload.completesPlannedTaskId !== TASK || !(sent[kind] as Line[]).every(line => itsWork(kind, line)));
    };
    pushBatchMock.mockImplementation(async (request: { mutations: Mutation[] }) => {
        const answer = await harness(request);
        return { ...answer, results: answer.results.map((result, i) => (refused(request.mutations[i])
            ? { ...result, status: 'failed', errorCode: 'ShramSafal.WorkKind.Forbidden', errorMessage: 'refused' } : result)) };
    });
}

const WATER_TASK = (kind: string) => kind === 'irrigation';
const SPRAY_TASK = (kind: string) => kind === 'inputs';
const WEEDING_TASK = (kind: string, line: Line) => kind === 'cropActivities' && line.title === 'खुरपणी';

const WATER = { id: 'w-1', sourceText: 'पाणी दिलं', provenanceVerified: true };
const UREA = { id: 'in-u', method: 'Soil', type: 'fertilizer', mix: [], productName: 'युरिया', sourceText: 'युरिया टाकला', provenanceVerified: true };
const SPRAY = { id: 'in-s', method: 'Spray', type: 'pesticide', mix: [], productName: 'Solomon', sourceText: 'फवारणी केली', provenanceVerified: true };
const WEEDING = { id: 'act-w', title: 'खुरपणी', sourceText: 'खुरपणी केली', provenanceVerified: true };
const FOUR = { id: 'lab-4', labourAssignmentId: 'f0000000-0000-4000-8000-0000000000e4', type: 'HIRED', count: 4, sourceText: 'चार मजूर होते', provenanceVerified: true };

const said = (parts: Record<string, unknown[] | object>, scope: LogScope = ON_G1): DailyLog[] =>
    save(mixedNote({ cropActivities: [], irrigation: [], inputs: [], labour: [], ...parts }), scope).map(log => ({ ...log, date: '2026-10-26' }));

async function sendAndDone(logs: DailyLog[], plotIds: string[] = [G1]) {
    await PlannedWorkCommands.complete({ plannedWorkId: TASK, farmId: FARM, plotIds, dailyLogIds: logs.map(l => l.id), somethingLeft: false });
    await cycle();
}

const statuses = async () => (await rows()).filter(r => r.mutationType === SyncMutationName.CreateDailyLog || r.mutationType === SyncMutationName.PlannedworkComplete)
    .map(r => r.status);

describe('B1 - never worse than without a task (CTO ruling, fix round 1), judged by the server\'s rule', () => {
    it('"पाणी द्या", seat may record labour only: water + urea + four workers -> the four workers are saved and taken, as without a task', async () => {
        await limitTo(['labour']);
        judgeAsTheServer(['labour'], WATER_TASK);
        const logs = await saveLogs(said({ irrigation: [WATER], inputs: [UREA], labour: [FOUR] }));

        expect(logs[0].labour).toHaveLength(1);
        expect(kindsNotSavedOf(logs)).toEqual(['irrigation', 'inputs']);
        const sent = await payloadOf();
        expect(Object.keys(sent)).not.toContain('completesPlannedTaskId');
        expect(sent.labour?.[0].workerCount).toBe(4);
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('seat may record water and labour, not sprays; water task, water + spray -> the spray is taken out, the water is saved and taken', async () => {
        await limitTo(['irrigation', 'labour']);
        judgeAsTheServer(['irrigation', 'labour'], WATER_TASK);
        const logs = await saveLogs(said({ irrigation: [WATER], inputs: [SPRAY] }));

        expect(logs[0].irrigation).toHaveLength(1);
        expect(logs[0].inputs).toEqual([]);
        expect(kindsNotSavedOf(logs)).toEqual(['inputs']);
        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('"खुरपणी" task, weeding + spray + labour, seat may record labour only -> labour saved and taken, as without a task', async () => {
        await limitTo(['labour']);
        judgeAsTheServer(['labour'], WEEDING_TASK);
        const logs = await saveLogs(said({ cropActivities: [WEEDING], inputs: [SPRAY], labour: [FOUR] }));

        expect(logs[0].labour).toHaveLength(1);
        expect(kindsNotSavedOf(logs)).toEqual(['cropActivities', 'inputs']);
        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('water task with only water, seat may record labour only -> kept, sent with the task id, taken, and the task completes after it', async () => {
        await limitTo(['labour']);
        judgeAsTheServer(['labour'], WATER_TASK);
        const logs = await saveLogs(said({ irrigation: [WATER] }));

        expect(logs[0].irrigation).toHaveLength(1);
        expect((await payloadOf()).completesPlannedTaskId).toBe(TASK);
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('a spray task with only a spray, seat may record labour only -> kept, sent with the task id, taken', async () => {
        await limitTo(['labour']);
        await getDatabase().plannedWork.put(row({ title: 'फवारणी करा' }));
        judgeAsTheServer(['labour'], SPRAY_TASK);
        const logs = await saveLogs(said({ inputs: [SPRAY] }));

        expect(logs[0].inputs).toHaveLength(1);
        expect((await payloadOf()).completesPlannedTaskId).toBe(TASK);
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('water task, water + an observation -> as without a task: the observation is saved and taken, the water taken out', async () => {
        await limitTo(['labour']);
        judgeAsTheServer(['labour'], WATER_TASK);
        const logs = await saveLogs(said({ irrigation: [WATER], observations: [{ id: 'o-1', textRaw: 'पानं पिवळी', textCleaned: 'पानं पिवळी', noteType: 'issue', severity: 'normal', source: 'voice', dateKey: '2026-10-26', timestamp: '2026-10-26T05:00:00.000Z', plotId: G1 }] }));

        expect(logs[0].observations?.length).toBeGreaterThan(0);
        expect(logs[0].irrigation).toEqual([]);
        expect(kindsNotSavedOf(logs)).toEqual(['irrigation']);
        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
        await sendAndDone(logs);
        expect(await statuses()).toEqual(['APPLIED', 'APPLIED']);
    });

    it('water beside a stoppage -> as without a task: the stoppage is saved, the water taken out', async () => {
        await limitTo(['labour']);
        const logs = await saveLogs(said({ irrigation: [WATER], disturbance: { scope: 'PARTIAL', group: 'Weather', reason: 'पाऊस', blockedSegments: ['irrigation'] } }));

        expect(logs[0].disturbance).toBeTruthy();
        expect(logs[0].irrigation).toEqual([]);
        expect(Object.keys(await payloadOf())).not.toContain('completesPlannedTaskId');
    });

    const nothingWithoutATask: Array<[string, string[], Record<string, unknown[]>]> = [
        ['water beside a machine (a task never opens one)', ['labour'], { irrigation: [WATER], machinery: [{ id: 'm-1', type: 'tractor', ownership: 'owned' }] }],
        ['water beside an expense', ['labour'], { irrigation: [WATER], activityExpenses: [{ id: 'x-1', reason: 'डिझेल', items: [] }] }],
        ['water beside workers he may not record either', [], { irrigation: [WATER], labour: [FOUR] }],
        ['a spray with a price (money is never opened)', ['labour'], { inputs: [{ ...SPRAY, cost: 500 }] }],
    ];
    for (const [what, seat, parts] of nothingWithoutATask) {
        it(`${what}: exactly as without a task, nothing written`, async () => {
            await limitTo(seat);
            await expect(saveLogs(said(parts))).rejects.toBeInstanceOf(WorkKindsClosedError);
            expect(await creates()).toHaveLength(0);
        });
    }

    const onBoth = (g2: 'Pending' | 'Done') => getDatabase().plannedWork.put(row({ scope: 'MultiPlot', plots: [
        { plotId: G1, status: 'Pending', doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: [] },
        { plotId: G2, status: g2, doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: [] },
    ] }));
    /** One record for each plot, as a save of two records. */
    const oneEach = () => [...said({ irrigation: [WATER] }), ...said({ irrigation: [{ ...WATER, id: 'w-2' }] }, { ...ON_G1, selectedPlotIds: [G2] })];

    it('a save of two records opens both or neither: both plots waiting -> both name the task', async () => {
        await limitTo(['labour']);
        await onBoth('Pending');
        setTaskBeingDoneProvider(() => ({ ...task, plotIds: [G1, G2] }));
        await saveLogs(oneEach());

        expect((await creates()).map(r => (r.payload as Create).completesPlannedTaskId)).toEqual([TASK, TASK]);
    });

    it('a save of two records opens both or neither: one plot already done -> nothing is opened for either', async () => {
        await limitTo(['labour']);
        await onBoth('Done');
        setTaskBeingDoneProvider(() => ({ ...task, plotIds: [G1, G2] }));

        await expect(saveLogs(oneEach())).rejects.toBeInstanceOf(WorkKindsClosedError);
        expect(await creates()).toHaveLength(0);
    });

    it('where the save is as without a task, the create and plannedwork.complete are word for word what no task gives', async () => {
        const built = said({ irrigation: [WATER], labour: [FOUR] });
        const run = async (inForce: CompletingTask | null) => {
            await startAfresh(pushBatchMock);
            const db = getDatabase();
            await db.farms.put({ id: FARM, payload: { id: FARM }, updatedAt: 'x' } as never);
            await db.plots.put({ id: G1, payload: { id: G1, farmId: FARM } } as never);
            await db.cropCycles.put({ id: 'c0000000-0000-4000-8000-000000000001', plotId: G1, payload: { id: 'c0000000-0000-4000-8000-000000000001', plotId: G1, cropName: 'Grapes', startDate: '2026-01-01', modifiedAtUtc: '2026-01-01T00:00:00Z' } } as never);
            await db.plannedWork.put(row());
            await limitTo(['labour']);
            setTaskBeingDoneProvider(() => inForce);
            const logs = await saveLogs(structuredClone(built));
            await PlannedWorkCommands.complete({ plannedWorkId: TASK, farmId: FARM, plotIds: [G1], dailyLogIds: logs.map(l => l.id), somethingLeft: false });
            return (await rows()).sort((a, b) => (a.id as number) - (b.id as number)).map(r => ({ type: r.mutationType, id: r.clientRequestId.startsWith('plannedwork') ? r.clientRequestId : '', payload: r.payload }));
        };

        const without = await run(null);
        const withIt = await run(task);

        expect(without.map(r => r.type)).toEqual([SyncMutationName.CreateDailyLog, SyncMutationName.PlannedworkComplete]);
        expect(withIt).toEqual(without);
    });
});

describe('B1 - details the sender would withhold: nothing is opened (fix round 2)', () => {
    beforeEach(async () => limitTo(['labour']));

    const WATER = { id: 'w-1', sourceText: 'नेहमीप्रमाणे पाणी दिलं', provenanceVerified: true };
    const cases: Array<[string, () => DailyLog[]]> = [
        ['his words over 20000 characters', () => water({ fullTranscript: 'क'.repeat(20001) })],
        ['details over 64 KB', () => water({ irrigation: [{ ...WATER, sourceText: 'क'.repeat(30000) }] })],
        ['two water lines with the same id', () => water({ irrigation: [WATER, { ...WATER, sourceText: 'पुन्हा पाणी दिलं' }] })],
        ['a water line whose id is longer than the contract allows', () => water({ irrigation: [{ ...WATER, id: 'w'.repeat(129) }] })],
    ];
    for (const [what, build] of cases) {
        it(`${what}: the sender would send no details, so the save is as without a task - nothing written, nothing queued, no task named`, async () => {
            const logs = build();
            // The record really does not fit the contract: the sender's own question says so.
            expect(contentForCreate(logs[0]).kind).toBe('withheld');

            await expect(saveLogs(logs)).rejects.toBeInstanceOf(WorkKindsClosedError);

            expect(logs[0].completesPlannedTaskId).toBeUndefined();
            expect(await creates()).toHaveLength(0);
            expect(await rows(SyncMutationName.AddLogTask)).toHaveLength(0);
            expect(await rows(SyncMutationName.PlannedworkComplete)).toHaveLength(0);
        });

        it(`${what}: the result is word for word what a save with no task gives`, async () => {
            const withTask = await saveLogs(build()).then(() => 'saved', error => error as Error);
            setTaskBeingDoneProvider(() => null);
            const withoutTask = await saveLogs(build()).then(() => 'saved', error => error as Error);

            expect(withTask).toBeInstanceOf(WorkKindsClosedError);
            expect(withoutTask).toBeInstanceOf(WorkKindsClosedError);
            expect((withTask as Error).message).toBe((withoutTask as Error).message);
            expect(await rows()).toHaveLength(0);
        });
    }

    it('the same record with details that fit still names the task, and what it sends is what the shared check built', async () => {
        const [log] = await saveLogs(water());

        expect(contentForCreate(log).kind).toBe('content');
        const sent = await payloadOf();
        expect(sent.completesPlannedTaskId).toBe(TASK);
        expect(sent.content).toEqual((contentForCreate(log) as { content: unknown }).content);
    });
});
