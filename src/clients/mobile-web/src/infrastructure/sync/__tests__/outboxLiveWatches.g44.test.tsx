// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G44 - Dexie (4.3.0) keeps a live copy of the outbox for a plain read made inside `liveQuery`; a request
 * queued twice (the second add is refused) then breaks that copy: the screen's watch stops being told and every later
 * outbox write throws an uncaught error. Each test here is one watch: queue the same request twice while it watches,
 * then change the outbox again, and the screen must follow. (The money screens: `ownCorrectionsWatch.gmoney.test.ts`.)
 *
 * The library's live copy lives as long as the test file, so each watch is proved red on its own (`-t`).
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, configure, render, renderHook, screen, waitFor } from '@testing-library/react';
import { liveQuery } from 'dexie';

vi.mock('../BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));
vi.mock('../../../i18n/LanguageContext', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));

import { getDatabase, resetDatabase } from '../../storage/DexieDatabase';
import type { MutationQueueItem } from '../../storage/DexieDatabase.types';
import { ACCESS_SCOPES_META_KEY } from '../../storage/accessScopeStore';
import { mutationQueue } from '../MutationQueue';
import { SyncMutationName, type SyncMutationType } from '../SyncMutationCatalog';
import { OwnBillApprovalSwitch } from '../../../features/finance/OwnBillApprovalSwitch';
import { MoneyPrivateSwitch } from '../../../features/recordAudience/MoneyPrivateSwitch';
import { getLocalFarmSetup } from '../../../features/profile/farmSetup/farmSetupLocal';
import { readFollowedByPlot } from '../../../features/scheduler/schedulePage/scheduleSubscriptions';
import { usePendingOwnSchedules } from '../../../features/scheduler/ownSchedule/useOwnSchedules';
import { readSeasonReview } from '../../../features/scheduler/ownSchedule/seasonReviewLocal';
import { useTakeState } from '../../../features/scheduler/ownSchedule/takeIntoMySchedule';
import { ownItemIdFor } from '../../../features/scheduler/ownSchedule/ownWorkPlan';

configure({ asyncUtilTimeout: 5000 });

const FARM = '3d030000-0000-4000-8000-000000000044';
const ME = 'a1a1a1a1-0000-4000-8000-000000000044';
const PLOT = 'b1b1b1b1-0000-4000-8000-000000000044';
const PLOT_2 = 'b2b2b2b2-0000-4000-8000-000000000044';
const OLD = 'c1c1c1c1-0000-4000-8000-000000000044';
const NEXT = 'c2c2c2c2-0000-4000-8000-000000000044';

const db = () => getDatabase();

const outboxRow = (mutationType: SyncMutationType, clientRequestId: string, payload: unknown): MutationQueueItem => ({
    deviceId: mutationQueue.getDeviceId(), clientRequestId, clientCommandId: clientRequestId, mutationType, payload,
    status: 'PENDING', createdAt: '2026-12-05T06:00:00.000Z', updatedAt: '2026-12-05T06:00:00.000Z', retryCount: 0,
});

/** The same request queued twice: the second add is refused by the outbox's own unique key, as `enqueue` meets it. */
async function queueTwice(mutationType: SyncMutationType, clientRequestId: string, payload: unknown): Promise<number> {
    const row = outboxRow(mutationType, clientRequestId, payload);
    const id = await db().mutationQueue.add({ ...row });
    await expect(db().mutationQueue.add({ ...row })).rejects.toThrow();
    return id as number;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 150));

/** A live watch of a plain read function, as its screen holds it. */
function watched<T>(read: () => Promise<T>): { latest: () => T | undefined; stop: () => void } {
    let value: T | undefined;
    const subscription = liveQuery(read).subscribe({ next: v => { value = v; } });
    return { latest: () => value, stop: () => subscription.unsubscribe() };
}

const scope = {
    farmId: FARM, ownRecordsOnly: false, seeMoney: true, seeWages: true, seeAttendance: true, seeTests: true,
    seeCompliance: true, seeFarmOverview: true,
};

beforeEach(async () => {
    await resetDatabase();
    await Promise.all(db().tables.map(t => t.clear()));
    await db().appMeta.put({ key: ACCESS_SCOPES_META_KEY, value: { receivedAtUtc: 'x', scopes: [scope] }, updatedAt: 'x' });
    await db().farms.put({ id: FARM, payload: { id: FARM, ownerUserId: ME }, updatedAt: 'T' });
});
afterEach(() => cleanup());

describe('G44 - a request queued twice leaves every outbox watch working', () => {
    it('his own schedules waiting to go (usePendingOwnSchedules)', async () => {
        const hook = renderHook(() => usePendingOwnSchedules());
        await settle();

        const id = await queueTwice(SyncMutationName.ScheduleCreate, 'g44-own-1', { scheduleTemplateId: 't-1', name: 'माझं' });
        await waitFor(() => expect(hook.result.current.map(r => r.kind)).toEqual(['waiting']));
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.OwnScheduleInvalid');

        await waitFor(() => expect(hook.result.current.map(r => r.kind)).toEqual(['refused']));
    });

    it('the own-bill approval switch', async () => {
        render(<OwnBillApprovalSwitch farmId={FARM} isPrimaryOwner />);
        const sw = await screen.findByTestId('own-bill-switch');
        expect(sw).toHaveAttribute('aria-checked', 'false');

        const id = await queueTwice(SyncMutationName.FarmOwnBillApprovalSet, 'g44-bill-1', { farmId: FARM, allowed: true });
        await waitFor(() => expect(screen.getByTestId('own-bill-switch')).toHaveAttribute('aria-checked', 'true'));
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.Forbidden');

        await waitFor(() => expect(screen.getByTestId('own-bill-switch')).toHaveAttribute('aria-checked', 'false'));
        expect(screen.queryByTestId('setup-waiting')).toBeNull();
    });

    it('the money-records-private switch', async () => {
        render(<MoneyPrivateSwitch farmId={FARM} selfUserId={ME} />);
        const sw = await screen.findByTestId('money-private-switch');
        expect(sw).toHaveAttribute('aria-checked', 'false');

        const id = await queueTwice(SyncMutationName.FarmMoneyPrivateSet, 'g44-private-1', { farmId: FARM, isPrivate: true });
        await waitFor(() => expect(screen.getByTestId('money-private-switch')).toHaveAttribute('aria-checked', 'true'));
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.Forbidden');

        await waitFor(() => expect(screen.getByTestId('money-private-switch')).toHaveAttribute('aria-checked', 'false'));
    });

    it('the farm setup page (a plot added on this phone)', async () => {
        const watch = watched(() => getLocalFarmSetup(db(), FARM));
        await settle();

        await queueTwice(SyncMutationName.CreatePlot, 'g44-plot-1', { farmId: FARM, plotId: PLOT });
        await waitFor(() => expect(watch.latest()?.farmPlotIds.has(PLOT)).toBe(true));
        await db().mutationQueue.add(outboxRow(SyncMutationName.CreatePlot, 'g44-plot-2', { farmId: FARM, plotId: PLOT_2 }));

        await waitFor(() => expect(watch.latest()?.farmPlotIds.has(PLOT_2)).toBe(true));
        watch.stop();
    });

    it('each plot\'s schedule choice waiting to go (readFollowedByPlot)', async () => {
        await db().scheduleSubscriptions.put({
            id: 'sub-1', farmId: FARM, plotId: PLOT, cropCycleId: NEXT, state: 'Active', pending: true,
            adoptedAtUtc: '2026-12-01T00:00:00Z', scheduleTemplateId: 'tpl-1',
        } as never);
        const watch = watched(() => readFollowedByPlot(db()));
        await waitFor(() => expect(watch.latest()?.get(PLOT)).toHaveLength(1));

        const id = await queueTwice(SyncMutationName.AdoptSchedule, `${SyncMutationName.AdoptSchedule}:sub-1`, { subscriptionId: 'sub-1' });
        await settle();
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.ScheduleNotChecked');

        await waitFor(() => expect((watch.latest()?.get(PLOT)?.[0] as { refused?: boolean } | undefined)?.refused).toBe(true));
        watch.stop();
    });

    it('the season-end review (readSeasonReview)', async () => {
        for (const [id, start] of [[OLD, '2025-10-01'], [NEXT, '2026-10-01']]) {
            await db().cropCycles.put({ id, farmId: FARM, plotId: PLOT, modifiedAtUtc: start, payload: { id, startDate: start } } as never);
        }
        await db().ownScheduleItems.put({
            id: ownItemIdFor(OLD, 'k1'), farmId: FARM, plotId: PLOT, cropCycleId: OLD, taskKey: 'k1', revision: 1, state: 'active',
            task: {
                taskKey: 'k1', name: 'फवारणी', kind: 'work', basis: 'stated', stageIndex: 0, order: 0, steps: [], products: [],
                timing: { timer: 'day', fromDay: 5, toDay: null, repeat: 'once' },
            },
            contentHash: 'h', origin: null, mainVersionId: null, updatedAtUtc: '2026-01-01T00:00:00Z',
        } as never);
        const watch = watched(() => readSeasonReview(FARM, PLOT, NEXT, []));
        await waitFor(() => expect(watch.latest()?.kind).toBe('ask'));

        const id = await queueTwice(SyncMutationName.OwnscheduleCarryForward, 'g44-carry-1', { fromCropCycleId: OLD, toCropCycleId: NEXT });
        await waitFor(() => expect(watch.latest()?.kind).toBe('queued'));
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.OwnScheduleInvalid');

        await waitFor(() => expect(watch.latest()?.kind).toBe('ask'));
        watch.stop();
    });

    it('a work being taken into his own schedule (useTakeState)', async () => {
        const hook = renderHook(() => useTakeState(NEXT, 'k1'));
        await waitFor(() => expect(hook.result.current).toEqual({ kind: 'none' }));

        const id = await queueTwice(SyncMutationName.ScheduleTakeTask, 'g44-take-1', { cropCycleId: NEXT, taskKey: 'k1' });
        await waitFor(() => expect(hook.result.current).toEqual({ kind: 'queued' }));
        await mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.OwnScheduleInvalid');

        await waitFor(() => expect(hook.result.current?.kind).toBe('refused'));
    });
});
