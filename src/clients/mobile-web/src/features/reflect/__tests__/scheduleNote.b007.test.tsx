// @vitest-environment jsdom
/**
 * register G62, review fix round 2 (B007) - "the schedule line shows again after your change reaches the server" may be
 * said only while a change of that record is really waiting to be sent. Refused, out of its tries, discarded or never
 * queued: no note. Discarding a refused edit reads the record again, so the server's verdicts come back.
 *
 * The real आढावा page, edit path, outbox, BackgroundSyncWorker and pull reconciler over fake-indexeddb; only the network
 * boundary is mocked (`recordOrderHarness.ts` judges as the server does).
 */
import 'fake-indexeddb/auto';
import React from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const { pushBatchMock, pullChangesMock } = vi.hoisted(() => ({ pushBatchMock: vi.fn(), pullChangesMock: vi.fn() }));

vi.mock('../../../infrastructure/api/AgriSyncClient', async () => {
    const actual = await vi.importActual<typeof import('../../../infrastructure/api/AgriSyncClient')>('../../../infrastructure/api/AgriSyncClient');
    return { ...actual, agriSyncClient: { pushSyncBatch: pushBatchMock, pullSyncChanges: pullChangesMock } };
});
vi.mock('../../../infrastructure/storage/AuthTokenStore', async (importActual) => ({
    ...(await importActual<typeof import('../../../infrastructure/storage/AuthTokenStore')>()),
    getAuthSession: () => ({ userId: 'me', accessToken: 'test', expiresAtUtc: '2099-01-01T00:00:00Z' }),
    getSessionUserId: () => 'me',
}));
vi.mock('../../../infrastructure/sync/AiJobWorker', () => ({ AiJobWorker: { run: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('../../../app/state/RootStore', () => ({ getRootStore: () => ({ sync: { send: vi.fn() } }) }));
vi.mock('../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => 'f0000000-0000-4000-8000-000000000001', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));
vi.mock('../../../core/session/FarmContext', () => ({ useOptionalFarmContext: () => null, useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../../../shared/hooks/useUiPref', async () => {
    const { useState } = await import('react');
    return { useUiPref: <T,>(_key: string, fallback: T) => { const [v, set] = useState<T>(fallback); return [v, set, true] as const; } };
});
vi.mock('../../../services/harvestService', () => ({ getHarvestSessions: () => [], getOtherIncomeEntries: () => [] }));
vi.mock('../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../core/telemetry/eventEmitters', () => ({ emitClosureSummaryViewed: vi.fn(), emitNextActionCreated: vi.fn() }));
vi.mock('../../logs/components/FarmWideTodayPanel', () => ({ default: () => null }));
vi.mock('../../finance/components/MoneyLensDrawer', () => ({ MoneyLensDrawer: () => null }));
vi.mock('../overview/useMoneyLedger', () => ({ useMoneyLedger: () => ({ entries: [], gaps: [], complete: true }) }));
vi.mock('../day/useDayListen', () => ({
    useDayListen: () => ({ kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => null, toggle: () => undefined, stop: () => undefined, farmOf: () => null }),
}));
vi.mock('../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));

import ReflectPage from '../ReflectPage';
import { requestReflectDay } from '../reflectOpening';
import { updateLog } from '../../../application/usecases/UpdateLog';
import { CROPS, G1, G2, PROFILE, mixedNote, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLog } from '../../../domain/types/log.types';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../infrastructure/storage/DexieLogsRepository';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { FARM, ON_TWO, cycle, network, phoneLog, rows, server, startAfresh } from '../../../infrastructure/sync/__tests__/recordOrderHarness';
import { ConflictResolutionService } from '../../sync/conflict/ConflictResolutionService';
import { buildLogContent } from '../../logs/services/logContentPayload';

const NOTE = 'शेड्यूल: बदल सर्व्हरवर पोहोचल्यावर पुन्हा दिसेल.';
const LINE = 'शेड्यूल: छाटणी २ दिवस उशिरा';
const AT = '2026-11-01T12:00:00.000Z';

const verdictRow = (plotId: string) => ({
    plotId, cropName: 'Grapes', dayOfSeason: 40, scheduleTemplateId: 'template-then', derivedAtUtc: 'x',
});
const CHECK = { taskId: 't1', outcome: 'Late' as const, scheduleSubscriptionId: 'sub-then', deltaDays: 2 };

/** What the server sends: every record from the beginning; otherwise only the ones it has changed since version 1. */
const asFirstKept = new Map<string, DailyLog>();
async function asTheServerHoldsIt(id: string) {
    const held = server.records.get(id)!;
    const first = asFirstKept.get(id)!;
    return {
        id, farmId: FARM, plotId: null, cropCycleId: null, operatorUserId: 'me', logDate: first.date,
        createdAtUtc: '2026-10-26T05:00:00.000Z', modifiedAtUtc: `2026-11-01T12:00:0${held.version}.000Z`,
        scope: 'MultiPlot', plotIds: held.plots, sharedPlotCount: 2, contentVersion: held.version,
        content: { version: held.version, schema: 1, document: buildLogContent(held.version > 1 ? await phoneLog(id) : first, { evenIfEmpty: true }) },
        tasks: [{ id: 't1', activityType: 'Pruning', occurredAtUtc: '2026-10-26T05:00:00.000Z' }], verificationEvents: [],
        plotEntries: [G1, G2].map(plotId => ({ ...verdictRow(plotId), scheduleChecks: [CHECK] })),
    };
}

/** A record over two plots, on the server with a verdict about its pruning on each plot's row; nothing unsent. */
async function judged(): Promise<DailyLog> {
    const [built] = save(mixedNote({ cropActivities: [{ id: 'act-prune', title: 'Pruning', workTypes: ['Pruning'] }], inputs: [], labour: [] }), ON_TWO);
    const log = {
        ...built, contentVersion: 1, sharedPlotCount: 2, meta: { ...built.meta, farmId: FARM, createdByOperatorId: 'me' },
        plotEntries: [G1, G2].map(plotId => ({ ...verdictRow(plotId), recordDate: built.date, scheduleChecks: [{ ...CHECK, workLine: 'Pruning' }] })),
    } as DailyLog;
    await getDatabase().logs.put({ id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: 'me', isDeleted: 0 });
    server.records.set(log.id, { version: 1, plots: [G1, G2], anchor: [G1, G2], answered: true, splitStands: false, status: 'Draft' });
    asFirstKept.set(log.id, log);
    return log;
}

const edit = async (logId: string, updatedData: Partial<DailyLog>) => {
    const result = await updateLog({ logId, updatedData, actorId: 'me', reason: 'चूक' }, DexieLogsRepository.getInstance(), PROFILE);
    expect(result.success).toBe(true);
    return result;
};
const takeTheWaterOut = (logId: string) => edit(logId, { irrigation: [] });
/** A note with no id does not fit the wire contract: the edit stays on this phone and nothing is queued. */
const addNoteThatCannotBeSent = (logId: string) => edit(logId, { observations: [{ textRaw: 'पानं पिवळी', noteType: 'observation' } as never] });

/** आढावा, opened on the records' day, as the phone holds them now. */
async function openPage(...ids: string[]) {
    cleanup();
    const history = await Promise.all(ids.map(phoneLog));
    requestReflectDay(history[0].date);
    render(<ReflectPage history={history} crops={CROPS} tasks={[]} onUpdateTask={vi.fn()} navigate={vi.fn()} onOpenLog={vi.fn()} onSpeak={vi.fn()}
        sessionUserId="me" ownName="प्रकाश" farmRole="PrimaryOwner" operators={[]} />);
}
const said = (logId: string, plotId = G1) => screen.getByTestId(`plot-shared-context-crop-g:${plotId}-${logId}`).textContent ?? '';

beforeEach(async () => {
    await startAfresh(pushBatchMock);
    asFirstKept.clear();
    pullChangesMock.mockReset();
    pullChangesMock.mockImplementation(async (since: string) => {
        const sent = [...server.records].filter(([id, held]) => asFirstKept.has(id) && (since === '0' || held.version > 1));
        return {
            serverTimeUtc: AT, nextCursorUtc: AT, dailyLogs: await Promise.all(sent.map(([id]) => asTheServerHoldsIt(id))),
            farms: [], plots: [], cropCycles: [], attachments: [], costEntries: [], financeCorrections: [], dayLedgers: [], priceConfigs: [], plannedActivities: [], auditEvents: [],
        };
    });
    await getDatabase().scheduleSubscriptions.put({ id: 'sub-then', farmId: FARM, plotId: G1, cropCycleId: 'c', templateId: 'template-then', referenceDate: null, state: 'Active', adoptedAtUtc: 'x' });
});
afterEach(() => cleanup());

describe('B007 - the held-back schedule note is said only while his change is really waiting', () => {
    it('shown on each plot while the edit waits; gone, with no line, once the server refuses it', async () => {
        const { id } = await judged();
        await takeTheWaterOut(id);
        await openPage(id);
        await waitFor(() => expect(said(id, G1)).toContain(NOTE));
        expect(said(id, G2)).toContain(NOTE);

        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.InvalidCommand');
        await cycle();

        await waitFor(() => expect(said(id)).not.toContain(NOTE));
        await openPage(id);
        await waitFor(() => expect(said(id)).toContain('या प्लॉटवर'));
        await new Promise(resolve => setTimeout(resolve, 200));
        expect(said(id)).not.toContain('शेड्यूल');
    });

    it('discarding the refused edit reads the record again: the server\'s line is back', async () => {
        const { id } = await judged();
        await takeTheWaterOut(id);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.InvalidCommand');
        await cycle();
        const [refused] = await rows(SyncMutationName.ReviseLogContent);

        await ConflictResolutionService.discard(refused.clientRequestId);
        await cycle();

        await openPage(id);
        await waitFor(() => expect(said(id)).toContain(LINE));
        expect(said(id)).not.toContain(NOTE);
        expect((await phoneLog(id)).irrigation).toHaveLength(1); // the server's record, with the water he took out
    });

    it('once the server has the edit, the pull brings the line back in the note\'s place', async () => {
        const { id } = await judged();
        await takeTheWaterOut(id);

        await cycle();

        await openPage(id);
        await waitFor(() => expect(said(id)).toContain(LINE));
        expect(said(id)).not.toContain(NOTE);
    });

    it('is not said for an edit that was never queued, beside a record whose edit waits', async () => {
        const never = await judged();
        const waiting = await judged();
        const result = await addNoteThatCannotBeSent(never.id);
        expect(result.contentRevisionQueued).toBe(false);
        await takeTheWaterOut(waiting.id);

        await openPage(never.id, waiting.id);

        await waitFor(() => expect(said(waiting.id)).toContain(NOTE));
        expect(said(never.id)).not.toContain('शेड्यूल');
    });

    it('is not said once the edit is out of its tries', async () => {
        const { id } = await judged();
        await takeTheWaterOut(id);
        await openPage(id);
        await waitFor(() => expect(said(id)).toContain(NOTE));

        for (let attempt = 0; attempt < MAX_AUTO_RETRY_COUNT; attempt += 1) {
            server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.Unexpected');
            await cycle();
        }

        const [row] = await rows(SyncMutationName.ReviseLogContent);
        expect([row.status, row.retryCount]).toEqual(['FAILED', MAX_AUTO_RETRY_COUNT]);
        await waitFor(() => expect(said(id)).not.toContain('शेड्यूल'));
    });

    it('is not said while an earlier refused edit holds the record, though a later one waits', async () => {
        const { id } = await judged();
        await takeTheWaterOut(id);
        server.refuseOnce.set(SyncMutationName.ReviseLogContent, 'ShramSafal.LogContent.InvalidCommand');
        await cycle();
        network.online = false;
        await edit(id, { observations: [{ id: 'obs-2', textRaw: 'पानं पिवळी', noteType: 'observation' } as never] });
        const control = await judged();
        await takeTheWaterOut(control.id);

        await openPage(id, control.id);

        await waitFor(() => expect(said(control.id)).toContain(NOTE));
        expect(said(id)).not.toContain('शेड्यूल');
    });
});
