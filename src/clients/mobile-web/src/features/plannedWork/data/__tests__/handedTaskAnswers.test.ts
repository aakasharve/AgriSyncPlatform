// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (F9) - the phone keeps ONLY what the server said about the work given to him (the save's
 * `handedTask`), by the note's log id, and says the undo is done only once the server's answer says the task is not done.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import {
    HANDED_TASK_ANSWER_EVENT, HANDED_TASK_ANSWERS_META_KEY, handedTaskAnswersFor, keepHandedTaskAnswerFromSave, markHandedTaskAsked,
    markHandedTaskUndoSent, noteHandedTaskReopenAnswer, readHandedTaskAnswer,
} from '../handedTaskAnswers';
import { myOwnTasksToAskAbout, plotNameOfCrops } from '../handedTaskAsk';
import type { PlannedTask } from '../../../../types';

const LOG = '11111111-1111-4111-8111-111111111111';
const FARM = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';
const PLOT = '44444444-4444-4444-8444-444444444444';

const task = (over: Record<string, unknown> = {}) => ({
    plannedWorkId: WORK, title: 'फवारणी', plotIds: [PLOT], source: 'schedule', dueDate: '2027-01-02', daysLate: 0, status: 'Done', ...over,
});
const closed = (over: Record<string, unknown> = {}) => ({ id: LOG, handedTask: { outcome: 'closed', tasks: [task(over)] } });
const save = { dailyLogId: LOG, farmId: FARM };

beforeEach(async () => { await getDatabase().appMeta.delete(HANDED_TASK_ANSWERS_META_KEY); });

describe('the server\'s answer, read leniently', () => {
    it('reads a close and an ask', () => {
        expect(readHandedTaskAnswer(closed())).toEqual({
            outcome: 'closed',
            tasks: [{ plannedWorkId: WORK, title: 'फवारणी', plotIds: [PLOT], source: 'schedule', dueDate: '2027-01-02', status: 'Done' }],
        });
        const ask = readHandedTaskAnswer({ handedTask: { outcome: 'ask', tasks: [task({ status: 'Assigned' }), task({ plannedWorkId: 'other', source: 'planning' })] } });
        expect(ask?.outcome).toBe('ask');
        expect(ask?.tasks.map(t => t.plannedWorkId)).toEqual([WORK, 'other']);
    });

    it('reads a repeated request\'s stored answer (PascalCase keys) the same way', () => {
        const stored = { Id: LOG, HandedTask: { Outcome: 'closed', Tasks: [{ PlannedWorkId: WORK, Title: 'फवारणी', PlotIds: [PLOT], Source: 'note', DueDate: '2027-01-01', DaysLate: 1, Status: 'Done' }] } };
        expect(readHandedTaskAnswer(stored)?.tasks[0]).toMatchObject({ plannedWorkId: WORK, source: 'note', dueDate: '2027-01-01' });
    });

    it('says nothing for an answer with no handedTask, an unknown outcome, or a task missing a field', () => {
        expect(readHandedTaskAnswer({ id: LOG })).toBeNull();
        expect(readHandedTaskAnswer(null)).toBeNull();
        expect(readHandedTaskAnswer({ handedTask: { outcome: 'maybe', tasks: [task()] } })).toBeNull();
        expect(readHandedTaskAnswer({ handedTask: { outcome: 'closed', tasks: [task({ plotIds: [] })] } })).toBeNull();
        expect(readHandedTaskAnswer({ handedTask: { outcome: 'closed', tasks: [task({ title: '' })] } })).toBeNull();
    });

    it('an unknown source word draws no source (never guessed)', () => {
        expect(readHandedTaskAnswer(closed({ source: 'somewhere' }))?.tasks[0].source).toBeNull();
    });
});

describe('kept by the note', () => {
    it('keeps a close by the note\'s log id, with its farm; nothing is kept when the server said nothing', async () => {
        const heard = vi.fn();
        window.addEventListener(HANDED_TASK_ANSWER_EVENT, heard);
        await keepHandedTaskAnswerFromSave({ dailyLogId: 'no-answer', farmId: FARM }, { id: 'no-answer' });
        await keepHandedTaskAnswerFromSave(save, closed());
        window.removeEventListener(HANDED_TASK_ANSWER_EVENT, heard);

        const [kept, ...rest] = await handedTaskAnswersFor([LOG, 'no-answer']);
        expect(rest).toEqual([]);
        expect(kept).toMatchObject({ dailyLogId: LOG, farmId: FARM, outcome: 'closed', undo: 'none', asked: 'none' });
        expect(heard).toHaveBeenCalledTimes(1);
    });

    it('the undo is "sent" until the server answers the task is not done, then "done"', async () => {
        await keepHandedTaskAnswerFromSave(save, closed());
        await markHandedTaskUndoSent(LOG);
        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('sent');

        await noteHandedTaskReopenAnswer({ plannedWorkId: WORK, farmId: FARM }, { id: WORK, status: 'Done' });
        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('sent');

        await noteHandedTaskReopenAnswer({ plannedWorkId: WORK, farmId: FARM }, { id: WORK, status: 'Assigned' });
        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('done');
    });

    it('a reopen of the task that he did not ask from the card leaves the card as it is', async () => {
        await keepHandedTaskAnswerFromSave(save, closed());
        await noteHandedTaskReopenAnswer({ plannedWorkId: WORK, farmId: FARM }, { status: 'Assigned' });
        expect((await handedTaskAnswersFor([LOG]))[0].undo).toBe('none');
    });

    it('a replay of the same answer keeps the undo and the answer he gave', async () => {
        await keepHandedTaskAnswerFromSave(save, closed());
        await markHandedTaskUndoSent(LOG);
        await markHandedTaskAsked(LOG, 'no');
        await keepHandedTaskAnswerFromSave(save, closed());
        expect((await handedTaskAnswersFor([LOG]))[0]).toMatchObject({ undo: 'sent', asked: 'no' });
    });
});

describe('what the phone itself may ask', () => {
    const planned = (id: string, tickable?: boolean): PlannedTask => ({
        id, title: 'छाटणी', plotId: PLOT, cropId: 'c', priority: 'normal', status: 'pending', sourceType: 'manual', createdAt: '2027-01-01T00:00:00Z',
        ...(tickable === undefined ? {} : { listSource: { tickable } as PlannedTask['listSource'] }),
    });

    it('asks only about work whose "done" this phone can say: work given to him is the server\'s', () => {
        expect(myOwnTasksToAskAbout([planned('mine', true), planned('given', false), planned('demo')]).map(t => t.id)).toEqual(['mine', 'demo']);
    });

    it('names a plot as he wrote it', () => {
        const name = plotNameOfCrops([{ plots: [{ id: PLOT, name: 'थॉम्पसन १' }] } as never]);
        expect(name(PLOT)).toBe('थॉम्पसन १');
        expect(name('unknown')).toBeUndefined();
    });
});
