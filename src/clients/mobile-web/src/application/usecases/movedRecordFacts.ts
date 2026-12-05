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

const plotsKey = (log: DailyLog): string => recordPlotIds(log).sort().join(',');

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
