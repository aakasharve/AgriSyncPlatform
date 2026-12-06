/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8, D-205; doctrine P4, P7) - what was worked out for a record's OLD day or OLD plots does
 * not go with it to new ones: the weather of another day, the crop phase and day number, each plot's own row and the
 * count of plots. The server says them again; until then the phone shows none. His words, quantities and money are not
 * touched.
 */
import { dropWeatherOfAnotherDay } from '../../core/domain/services/recordWeather';
import { recordPlotIds } from '../../domain/logs/sharedRecord';
import type { DailyLog } from '../../domain/types/log.types';
import { buildTaskPayloads } from '../../features/logs/services/logTaskPayloads';
import { stableJson } from './stableJson';

const plotsKey = (log: DailyLog): string => recordPlotIds(log).sort().join(',');

/** The buckets the record's task lines are written from, and so what a schedule verdict is about (server `LogTaskProjection`). */
const WORK_BUCKETS = ['cropActivities', 'irrigation', 'inputs', 'machinery', 'observations'] as const;

/**
 * register G62 - a verdict on a plot's row is the server's, about the work lines as it held them. Once the work is
 * changed on this phone, a verdict may be about work the record no longer says: none is kept as a verdict until the
 * server sends the rows again. One whose work the changed record still says is set aside, so the screen can say that its
 * line will show again (`plotRowContext`). What a row says of the plot and the day stays. `after` is the changed copy
 * about to be saved.
 */
export function forgetVerdictsOfChangedWork(before: DailyLog, after: DailyLog): void {
    if (!after.plotEntries?.some(row => row.scheduleChecks || row.scheduleChecksWithheld)) return;
    if (WORK_BUCKETS.every(key => stableJson(before[key] ?? []) === stableJson(after[key] ?? []))) return;
    const stillSaid = new Set(buildTaskPayloads(after).map(task => task.activityType));
    after.plotEntries = after.plotEntries.map(row => {
        const { scheduleChecks, scheduleChecksWithheld, ...rest } = row;
        const held = (scheduleChecks ?? scheduleChecksWithheld ?? []).filter(check => !!check.workLine && stillSaid.has(check.workLine));
        return held.length > 0 ? { ...rest, scheduleChecksWithheld: held } : rest;
    });
}

/** register G71 (A1) - was the record's day, its plots, or anything said about its people changed? */
export function changesDayPlotsOrPeople(before: DailyLog, after: DailyLog): boolean {
    return after.date !== before.date || plotsKey(after) !== plotsKey(before)
        || stableJson(before.labour ?? []) !== stableJson(after.labour ?? []);
}

/** `after` is the changed copy about to be saved; it is adjusted in place. */
export function forgetFactsOfTheOldDayOrPlots(before: DailyLog, after: DailyLog): void {
    const dayMoved = after.date !== before.date;
    const plotsMoved = plotsKey(after) !== plotsKey(before);
    if (!dayMoved && !plotsMoved) return;
    delete after.phaseAtLogTime;
    delete after.dayNumberAtLogTime;
    delete after.plotEntries;
    if (plotsMoved) delete after.sharedPlotCount;
    if (dayMoved) dropWeatherOfAnotherDay([after]);
}
