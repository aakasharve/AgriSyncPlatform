/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A2, A6, G11; doctrine P4, P7) - what is true of ONE record
 * over several plots, read from the record alone.
 */
import { describe, expect, it } from 'vitest';

import type { DailyLog, PlannedTask } from '../../../types';
import type { DailyLogPlotEntry } from '../../types/plotEntry.types';
import { isOpenPlaceLog } from '../openPlace';
import { plotEntryOf, recordPlotIds, sharedPlotCountOf, taskOnRecordPlots } from '../sharedRecord';
import { mixedNote, save } from './openPlaceFixtures';

const A = 'plot-a';
const B = 'plot-b';
const DAY = '2026-11-20';

const log = (plotIds: string[], over: Partial<DailyLog> = {}): DailyLog => ({
    id: 'log-1', date: DAY,
    context: { selection: [{ cropId: 'c', cropName: 'द्राक्ष', selectedPlotIds: plotIds, selectedPlotNames: plotIds }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], observations: [], plannedTasks: [],
    ...over,
} as unknown as DailyLog);

const row = (plotId: string, recordDate = DAY): DailyLogPlotEntry => ({ plotId, recordDate, stageName: 'फुलोरा', derivedAtUtc: 'x' });
const task = (over: Partial<PlannedTask> = {}): PlannedTask => ({
    id: 't1', title: 'पाईप जोडणे', plotId: 'FARM_GLOBAL', priority: 'normal', status: 'pending', sourceType: 'ai_extracted', createdAt: 'x', ...over,
});

describe('how many plots one record covers', () => {
    it('two or more named plots, across crops; one plot or the whole farm is not a shared record', () => {
        expect(sharedPlotCountOf(log([A, B]))).toBe(2);
        expect(sharedPlotCountOf(log([A, A]))).toBeNull();
        expect(sharedPlotCountOf(log([A]))).toBeNull();
        expect(sharedPlotCountOf(log(['FARM_GLOBAL']))).toBeNull();
        expect(recordPlotIds(log(['FARM_GLOBAL', A]))).toEqual([A]);
    });

    it('the server\'s count stands where this person was sent only some of the plots', () => {
        expect(sharedPlotCountOf(log([A], { sharedPlotCount: 3 }))).toBe(3);
        expect(sharedPlotCountOf(log([A], { sharedPlotCount: 1 }))).toBeNull();
    });

    it('a record whose place is not decided only sits on the picked plots: it is not "one record of N plots"', () => {
        const open = save(mixedNote(), { selectedPlotIds: ['0f5e2000-0000-4000-8000-000000000101', '0f5e2000-0000-4000-8000-000000000102'], selectedCropIds: ['crop-g'], mode: 'multi', applyPolicy: 'broadcast' })
            .find(isOpenPlaceLog)!;
        expect(recordPlotIds(open)).toHaveLength(2);
        expect(sharedPlotCountOf(open)).toBeNull();
    });
});

describe('a plot\'s own row of a shared record', () => {
    it('is the server\'s row for that plot', () => {
        expect(plotEntryOf(log([A, B], { plotEntries: [row(A), row(B)] }), B)).toEqual(row(B));
    });

    it('is nothing where the server sent none, for a plot the record does not name, or on a one-plot record', () => {
        expect(plotEntryOf(log([A, B]), A)).toBeUndefined();
        expect(plotEntryOf(log([A, B], { plotEntries: [row(A)] }), B)).toBeUndefined();
        expect(plotEntryOf(log([A, B], { plotEntries: [row('plot-z')] }), 'plot-z')).toBeUndefined();
        expect(plotEntryOf(log([A], { plotEntries: [row(A)] }), A)).toBeUndefined();
    });

    it('is nothing once the record stands on another day than the rows were sent for', () => {
        expect(plotEntryOf(log([A, B], { date: '2026-11-19', plotEntries: [row(A)] }), A)).toBeUndefined();
    });
});

describe('a planned item said inside a record over several plots (G11)', () => {
    it('belongs to those plots; it keeps "no single plot" in plotId', () => {
        expect(taskOnRecordPlots(log([A, B]), task())).toMatchObject({ plotId: 'FARM_GLOBAL', plotIds: [A, B] });
    });

    it('one that names a plot keeps it', () => {
        const named = task({ plotId: B });
        expect(taskOnRecordPlots(log([A, B]), named)).toBe(named);
    });

    it('follows the record: plots it carried from before are replaced, and dropped once the record is one plot', () => {
        expect(taskOnRecordPlots(log([A, B]), task({ plotIds: ['plot-old', B] })).plotIds).toEqual([A, B]);
        expect(taskOnRecordPlots(log([A]), task({ plotIds: [A, B] })).plotIds).toBeUndefined();
    });

    it('a person sent one plot of the record sees the item on that plot', () => {
        expect(taskOnRecordPlots(log([A], { sharedPlotCount: 2 }), task()).plotIds).toEqual([A]);
    });

    it('an item whose own place he named elsewhere, and a record whose place is not decided, claim no plot', () => {
        const elsewhere = { ...task(), placeKind: 'otherPlace' } as PlannedTask;
        expect(taskOnRecordPlots(log([A, B]), elsewhere)).toBe(elsewhere);
    });
});
