// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G49 review 5 Dec; doctrine P4, P10) - a schedule choice that never left the phone (it had no crop
 * season then) is sent when he chooses again, and a day HE TYPED goes with it; and the day the editor may show for a plot
 * is only the one the server will count from, '' where the phone cannot know it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => undefined) } }));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { ScheduleSubscriptionRow } from '../../../../infrastructure/storage/scheduleSubscriptionRow';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { registerNewPlotOnServer } from '../../../sync/plots/registerNewPlotOnServer';
import { editorDayZero } from '../editorDayZero';
import { saveScheduleChoice } from '../saveScheduleChoice';
import { plot } from './scheduleFixtures';

const FARM = '11111111-1111-4111-8111-111111111111';
const PLOT = 'aaaaaaaa-0000-4000-8000-000000000001';
const CYCLE = 'cccccccc-0000-4000-8000-000000000001';
const ONE = '10000000-0000-4000-8000-0000000000a1';
const TWO = '10000000-0000-4000-8000-0000000000a2';
const THREE = '10000000-0000-4000-8000-0000000000a3';
const SERVER_SUB = 'dddddddd-0000-4000-8000-0000000000b1';
const SEASON = '2026-10-17';
const TYPED = '2026-10-12';

const db = () => getDatabase();
const rows = () => db().scheduleSubscriptions.toArray();
const queue = async () => (await db().mutationQueue.toArray())
    .filter(r => r.mutationType === SyncMutationName.AdoptSchedule || r.mutationType === SyncMutationName.MigrateSchedule)
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
const sentPayload = async () => (await queue())[0].payload as Record<string, unknown>;

async function seedSeason() {
    await db().plots.put({ id: PLOT, farmId: FARM, payload: { id: PLOT, farmId: FARM, name: 'A' }, updatedAt: '2026-10-01T00:00:00Z' });
    await db().cropCycles.put({ id: CYCLE, farmId: FARM, plotId: PLOT, updatedAt: '2026-10-01T00:00:00Z', payload: { id: CYCLE, farmId: FARM, plotId: PLOT, cropName: 'Grapes', stage: 'x', startDate: SEASON } });
}
const serverRow = (over: Partial<ScheduleSubscriptionRow> = {}): ScheduleSubscriptionRow =>
    ({ id: SERVER_SUB, farmId: FARM, plotId: PLOT, cropCycleId: CYCLE, templateId: ONE, referenceDate: '2026-10-05', state: 'Active', adoptedAtUtc: '2026-10-05T00:00:00Z', ...over });

beforeEach(async () => {
    await resetDatabase();
    await Promise.all([db().mutationQueue.clear(), db().scheduleSubscriptions.clear(), db().plots.clear(), db().cropCycles.clear(), db().appMeta.clear(), db().uiPrefs.clear()]);
});
afterEach(() => vi.restoreAllMocks());

describe('a choice that never left the phone', () => {
    it('chosen again while it still cannot go: nothing new is made', async () => {
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: TYPED }]);
        const again = await saveScheduleChoice([{ plotId: PLOT, templateId: ONE }]);
        expect(again.unchanged).toEqual([PLOT]);
        expect(await rows()).toHaveLength(1);
    });

    it('chosen again once the season is there: it is sent, under the same id, even with no day to name', async () => {
        const first = await saveScheduleChoice([{ plotId: PLOT, templateId: ONE }]);
        await seedSeason();
        const again = await saveScheduleChoice([{ plotId: PLOT, templateId: ONE }]);
        expect(again.queued).toEqual([PLOT]);
        expect(again.subscriptionIds[PLOT]).toBe(first.subscriptionIds[PLOT]);
        expect(await sentPayload()).not.toHaveProperty('referenceDate');
        expect(await rows()).toHaveLength(1);
    });

    it('his typed day stays his through a switch made while nothing can go, and goes up with the choice that is sent', async () => {
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: TYPED }]);
        await saveScheduleChoice([{ plotId: PLOT, templateId: TWO }]);
        await seedSeason();
        await saveScheduleChoice([{ plotId: PLOT, templateId: TWO }]);

        expect((await queue()).map(r => r.mutationType)).toEqual([SyncMutationName.AdoptSchedule]);
        expect(await sentPayload()).toMatchObject({ scheduleTemplateId: TWO, referenceDate: TYPED });
        const kept = await rows();
        expect(kept.map(r => [r.templateId, r.cropCycleId, r.referenceDate, r.replacesId])).toEqual([[TWO, CYCLE, TYPED, undefined]]); // the one it replaced is gone
    });

    it('a day typed later wins over the one held', async () => {
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: TYPED }]);
        await seedSeason();
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: '2026-10-14' }]);
        expect(await sentPayload()).toMatchObject({ referenceDate: '2026-10-14' });
    });

    it('a day the one-time upload carried (not typed) is not sent as typed; the phone then shows what the server will count', async () => {
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: '2026-09-01', carryOver: true }]);
        await seedSeason();
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE }]);
        expect(await sentPayload()).not.toHaveProperty('referenceDate');
        expect((await rows())[0].referenceDate).toBeNull();
    });

    it('one that stands in for a server row is sent as a switch from that row', async () => {
        await seedSeason();
        await db().scheduleSubscriptions.put(serverRow());
        await saveScheduleChoice([{ plotId: PLOT, templateId: 'tpl_on_this_phone_only' }]); // cannot go
        await saveScheduleChoice([{ plotId: PLOT, templateId: TWO }]);
        expect((await queue()).map(r => r.mutationType)).toEqual([SyncMutationName.MigrateSchedule]);
        expect(await sentPayload()).toMatchObject({ fromSubscriptionId: SERVER_SUB, newScheduleTemplateId: TWO });
        expect(await sentPayload()).not.toHaveProperty('referenceDate');
        const pending = (await rows()).filter(r => r.pending);
        expect(pending.map(r => [r.templateId, r.replacesId, r.referenceDate])).toEqual([[TWO, SERVER_SUB, '2026-10-05']]);
    });
});

describe('the day the editor may show for a plot', () => {
    it('a plot of this phone only (no server id) is not the server\'s to count', async () => {
        expect(await editorDayZero(db(), 'plot-1')).toBeNull();
    });

    it('a plot made on this phone, on its way: the start he gave it', async () => {
        await registerNewPlotOnServer({ plot: plot({ id: PLOT, startDate: '2026-10-19', baseline: { totalArea: 2, unit: 'Acre' } as never }), cropName: 'Grapes', farmId: FARM });
        expect(await editorDayZero(db(), PLOT)).toBe('2026-10-19');
    });

    it('no season on the phone: unknown', async () => {
        expect(await editorDayZero(db(), PLOT)).toBe('');
    });

    it('a choice the server refused: unknown', async () => {
        await seedSeason();
        const made = await saveScheduleChoice([{ plotId: PLOT, templateId: THREE, referenceDate: TYPED }]);
        const [request] = await queue();
        await db().mutationQueue.update(request.id!, { status: 'REJECTED_USER_REVIEW' });
        expect(made.queued).toEqual([PLOT]);
        expect(await editorDayZero(db(), PLOT)).toBe('');
    });

    it('a choice on its way names its day, else the season\'s start', async () => {
        await seedSeason();
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE }]);
        expect(await editorDayZero(db(), PLOT)).toBe(SEASON);
    });

    it('a typed day still held on the phone is the one it will count from', async () => {
        await saveScheduleChoice([{ plotId: PLOT, templateId: ONE, referenceDate: TYPED }]);
        expect(await editorDayZero(db(), PLOT)).toBe(TYPED);
    });
});
