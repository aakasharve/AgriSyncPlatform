/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 2) - a spoken correction of a planned item ("उद्या नाही, परवा खत द्यायचं") must leave ONE to-do "खत देणे",
 * dated the day after tomorrow, with no undated twin; and the Home count ("N कामे चालू") must equal the to-do list.
 * The real merge, the real factory, the real mirror over a fake-indexeddb phone database, the real list model.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile, PlannedTask } from '../../../types';
import { keepPlannedIds, mergeCorrection, spokenAsLog } from '../../logs/components/correction/correctionModel';
import { saveSpokenCorrection } from '../../logs/components/correction/saveCorrection';
import { reminderTasksOf } from '../../../core/domain/helpers/plannedTaskTags';
import { buildTodoList, isHeldByList, mergeTasks, tickableIds } from '../../reflect/overview/todoModel';
import { getLocalPlannedWork } from '../data/plannedWorkStore';
import { plannedWorkAsTasks } from '../data/plannedWorkAsTasks';
import { spokenTaskId } from '../data/plannedWorkIds';
import { mirrorSpokenReminders } from '../data/spokenMirror';
import { isOpenTask } from '../planCardModel';

const FARM = '55555555-5555-4555-8555-555555555551';
const ME = '22222222-2222-4222-8222-222222222222';
const OTHER = '11111111-1111-4111-8111-111111111111';
const PLOT = '44444444-4444-4444-8444-444444444441';
const LOG = '66666666-6666-4666-8666-666666666661';
const DAY = '2026-11-30';
const TOMORROW = '2026-12-01';
const DAY_AFTER = '2026-12-02';

let n = 0;
const idGen = { generate: () => `new-${++n}` };
const clock = { nowISO: () => `${DAY}T10:00:00.000Z`, now: () => new Date(`${DAY}T10:00:00.000Z`), nowEpoch: () => Date.parse(`${DAY}T10:00:00.000Z`) } as never;
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', color: 'bg-purple-500', supportedTasks: [], workflow: [], plots: [{ id: PLOT, name: 'द्राक्ष 1', baseline: {}, schedule: {} }] }] as unknown as CropProfile[];
const PROFILE = { activeOperatorId: 'me', operators: [{ id: 'me', name: 'मी', role: 'PRIMARY_OWNER' }], trust: {} } as unknown as FarmerProfile;

const OLD_TASK = { id: 't-old', title: 'खत देणे', status: 'pending', priority: 'normal', sourceType: 'ai_extracted', dueHint: 'उद्या', dueDate: TOMORROW, plotId: 'FARM_GLOBAL', cropId: 'FARM_GLOBAL', createdAt: '' } as unknown as PlannedTask;

const savedLog = (over: Partial<DailyLog> = {}): DailyLog => ({
    id: LOG, date: DAY,
    context: { selection: [{ cropId: 'grape', cropName: 'Grapes', selectedPlotIds: [PLOT], selectedPlotNames: ['द्राक्ष 1'] }] },
    meta: { createdAtISO: `${DAY}T05:00:00.000Z`, farmId: FARM, createdByOperatorId: 'me' },
    dayOutcome: 'WORK_RECORDED', fullTranscript: 'फवारणी केली, उद्या खत द्यायचं',
    cropActivities: [{ id: 'a', title: 'फवारणी' }], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [],
    observations: [{ id: 'o-old', noteType: 'reminder', textRaw: 'खत देणे', tags: ['planned_task'], plotId: 'FARM_GLOBAL', dateKey: DAY, timestamp: '', source: 'voice', severity: 'normal' }],
    plannedTasks: [OLD_TASK],
    ...over,
} as unknown as DailyLog);

/** The correction parse of case 7, as the server answered it: one planned task "खत देणे", dueHint "परवा". */
const CORRECTION: AgriLogResponse = {
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
    fullTranscript: 'उद्या नाही, परवा खत द्यायचं',
    plannedTasks: [{ title: 'खत देणे', dueHint: 'परवा', category: 'general', sourceText: 'परवा खत द्यायचं', systemInterpretation: '' }],
} as unknown as AgriLogResponse;

const corrected = (log: DailyLog) => {
    const fresh = spokenAsLog(CORRECTION, log, { crops: CROPS, profile: PROFILE, clock, idGen })!;
    return mergeCorrection(log, CORRECTION, fresh, idGen);
};

/** The to-do list exactly as `ReflectPage` builds it: the store's tasks, then the day's log items the list does not already hold. */
const todoListOf = (store: PlannedTask[], logs: DailyLog[]) => {
    const fromLogs = logs.flatMap(l => reminderTasksOf(l.plannedTasks).filter(t => !isHeldByList(store, l.id, t, spokenTaskId(l.id, t.id))));
    return buildTodoList({ tasks: mergeTasks(store, fromLogs), storeIds: tickableIds(store), crops: CROPS, scope: { viewCrops: [], viewPlots: {} } as never, wholeFarm: true, todayKey: DAY });
};

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([db.plannedWork.clear(), db.mutationQueue.clear(), db.appMeta.clear(), db.plots.clear()]);
    await db.plots.put({ id: PLOT, payload: { id: PLOT, farmId: FARM, name: 'द्राक्ष 1' }, modifiedAtUtc: '2026-10-01T00:00:00.000Z' } as never);
});

describe('the merge keeps the planned item it corrects', () => {
    it('"उद्या नाही, परवा खत द्यायचं": the SAME item id, and "परवा" is the day after tomorrow of the log\'s day', () => {
        const m = corrected(savedLog());
        expect(m.after.plannedTasks).toHaveLength(1);
        expect(m.after.plannedTasks![0]).toMatchObject({ id: 't-old', title: 'खत देणे', dueHint: 'परवा', dueDate: DAY_AFTER });
        expect(m.replaced).toEqual(['plannedTasks', 'observations']);
    });

    it('a title he did not say before gets its own new id; titles match trimmed, one-to-one, in the order said', () => {
        const old = [OLD_TASK, { ...OLD_TASK, id: 't-old-2' }];
        const fresh = [
            { ...OLD_TASK, id: 'f1', title: ' खत देणे ', dueHint: 'परवा', dueDate: undefined },
            { ...OLD_TASK, id: 'f2', dueHint: undefined, dueDate: undefined },
            { ...OLD_TASK, id: 'f3', dueHint: 'नंतर', dueDate: undefined },
            { ...OLD_TASK, id: 'f4', title: 'फवारणी करणे', dueHint: 'उद्या', dueDate: undefined },
        ] as PlannedTask[];
        const out = keepPlannedIds(old, fresh, DAY);
        expect(out.map(t => [t.id, t.dueDate])).toEqual([['t-old', DAY_AFTER], ['t-old-2', undefined], ['f3', undefined], ['f4', TOMORROW]]);
    });
});

describe('the reminder on this phone follows the correction - one row, re-dated, never a second', () => {
    it('his own reminder (still this phone\'s copy) moves from उद्या to परवा in place', async () => {
        const log = savedLog();
        await mirrorSpokenReminders([log], ME);
        expect((await getLocalPlannedWork(FARM)).map(t => [t.id, t.plannedDate])).toEqual([[spokenTaskId(LOG, 't-old'), TOMORROW]]);

        const after = corrected(log).after;
        expect(await mirrorSpokenReminders([after], ME, undefined, { redate: true })).toBe(1);
        const rows = await getLocalPlannedWork(FARM);
        expect(rows.map(t => [t.id, t.title, t.plannedDate, t.status])).toEqual([[spokenTaskId(LOG, 't-old'), 'खत देणे', DAY_AFTER, 'Open']]);
    });

    it('the server\'s row of his own open reminder is re-dated too; another person\'s, a cancelled one, or a save without `redate` is left alone', async () => {
        const log = savedLog();
        const after = corrected(log).after;
        const db = getDatabase();
        const asServerRow = async (over: Record<string, unknown>) => {
            await db.plannedWork.clear();
            await mirrorSpokenReminders([log], ME);
            const [row] = await db.plannedWork.toArray();
            await db.plannedWork.put({ ...row, mirror: undefined, ...over } as never);
        };
        const dateNow = async () => (await db.plannedWork.toArray()).map(r => r.plannedDate);

        await asServerRow({ createdByUserId: ME.toUpperCase() });
        await mirrorSpokenReminders([after], ME, undefined, { redate: true });
        expect(await dateNow()).toEqual([DAY_AFTER]);

        await asServerRow({ createdByUserId: OTHER });
        await mirrorSpokenReminders([after], ME, undefined, { redate: true });
        expect(await dateNow()).toEqual([TOMORROW]);

        await asServerRow({ createdByUserId: ME, status: 'Cancelled' });
        await mirrorSpokenReminders([after], ME, undefined, { redate: true });
        expect(await dateNow()).toEqual([TOMORROW]);

        await asServerRow({ createdByUserId: ME });
        expect(await mirrorSpokenReminders([after], ME)).toBe(0);
        expect(await dateNow()).toEqual([TOMORROW]);
    });

    it('"जतन करा" calls the follow step with the saved entry only when planned work changed', async () => {
        const log = savedLog();
        const merge = corrected(log);
        const followed: DailyLog[] = [];
        const deps = {
            updateLog: async (_id: string, updates: Partial<DailyLog>) => ({ success: true, log: { ...log, ...updates } }) as never,
            setHistory: () => undefined, profile: PROFILE, language: 'mr' as const, followReminders: (saved: DailyLog) => { followed.push(saved); },
        };
        expect(await saveSpokenCorrection(deps, log, merge.updates)).toEqual({ ok: true });
        expect(followed.map(l => l.plannedTasks?.map(t => [t.id, t.dueDate]))).toEqual([[['t-old', DAY_AFTER]]]);
        await saveSpokenCorrection(deps, log, { cropActivities: [] });
        expect(followed).toHaveLength(1);
    });
});

describe('करायची कामे after the correction: ONE "खत देणे", dated परवा, and the Home count equals the list', () => {
    it('the corrected entry and its re-dated reminder are one to-do', async () => {
        const log = savedLog();
        await mirrorSpokenReminders([log], ME);
        const after = corrected(log).after;
        await mirrorSpokenReminders([after], ME, undefined, { redate: true });

        const rows = await getLocalPlannedWork(FARM);
        const list = todoListOf(plannedWorkAsTasks(rows, ME), [after]);
        const all = [...list.late, ...list.today, ...list.later, ...list.noDate, ...list.done];
        expect(all.map(i => [i.title, i.group, i.task.dueDate, i.canToggle])).toEqual([['खत देणे', 'later', DAY_AFTER, true]]);
        expect(list.noDate).toEqual([]);
        // Home's "N कामे चालू" (PlanDoor, kind 'plan'): the open rows of the same store.
        expect(list.openCount).toBe(rows.filter(isOpenTask).length);
        expect(list.openCount).toBe(1);
    });

    it('an entry whose item was re-keyed by an older correction (new id, no date) is still the reminder of the same log with the same words: no twin', async () => {
        const log = savedLog();
        await mirrorSpokenReminders([log], ME);
        const rows = await getLocalPlannedWork(FARM);
        const store = plannedWorkAsTasks(rows, ME);
        const rekeyed = savedLog({ plannedTasks: [{ ...OLD_TASK, id: 't-rekeyed', title: 'खत देणे ', dueDate: undefined }] });

        const list = todoListOf(store, [rekeyed]);
        expect(list.total).toBe(1);
        expect(list.noDate).toEqual([]);
        expect(list.openCount).toBe(rows.filter(isOpenTask).length);

        // Other words, or the same words in ANOTHER log, are a to-do of their own (nothing real is hidden).
        const otherWords = savedLog({ plannedTasks: [{ ...OLD_TASK, id: 't-x', title: 'फवारणी करणे' }] });
        expect(todoListOf(store, [otherWords]).total).toBe(2);
        const otherLog = savedLog({ id: '66666666-6666-4666-8666-666666666662', plannedTasks: [{ ...OLD_TASK, id: 't-y' }] });
        expect(todoListOf(store, [otherLog]).total).toBe(2);
    });
});
