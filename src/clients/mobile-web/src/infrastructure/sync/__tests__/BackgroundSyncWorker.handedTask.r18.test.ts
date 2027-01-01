// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (F9) - the server says only in its answer to a note's save whether it marked the work given to him
 * done (`handedTask`). A note kept on the phone shows the card once that answer arrives after sync: the worker keeps it by the
 * note's log id. The undo's answer (plannedwork.reopen) says the task is pending again.
 *
 * Real BackgroundSyncWorker + MutationQueue + Dexie (fake-indexeddb); only the network boundary is mocked.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({
    pushBatchMock: vi.fn(),
    pullChangesMock: vi.fn().mockResolvedValue({
        serverTimeUtc: '2027-01-02T12:00:00.000Z',
        nextCursorUtc: '2027-01-02T12:00:00.000Z',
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
import { SyncMutationName } from '../SyncMutationCatalog';
import { handedTaskAnswersFor, markHandedTaskUndoSent } from '../../../features/plannedWork/data/handedTaskAnswers';
import { PlannedWorkCommands } from '../../../features/plannedWork/data/plannedWorkCommands';

type Sent = { clientRequestId: string; mutationType: string; payload: Record<string, unknown> };
const FARM = '0f5e7000-0000-4000-8000-0000000000f2';
const LOG = '0f5e7000-0000-4000-8000-0000000000b1';
const QUIET_LOG = '0f5e7000-0000-4000-8000-0000000000b2';
const WORK = '0f5e7000-0000-4000-8000-0000000000c1';
const PLOT = '0f5e7000-0000-4000-8000-0000000000d1';

/** The least a log save carries (the queue checks it). */
const saveOf = (dailyLogId: string) => ({ dailyLogId, farmId: FARM, plotId: PLOT, cropCycleId: '0f5e7000-0000-4000-8000-0000000000e1', logDate: '2027-01-02' });
const handedTask = { outcome: 'closed', tasks: [{ plannedWorkId: WORK, title: 'फवारणी', plotIds: [PLOT], source: 'planning', dueDate: '2027-01-02', daysLate: 0, status: 'Done' }] };

describe('F9 - the server\'s answer about work given to him is kept when the note syncs', () => {
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        pushBatchMock.mockReset();
        await mutationQueue.setCursor('2027-01-01T00:00:00.000Z');
        pushBatchMock.mockImplementation(async (request: { mutations: Sent[] }) => ({
            serverTimeUtc: '2027-01-02T12:00:00.000Z',
            results: request.mutations.map(m => ({
                clientRequestId: m.clientRequestId, mutationType: m.mutationType, status: 'applied' as const,
                data: m.mutationType === SyncMutationName.PlannedworkReopen
                    ? { id: WORK, status: 'Assigned' }
                    : { id: m.payload.dailyLogId, ...(m.payload.dailyLogId === LOG ? { handedTask } : {}) },
            })),
        }));
    });

    it('a kept note: nothing until the sync, then the server\'s close by the note; a note the server said nothing about keeps nothing', async () => {
        await mutationQueue.enqueue(SyncMutationName.CreateDailyLog, saveOf(LOG));
        await mutationQueue.enqueue(SyncMutationName.CreateDailyLog, saveOf(QUIET_LOG));
        expect(await handedTaskAnswersFor([LOG, QUIET_LOG])).toEqual([]);

        await backgroundSyncWorker.triggerNow();

        const kept = await handedTaskAnswersFor([LOG, QUIET_LOG]);
        expect(kept.map(a => [a.dailyLogId, a.outcome, a.farmId, a.tasks[0].plannedWorkId])).toEqual([[LOG, 'closed', FARM, WORK]]);
    });

    it('item 0: every note\'s save says this phone shows the card (handedTaskCard: true), a note kept before this build included; nothing else carries it', async () => {
        await mutationQueue.enqueue(SyncMutationName.CreateDailyLog, saveOf(LOG)); // queued the way an older build queued it: no key
        await mutationQueue.enqueue(SyncMutationName.PlannedworkReopen, { plannedWorkId: WORK, farmId: FARM, reason: 'नाही' });

        await backgroundSyncWorker.triggerNow();

        const sent = pushBatchMock.mock.calls.flatMap(([request]) => (request as { mutations: Sent[] }).mutations);
        const save = sent.find(m => m.mutationType === SyncMutationName.CreateDailyLog);
        expect(save?.payload).toEqual({ ...saveOf(LOG), handedTaskCard: true });
        expect(sent.find(m => m.mutationType === SyncMutationName.PlannedworkReopen)?.payload).not.toHaveProperty('handedTaskCard');
        // the queued row itself is left as it was: the key is added only to what is sent
        const row = (await getDatabase().mutationQueue.toArray()).find(r => r.mutationType === SyncMutationName.CreateDailyLog);
        expect(row?.payload).not.toHaveProperty('handedTaskCard');
    });

    it('the undo is said done only after the server answered the reopen', async () => {
        await mutationQueue.enqueue(SyncMutationName.CreateDailyLog, saveOf(LOG));
        await backgroundSyncWorker.triggerNow();
        await PlannedWorkCommands.reopen(WORK, FARM, 'नाही, हे काम अजून बाकी आहे');
        await markHandedTaskUndoSent(LOG);
        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('sent');

        await backgroundSyncWorker.triggerNow();

        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('done');
    });
});
