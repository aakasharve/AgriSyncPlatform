// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G11; audit 29 Nov A14; founder D-205 = 1, D-30, P1) - a task or reminder spoken inside ONE
 * record over several plots belongs to THOSE plots: not to the whole farm, and not to the first plot alone. The server
 * places it so (`SpokenReminders`); this phone's own copy, its lists and the demo list say the same.
 */
import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog, PlannedTask } from '../../../types';
import { rememberLogTasks } from '../../../app/helpers/rememberLogTasks';
import { getTaskCompletion } from '../../../shared/utils/dayState';
import { findConfirmableTaskCloses } from '../../logs/services/taskAutoClose';
import { getLocalPlannedWork } from '../data/plannedWorkStore';
import { mirrorSpokenReminders } from '../data/spokenMirror';
import { plannedWorkAsTasks } from '../data/plannedWorkAsTasks';
import { useOneTaskList } from '../data/useOneTaskList';

const FARM = '55555555-5555-4555-8555-555555555551';
const ME = '22222222-2222-4222-8222-222222222222';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const P3 = '44444444-4444-4444-8444-444444444443';
const LOG = '66666666-6666-4666-8666-666666666661';
const DAY = '2026-11-08';
const NOW = '2026-11-08T05:00:00.000Z';

const item = (id: string, title: string, over: Record<string, unknown> = {}) => ({
    id, title, status: 'pending', priority: 'normal', sourceType: 'ai_extracted', plotId: 'FARM_GLOBAL', createdAt: NOW, ...over,
});
const logOver = (plotIds: string[], plannedTasks: unknown[], over: Partial<DailyLog> = {}): DailyLog => ({
    id: LOG,
    date: DAY,
    context: { selection: [{ cropId: 'cane', cropName: 'ऊस', selectedPlotIds: plotIds, selectedPlotNames: plotIds }] },
    meta: { createdAtISO: NOW, farmId: FARM },
    fullTranscript: 'उद्या पाणी द्यायचं',
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [],
    plannedTasks,
    ...over,
} as unknown as DailyLog);

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.plannedWork.clear(), db.mutationQueue.clear(), db.appMeta.clear(), db.plots.clear()]);
    for (const id of [P1, P2, P3]) await db.plots.put({ id, payload: { id, farmId: FARM, name: id }, modifiedAtUtc: NOW } as never);
});

const mirrored = async (log: DailyLog) => {
    await mirrorSpokenReminders([log], ME, NOW);
    return getLocalPlannedWork(FARM);
};

describe('this phone\'s own copy of a spoken reminder, before the server answers', () => {
    it('stands on every plot of the record, as the server will make it', async () => {
        const [held] = await mirrored(logOver([P1, P2], [item('t1', 'पाणी द्यायचं')]));
        expect(held).toMatchObject({ scope: 'MultiPlot', plotIds: [P1, P2], sourcePlotId: null });
        expect(held.plots.map(p => p.status)).toEqual(['Pending', 'Pending']);

        const [task] = plannedWorkAsTasks(await getLocalPlannedWork(FARM), ME);
        expect(task.plotIds).toEqual([P1, P2]);
    });

    it('stands on the one plot of the record that the item itself names', async () => {
        const [held] = await mirrored(logOver([P1, P2], [item('t1', 'पाणी द्यायचं', { plotId: P2 })]));
        expect(held).toMatchObject({ scope: 'Plot', plotIds: [P2] });
        expect(plannedWorkAsTasks(await getLocalPlannedWork(FARM), ME)[0]).toMatchObject({ plotId: P2 });
    });

    it('claims no plot of the record for an item said about another place', async () => {
        const [held] = await mirrored(logOver([P1, P2], [item('t1', 'पाणी द्यायचं', { plotId: P3 })]));
        expect(held).toMatchObject({ scope: 'Unspecified', plotIds: [] });
    });

    it('claims no plot while the record\'s place is not decided (D-204)', async () => {
        const undecided = item('t1', 'पाणी द्यायचं', { placeKind: 'otherPlace', placeAnchor: [P1, P2] });
        const [held] = await mirrored(logOver([P1, P2], [undecided]));
        expect(held).toMatchObject({ scope: 'Unspecified', plotIds: [], sourcePlotId: null });
    });

    it('is as before for a record of one plot', async () => {
        const [held] = await mirrored(logOver([P1], [item('t1', 'पाणी द्यायचं', { plotId: P1 })]));
        expect(held).toMatchObject({ scope: 'Unspecified', plotIds: [], sourcePlotId: P1 });
        expect(plannedWorkAsTasks(await getLocalPlannedWork(FARM), ME)[0].plotIds).toBeUndefined();
    });
});

describe('the demo list (never sent to a server)', () => {
    it('keeps a several-plot record\'s task on those plots', () => {
        let held: PlannedTask[] = [];
        rememberLogTasks(true, next => { held = typeof next === 'function' ? next(held) : next; }, [logOver([P1, P2], [item('t1', 'पाणी द्यायचं')])]);
        expect(held.map(t => t.plotIds)).toEqual([[P1, P2]]);
    });
});

describe('the count and the close offer of a task that stands on several plots', () => {
    const onBoth = {
        id: 't9', title: 'पाणी द्यायचं', plotId: P1, plotIds: [P1, P2], dueDate: DAY, priority: 'normal', status: 'pending',
        sourceType: 'manual', createdAt: NOW,
    } as PlannedTask;

    it('is counted when any one of its plots is in view, and not for another plot', () => {
        const pending = (plot: string) => getTaskCompletion([onBoth], DAY, { selectedPlotIds: [plot] }).pending;
        expect([pending(P1), pending(P2), pending(P3)]).toEqual([1, 1, 0]);
    });

    it('is offered for closing only by a record that covers every one of its plots (a close finishes all of them)', () => {
        const saved = (plots: string[]) => logOver(plots, [], { cropActivities: [{ id: 'a', title: 'पाणी द्यायचं', status: 'completed' }] as never });
        const offered = (plots: string[]) => findConfirmableTaskCloses([onBoth], saved(plots), DAY).length;
        expect([offered([P1]), offered([P2]), offered([P1, P2]), offered([P2, P1, P3])]).toEqual([0, 0, 1, 1]);
    });
});

describe('a task that stands on several plots, saved from a list', () => {
    it('is created on those plots', async () => {
        const { result } = renderHook(() => useOneTaskList({
            farmId: FARM, userId: ME, isDemoMode: false, knownPlotIds: new Set([P1, P2]),
            demo: { tasks: [], save: () => undefined, update: () => undefined },
        }));
        act(() => result.current.save({
            id: '77777777-7777-4777-8777-777777777771', title: 'पाणी द्यायचं', plotId: 'FARM_GLOBAL', plotIds: [P1, P2],
            priority: 'normal', status: 'pending', sourceType: 'manual', createdAt: NOW,
        }));
        await waitFor(async () => {
            const [queued] = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.PlannedworkCreate).toArray();
            expect(queued?.payload).toMatchObject({ scope: 'MultiPlot', plotIds: [P1, P2] });
        }, { timeout: 10000 });
    });
});
