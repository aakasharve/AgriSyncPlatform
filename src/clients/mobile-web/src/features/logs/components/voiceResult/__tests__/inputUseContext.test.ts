/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: facts-card-input-truth-2026-11-19 (lane FACTS-1) - the day of the season and the stage of one use, from the plot's own schedule.
 * Never invented (P4): no crop, no plot, no schedule = no day and no stage. A date before day 0 has no day. P7: a record is only read.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { setScheduleTemplatesFromReferenceData } from '../../../../../infrastructure/reference/TemplateCatalog';
import type { DailyLog } from '../../../../../types';
import { REF, SERVER_TEMPLATE, TEMPLATE_ID, crop, log, plot, water } from '../../../../scheduler/schedulePage/__tests__/scheduleFixtures';
import { addDays } from '../../../../scheduler/schedulePage/scheduleDates';
import { plotUsesFor, useContextFor } from '../inputUseContext';

beforeAll(() => { setScheduleTemplatesFromReferenceData([SERVER_TEMPLATE]); });

const logOn = (date: string, selection?: DailyLog['context']): DailyLog => {
    const l = log(date, water());
    return { ...l, context: selection ?? { selection: [{ cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['A'] }] } } as DailyLog;
};
const NOCHOICES = new Map();

describe('useContextFor', () => {
    it('Context_DayCountedFromTheSchedulesDayZero_WithTheStageThatDayIsIn', () => {
        const c = useContextFor({ log: logOn(addDays(REF, 9)), crops: [crop()], choices: NOCHOICES })!;
        expect(c.day).toBe(9);
        expect(c.refType).toBe('PRUNING');
        expect(c.stageName).toBe('छाटणीनंतर');
        expect(c.cropName).toBe('Grapes');
        expect(c.dateKey).toBe(addDays(REF, 9));
    });

    it('Context_NextStage_IsTheOneThatStartsLater_WithDaysToGo', () => {
        const c = useContextFor({ log: logOn(addDays(REF, 12)), crops: [crop()], choices: NOCHOICES })!;
        expect(c.nextStage).toEqual({ name: 'फूट वाढ', inDays: 3 });
    });

    it('Context_DayZeroItself_IsDayZero', () => {
        expect(useContextFor({ log: logOn(REF), crops: [crop()], choices: NOCHOICES })!.day).toBe(0);
    });

    it('Context_BeforeDayZero_HasNoDay_NeverANegativeOne', () => {
        const c = useContextFor({ log: logOn(addDays(REF, -4)), crops: [crop()], choices: NOCHOICES })!;
        expect(c.day).toBeNull();
    });

    it('Context_RecordedShifts_MoveTheDay_LikeTheSchedulePage', () => {
        const shifted = plot({ scheduleShifts: [{ id: 's1', plotId: 'plot-1', date: addDays(REF, 5), shiftDays: 2, reason: 'WEATHER' }] });
        const c = useContextFor({ log: logOn(addDays(REF, 9)), crops: [crop([shifted])], choices: NOCHOICES })!;
        expect(c.day).toBe(7);
    });

    it('Context_WholeFarmRecord_SaysNothingAboutDayOrStage', () => {
        const farm = logOn(REF, { selection: [{ cropId: 'FARM_GLOBAL', cropName: '', selectedPlotIds: [], selectedPlotNames: [] }] });
        const c = useContextFor({ log: farm, crops: [crop()], choices: NOCHOICES })!;
        expect(c.day).toBeNull(); expect(c.stageName).toBeNull(); expect(c.refType).toBeNull();
    });

    it('Context_PlotNotOnThisPhone_SaysNothing', () => {
        const other = logOn(REF, { selection: [{ cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: ['plot-9'], selectedPlotNames: ['Z'] }] });
        const c = useContextFor({ log: other, crops: [crop()], choices: NOCHOICES })!;
        expect(c.day).toBeNull(); expect(c.cropName).toBe('Grapes');
    });

    it('Context_AnUnreadableStoredSchedule_NeverBreaksTheScreen', () => {
        const broken = plot({ schedule: 'not a schedule' as unknown as never });
        expect(() => useContextFor({ log: logOn(REF), crops: [crop([broken])], choices: NOCHOICES })).not.toThrow();
    });

    it('Context_NoLog_IsNull_AndTheLogIsNeverChanged', () => {
        expect(useContextFor({ log: undefined, crops: [crop()], choices: NOCHOICES })).toBeNull();
        const l = logOn(addDays(REF, 9)); const before = JSON.stringify(l);
        useContextFor({ log: l, crops: [crop()], choices: NOCHOICES });
        expect(JSON.stringify(l)).toBe(before);
    });

    it('Context_ChosenScheduleOnTheServer_OutranksThePlotsOwn_ForDayZero', () => {
        const choices = new Map([['plot-1', { templateId: TEMPLATE_ID, referenceDate: addDays(REF, 2), pending: false }]]);
        const c = useContextFor({ log: logOn(addDays(REF, 9)), crops: [crop()], choices: choices as never })!;
        expect(c.day).toBe(7);
    });
});

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — D-205: one record is on each plot he picked. One plot's day or stage
// is never shown as if it were all of them.
describe('a record on several picked plots', () => {
    const schedule = (plotId: string, referenceDate: string) => ({ id: `sch-${plotId}`, plotId, templateId: TEMPLATE_ID, referenceType: 'PRUNING', referenceDate, stageOverrides: [], expectationOverrides: [] }) as never;
    const A = plot({ id: 'plot-1', name: 'A' });
    const B = plot({ id: 'plot-2', name: 'B', startDate: addDays(REF, 4), schedule: schedule('plot-2', addDays(REF, 4)) });
    const both = (date: string) => logOn(date, { selection: [{ cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: ['plot-1', 'plot-2'], selectedPlotNames: ['A', 'B'] }] });

    it('has no one day and no one stage', () => {
        const c = useContextFor({ log: both(addDays(REF, 9)), crops: [crop([A, B])], choices: NOCHOICES })!;
        expect(c).toMatchObject({ day: null, refType: null, stageName: null, nextStage: null, cropName: 'Grapes' });
    });

    it('gives each picked plot its own day, in the order he picked them', () => {
        const uses = plotUsesFor({ log: both(addDays(REF, 17)), crops: [crop([A, B])], choices: NOCHOICES });
        expect(uses.map(u => [u.plotId, u.plotName, u.use.day, u.use.stageName])).toEqual([
            ['plot-1', 'A', 17, 'फूट वाढ'], ['plot-2', 'B', 13, 'छाटणीनंतर'],
        ]);
    });

    it('plots of two crops (two selections) are all there; one this phone cannot read says nothing, never its neighbour\'s day', () => {
        const mixed = logOn(addDays(REF, 9), { selection: [
            { cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['A'] },
            { cropId: 'crop-9', cropName: 'Onion', selectedPlotIds: ['plot-9'], selectedPlotNames: ['Z'] },
        ] });
        const uses = plotUsesFor({ log: mixed, crops: [crop([A])], choices: NOCHOICES });
        expect(uses.map(u => [u.plotName, u.use.day, u.use.cropName])).toEqual([['A', 9, 'Grapes'], ['Z', null, 'Onion']]);
        expect(useContextFor({ log: mixed, crops: [crop([A])], choices: NOCHOICES })).toMatchObject({ day: null, refType: null, cropName: null });
    });

    // Review B006 - the same rule as `questionPlaceOf`: a part for the whole farm, or for a crop with no plot named, is not "on
    // that plot" either.
    it.each([
        ['another crop with no plot named', { cropId: 'crop-9', cropName: 'Onion', selectedPlotIds: [], selectedPlotNames: [] }, null],
        ['the same crop with no plot named', { cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: [], selectedPlotNames: [] }, 'Grapes'],
        ['the whole farm', { cropId: 'FARM_GLOBAL', cropName: '', selectedPlotIds: [], selectedPlotNames: [] }, null],
    ])('one picked plot plus a part for %s: that plot\'s day and stage are not stated for the whole record', (_what, part, cropName) => {
        const picked = { cropId: 'crop-1', cropName: 'Grapes', selectedPlotIds: ['plot-1'], selectedPlotNames: ['A'] };
        const neither = { day: null, refType: null, stageName: null, nextStage: null, cropName };
        const pickedFirst = logOn(addDays(REF, 9), { selection: [picked, part] });
        const pickedLast = logOn(addDays(REF, 9), { selection: [part, picked] });
        expect(useContextFor({ log: pickedFirst, crops: [crop([A])], choices: NOCHOICES })).toMatchObject(neither);
        expect(useContextFor({ log: pickedLast, crops: [crop([A])], choices: NOCHOICES })).toMatchObject(neither);
        // the picked plot's own day is still known under its own name
        expect(plotUsesFor({ log: pickedLast, crops: [crop([A])], choices: NOCHOICES }).map(u => [u.plotName, u.use.day])).toEqual([['A', 9]]);
    });

    it('one picked plot: one entry, the same as before; the whole farm or no record: none', () => {
        expect(plotUsesFor({ log: logOn(addDays(REF, 9)), crops: [crop()], choices: NOCHOICES }).map(u => u.use.day)).toEqual([9]);
        const farm = logOn(REF, { selection: [{ cropId: 'FARM_GLOBAL', cropName: '', selectedPlotIds: [], selectedPlotNames: [] }] });
        expect(plotUsesFor({ log: farm, crops: [crop()], choices: NOCHOICES })).toEqual([]);
        expect(plotUsesFor({ log: undefined, crops: [crop()], choices: NOCHOICES })).toEqual([]);
    });
});
