/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G11; audit 29 Nov A14; founder D-205 = 1; P1) - the to-do list and the notes place what came
 * out of ONE record over several plots on THOSE plots: never "पूर्ण शेत", never the first plot alone.
 */
import { describe, expect, it } from 'vitest';

import { buildTodoList } from '../overview/todoModel';
import { buildDayNotes } from '../overview/notesModel';
import { buildCalendarDay } from '../overview/calendarModel';
import { selectAll, toViewScope, type ViewScope } from '../overview/reflectSelection';
import type { CropProfile, PlannedTask } from '../../../types';
import { TODAY, TODAY_KEY, crop, log, plot, task } from './reflectFixtures';

const CROPS: CropProfile[] = [
    crop('grape', 'द्राक्ष', 'Grapes', 'bg-purple-500', ['g1', 'g2', 'g3', 'g4', 'g5'].map((id, i) => plot(id, `बाग ${i + 1}`))),
    crop('cane', 'ऊस', 'Sugarcane', 'bg-emerald-500', [plot('c1', 'ऊस १')]),
];
const ALL = toViewScope(CROPS, selectAll(CROPS));
const only = (cropId: string, plotIds: string[]): ViewScope => toViewScope(CROPS, { crop: cropId, plotIds });

const onPlots = (plotIds: string[], over: Partial<PlannedTask> = {}) => task('t', 'पाणी द्यायचं', { plotId: 'FARM_GLOBAL', cropId: undefined, plotIds, ...over });
const listed = (t: PlannedTask, scope: ViewScope = ALL, wholeFarm = true) => {
    const list = buildTodoList({ tasks: [t], storeIds: new Set(), crops: CROPS, scope, wholeFarm, todayKey: TODAY_KEY });
    return [...list.late, ...list.today, ...list.later, ...list.noDate];
};

describe('a task that stands on several plots', () => {
    it('names those plots and their crop, never the whole farm', () => {
        expect(listed(onPlots(['g1', 'g2']))[0].place).toEqual({ label: 'बाग 1, बाग 2 · द्राक्ष', color: 'bg-purple-500' });
        expect(listed(onPlots(['g1', 'c1']))[0].place).toEqual({ label: 'बाग 1, ऊस १' });
    });

    it('says how many when there are more than three', () => {
        expect(listed(onPlots(['g1', 'g2', 'g3', 'g4']))[0].place).toEqual({ label: '४ प्लॉट · द्राक्ष', color: 'bg-purple-500' });
    });

    it('is shown when any of its plots is picked, and not otherwise', () => {
        expect(listed(onPlots(['g1', 'g2']), only('grape', ['g2']), false)).toHaveLength(1);
        expect(listed(onPlots(['g1', 'g2']), only('grape', ['g3']), false)).toHaveLength(0);
        expect(listed(onPlots(['g1', 'c1']), only('cane', ['c1']), false)).toHaveLength(1);
        expect(listed(onPlots(['g1', 'g2']), only('cane', ['c1']), false)).toHaveLength(0);
    });

    it('a task of the whole farm still says so', () => {
        expect(listed(task('w', 'कुंपण', { plotId: 'FARM_GLOBAL', cropId: 'FARM_GLOBAL' }))[0].place).toEqual({ label: 'पूर्ण शेत' });
    });
});

describe('a note or reminder inside a record over several plots', () => {
    const note = (plotId: string) => [{ id: 'n', plotId, noteType: 'reminder', textRaw: 'पाणी द्यायचं', textCleaned: 'पाणी द्यायचं', timestamp: '2026-10-25T04:00:00.000Z' }] as never;
    const placeOf = (record: ReturnType<typeof log>) => buildDayNotes({ history: [record], dateKey: TODAY_KEY, scope: ALL, crops: CROPS, operatorNameById: {} })[0].place;

    it('is placed on the record\'s plots', () => {
        expect(placeOf(log({ id: 'm', plotIds: ['g1', 'g2'], observations: note('FARM_GLOBAL') }))).toBe('बाग 1, बाग 2');
    });

    it('says how many plots are together when there are more than three, or this person was sent fewer', () => {
        expect(placeOf(log({ id: 'm', plotIds: ['g1', 'g2', 'g3', 'g4'], observations: note('FARM_GLOBAL') }))).toBe('४ प्लॉट एकत्र');
        expect(placeOf(log({ id: 'm', plotIds: ['g1'], sharedPlotCount: 3, observations: note('FARM_GLOBAL') } as never))).toBe('३ प्लॉट एकत्र');
    });

    it('keeps the plot a note names itself', () => {
        expect(placeOf(log({ id: 'm', plotIds: ['g1', 'g2'], observations: note('g2') }))).toBe('बाग 2');
    });
});

describe('a record over two crops, with the page narrowed to the second', () => {
    const both = (over: Record<string, unknown> = {}) => ({
        ...log({ id: 'b', plotIds: ['g1'], ...over }),
        context: {
            selection: [
                { cropId: 'grape', cropName: 'द्राक्ष', selectedPlotIds: ['g1'], selectedPlotNames: ['बाग 1'] },
                { cropId: 'cane', cropName: 'ऊस', selectedPlotIds: ['c1'], selectedPlotNames: ['ऊस १'] },
            ],
        },
    });
    const dayOf = (scope: ViewScope) => buildCalendarDay({ date: TODAY, history: [both()], crops: CROPS, scope, dueTasks: [], today: TODAY });

    it('is on that plot\'s calendar, in that crop\'s colour', () => {
        expect(dayOf(only('cane', ['c1'])).chips.map(c => [c.logId, c.color, c.plotCount])).toEqual([['b', 'bg-emerald-500', 2]]);
        expect(dayOf(only('cane', ['c1'])).cropColors).toEqual(['bg-emerald-500']);
        expect(dayOf(ALL).chips.map(c => c.color)).toEqual(['bg-purple-500']); // the whole farm: one chip, as before
        expect(dayOf(ALL).cropColors).toEqual(['bg-purple-500', 'bg-emerald-500']); // both crops had work that day
        expect(dayOf(only('grape', ['g2'])).chips).toEqual([]);
    });

    it('its notes are listed there too', () => {
        const record = both({ observations: [{ id: 'n', plotId: 'FARM_GLOBAL', noteType: 'issue', textRaw: 'कीड' }] });
        expect(buildDayNotes({ history: [record], dateKey: TODAY_KEY, scope: only('cane', ['c1']), crops: CROPS, operatorNameById: {} })).toHaveLength(1);
    });
});
