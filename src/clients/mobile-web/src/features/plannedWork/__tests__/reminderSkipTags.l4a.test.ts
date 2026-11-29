// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (findings C1, C7, D1) - a planned item the server tagged `saidAsDone` (he said the work was DONE) or
 * `taskWordsMissing` (the AI wrote a task he never said) is not a reminder on this phone, on any path:
 *
 *   - the tag survives the phone's reading of the answer (the strict schema and the raw path) and the log factory, so the document the
 *     phone sends still says it (the server's own projection reads that document);
 *   - no local reminder (`projectSpokenReminders`, the `plannedWork` mirror), no reminder note, no demo-list to-do, no plan-form title;
 *   - an untagged item gives exactly the reminder it gave before, and a tag that is `false` is no tag (P11).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LogFactory } from '../../../core/domain/LogFactory';
import type { Clock } from '../../../core/domain/services/Clock';
import { isNotAReminder, plannedTaskTagsOf, reminderTasksOf } from '../../../core/domain/helpers/plannedTaskTags';
import { PlannedTaskDraftSchema } from '../../../domain/ai/contracts/AgriLogResponseSchema';
import { normalizeParsedLog } from '../../../infrastructure/ai/BackendAiClient.helpers';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { CropProfile, DailyLog, FarmerProfile, LogScope, PlannedTask } from '../../../types';
import { logContentFor } from '../../logs/services/logContentPayload';
import { rememberLogTasks } from '../../../app/helpers/rememberLogTasks';
import { spokenTaskId } from '../data/plannedWorkIds';
import { mirrorSpokenReminders } from '../data/spokenMirror';
import { projectSpokenReminders } from '../data/spokenReminders';

const LOG = '66666666-6666-4666-8666-666666666661';
const FARM = '55555555-5555-4555-8555-555555555551';
const DAY = '2026-11-08';
const PLOT = '44444444-4444-4444-8444-444444444441';

const DONE = { id: 'a', title: 'पाणी देणे', saidAsDone: true };
const INVENTED = { id: 'b', title: 'सुतळी खरेदी करणे', taskWordsMissing: true };
const REAL = { id: 'c', title: 'खत टाकणे', dueHint: 'उद्या', sourceType: 'ai_extracted' };
const REAL_REMINDER = { id: spokenTaskId(LOG, 'c'), itemKey: 'c', title: 'खत टाकणे', dueDate: '2026-11-09', namedPlotId: null, itemSourceType: 'ai_extracted' };

describe('the one reading of the two tags', () => {
    it('only the literal true is a tag', () => {
        expect(isNotAReminder(DONE)).toBe(true);
        expect(isNotAReminder(INVENTED)).toBe(true);
        expect(isNotAReminder(REAL)).toBe(false);
        expect(isNotAReminder({ title: 'x', saidAsDone: false, taskWordsMissing: false })).toBe(false);
        expect(isNotAReminder({ title: 'x', saidAsDone: 'true', taskWordsMissing: 1 })).toBe(false);
        expect(isNotAReminder(null)).toBe(false);
    });

    it('reminderTasksOf keeps the untagged items, in order; nothing in, nothing out', () => {
        expect(reminderTasksOf([DONE, REAL, INVENTED])).toEqual([REAL]);
        expect(reminderTasksOf(undefined)).toEqual([]);
    });

    it('plannedTaskTagsOf adds nothing to an untagged item', () => {
        expect(plannedTaskTagsOf(REAL)).toEqual({});
        expect(plannedTaskTagsOf({ saidAsDone: false })).toEqual({});
        expect(plannedTaskTagsOf(DONE)).toEqual({ saidAsDone: true });
        expect(plannedTaskTagsOf(INVENTED)).toEqual({ taskWordsMissing: true });
    });
});

describe('the local reminder projection (the phone\'s twin of the server\'s)', () => {
    it('an item tagged saidAsDone gives no reminder', () => {
        expect(projectSpokenReminders(LOG, DAY, { plannedTasks: [DONE] })).toEqual([]);
    });

    it('an item tagged taskWordsMissing gives no reminder', () => {
        expect(projectSpokenReminders(LOG, DAY, { plannedTasks: [INVENTED] })).toEqual([]);
    });

    it('an untagged item gives exactly the reminder it gave before, also next to tagged ones', () => {
        expect(projectSpokenReminders(LOG, DAY, { plannedTasks: [REAL] })).toEqual([REAL_REMINDER]);
        expect(projectSpokenReminders(LOG, DAY, { plannedTasks: [DONE, REAL, INVENTED] })).toEqual([REAL_REMINDER]);
    });

    it('a tag that is false is no tag', () => {
        expect(projectSpokenReminders(LOG, DAY, { plannedTasks: [{ ...REAL, saidAsDone: false, taskWordsMissing: false }] })).toEqual([REAL_REMINDER]);
    });
});

// ---- the whole phone path: the server's answer -> the phone's reading -> the log -> the document -> the mirror -----------------------

const FIXED_ISO = '2026-07-13T06:00:00.000Z';
const fixedClock: Clock = { now: () => new Date(FIXED_ISO), nowISO: () => FIXED_ISO, nowEpoch: () => new Date(FIXED_ISO).getTime() };
const profile = { activeOperatorId: 'owner', trust: { reviewPolicy: 'AUTO_APPROVE_ALL', requirePinForVerification: false }, operators: [] } as unknown as FarmerProfile;
const crops = [{
    id: 'crop-grapes', name: 'Grapes', iconName: 'grapes', color: 'purple',
    plots: [{ id: 'plot-a', name: 'Plot A', baseline: { unit: 'Acre' } }], supportedTasks: [], workflow: [],
}] as unknown as CropProfile[];
const onePlot: LogScope = { selectedPlotIds: ['plot-a'], selectedCropIds: ['crop-grapes'], mode: 'single', applyPolicy: 'broadcast' };
const wholeFarm: LogScope = { selectedPlotIds: [], selectedCropIds: ['FARM_GLOBAL'], mode: 'single', applyPolicy: 'broadcast' };

const SAID = 'नेहमीप्रमाणे पाणी दिलं सुतळीला सव्वाशे रुपये लागले उद्या खत टाकायचं आहे';
/** A live answer's shape: no ids on the items and a scalar confidence, so the strict schema fails and the raw payload is used. */
const liveAnswer = () => ({
    summary: '', dayOutcome: 'WORK_RECORDED', confidence: 0.9, fullTranscript: SAID,
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [],
    plannedTasks: [
        { title: 'पाणी देणे', category: 'general', sourceText: 'पाणी दिलं', systemInterpretation: '', saidAsDone: true },
        { title: 'सुतळी खरेदी करणे', category: 'procurement', sourceText: '', systemInterpretation: '', taskWordsMissing: true },
        { title: 'खत टाकणे', dueHint: 'उद्या', category: 'general', sourceText: 'उद्या खत टाकायचं आहे', systemInterpretation: '' },
    ],
    missingSegments: [],
});
const byTitle = (log: DailyLog, title: string): PlannedTask => log.plannedTasks!.find(t => t.title === title)!;

describe('the tags survive the phone\'s reading of the answer', () => {
    it('the raw path (a live answer fails the strict schema) keeps both keys', () => {
        const read = normalizeParsedLog(liveAnswer());
        expect(read.plannedTasks!.map(t => [t.title, t.saidAsDone, t.taskWordsMissing])).toEqual([
            ['पाणी देणे', true, undefined], ['सुतळी खरेदी करणे', undefined, true], ['खत टाकणे', undefined, undefined],
        ]);
    });

    it('the strict schema accepts both keys as booleans and keeps them; an item with neither parses as before', () => {
        const base = { title: 'x', category: 'general', sourceText: '', systemInterpretation: '' };
        expect(PlannedTaskDraftSchema.parse({ ...base, saidAsDone: true })).toEqual({ ...base, saidAsDone: true });
        expect(PlannedTaskDraftSchema.parse({ ...base, taskWordsMissing: true })).toEqual({ ...base, taskWordsMissing: true });
        expect(PlannedTaskDraftSchema.parse(base)).toEqual(base);
    });
});

describe.each([['on a plot', onePlot], ['on the whole farm', wholeFarm]] as const)('a voice log %s', (_name, scope) => {
    const make = (): DailyLog =>
        LogFactory.createFromVoiceResult(normalizeParsedLog(liveAnswer()), scope, crops, profile, undefined, undefined, fixedClock, undefined, true)[0];

    it('keeps all three items in the log (P8), each tagged item with its tag and the untagged one with none', () => {
        const log = make();
        expect(log.plannedTasks!.map(t => t.title)).toEqual(['पाणी देणे', 'सुतळी खरेदी करणे', 'खत टाकणे']);
        expect(byTitle(log, 'पाणी देणे').saidAsDone).toBe(true);
        expect(byTitle(log, 'सुतळी खरेदी करणे').taskWordsMissing).toBe(true);
        expect('saidAsDone' in byTitle(log, 'खत टाकणे')).toBe(false);
        expect('taskWordsMissing' in byTitle(log, 'खत टाकणे')).toBe(false);
    });

    it('writes a reminder note for the untagged item only, worded as before', () => {
        const notes = (make().observations ?? []).filter(o => o.noteType === 'reminder');
        expect(notes.map(o => [o.textRaw, o.textCleaned, o.tags])).toEqual([['खत टाकणे', 'Reminder: खत टाकणे (Extracted from Voice)', ['planned_task']]]);
    });

    it('the document the phone sends still says the tags, and projects the one reminder', () => {
        const log = make();
        const outcome = logContentFor(log, { evenIfEmpty: false });
        expect(outcome.kind).toBe('content');
        const sent = (outcome as { content: { plannedTasks: Array<Record<string, unknown>> } }).content.plannedTasks;
        expect(sent.map(t => [t.title, t.saidAsDone, t.taskWordsMissing])).toEqual([
            ['पाणी देणे', true, undefined], ['सुतळी खरेदी करणे', undefined, true], ['खत टाकणे', undefined, undefined],
        ]);
        const real = byTitle(log, 'खत टाकणे');
        expect(projectSpokenReminders(log.id, '2026-07-13', { plannedTasks: sent })).toEqual([
            { id: spokenTaskId(log.id, real.id), itemKey: real.id, title: 'खत टाकणे', dueDate: '2026-07-14', namedPlotId: null, itemSourceType: 'ai_extracted' },
        ]);
    });

    it('the mirror in the plannedWork store (plan list, करायची कामे, लक्ष द्या) holds the untagged reminder alone', async () => {
        await resetDatabase();
        const db = getDatabase();
        await Promise.all([db.plannedWork.clear(), db.mutationQueue.clear(), db.plots.clear()]);
        await db.plots.put({ id: PLOT, farmId: FARM, payload: { id: PLOT, farmId: FARM, name: 'ऊस 1' }, modifiedAtUtc: 'x' } as never);
        // The factory's own planned items (tags and all), on a log this phone can place on a farm.
        const made = make();
        const log = {
            id: LOG, date: DAY, meta: { createdAtISO: '2026-11-08T05:00:00.000Z', farmId: FARM },
            context: { selection: [{ cropId: 'cane', cropName: 'ऊस', selectedPlotIds: [PLOT], selectedPlotNames: ['ऊस 1'] }] },
            fullTranscript: SAID, cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [],
            plannedTasks: made.plannedTasks,
        } as unknown as DailyLog;
        const written = await mirrorSpokenReminders([log], null, '2026-11-08T05:00:00.000Z');
        expect(written).toBe(1);
        const rows = await db.plannedWork.toArray();
        expect(rows.map(r => [r.id, r.title, r.plannedDate, r.status, r.mirror])).toEqual([
            [spokenTaskId(LOG, byTitle(made, 'खत टाकणे').id), 'खत टाकणे', '2026-11-09', 'Open', true],
        ]);
    });
});

describe('an answer with neither key behaves as before', () => {
    it('every planned item is a task, a reminder note and a local reminder', () => {
        const answer = liveAnswer();
        answer.plannedTasks = answer.plannedTasks.map(({ saidAsDone: _a, taskWordsMissing: _b, ...rest }: Record<string, unknown>) => rest) as never;
        const log = LogFactory.createFromVoiceResult(normalizeParsedLog(answer), onePlot, crops, profile, undefined, undefined, fixedClock, undefined, true)[0];
        expect(log.plannedTasks!.map(t => t.title)).toEqual(['पाणी देणे', 'सुतळी खरेदी करणे', 'खत टाकणे']);
        expect((log.observations ?? []).filter(o => o.noteType === 'reminder').map(o => o.textRaw)).toEqual(['पाणी देणे', 'सुतळी खरेदी करणे', 'खत टाकणे']);
        const content = (logContentFor(log, { evenIfEmpty: false }) as { content: { plannedTasks: unknown[] } }).content;
        expect(projectSpokenReminders(log.id, '2026-07-13', content).map(r => [r.title, r.dueDate])).toEqual([
            ['पाणी देणे', null], ['सुतळी खरेदी करणे', null], ['खत टाकणे', '2026-07-14'],
        ]);
    });
});

describe('the demo list (demo data never reaches a server)', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('takes the untagged item alone', () => {
        const tasks = [
            { id: 't1', title: 'पाणी देणे', saidAsDone: true }, { id: 't2', title: 'सुतळी खरेदी करणे', taskWordsMissing: true }, { id: 't3', title: 'खत टाकणे' },
        ] as unknown as PlannedTask[];
        let held: PlannedTask[] = [];
        rememberLogTasks(true, update => { held = typeof update === 'function' ? update(held) : update; }, [{ id: LOG, plannedTasks: tasks } as unknown as DailyLog]);
        expect(held.map(t => t.id)).toEqual(['t3']);
    });
});
