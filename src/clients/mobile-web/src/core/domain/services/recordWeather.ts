/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8; doctrine P1, P4) - a record carries weather only of ITS OWN day, read on the farm's
 * calendar (the server's rule for the stamp it sends back). The phone can only read the weather of now, so a record
 * filled for, or moved to, another day has none: never today's reading under another date.
 */
import type { DailyLog } from '../../../domain/types/log.types';
import type { WeatherStamp } from '../../../domain/types/weather.types';
import { getDateKey } from './DateKeyService';

/** The stamp, when it was observed on `dayKey`; else undefined. A reading with no readable time is of no day. */
export function weatherOfRecordDay(stamp: WeatherStamp | undefined, dayKey: string): WeatherStamp | undefined {
    if (!stamp || Number.isNaN(Date.parse(stamp.timestampProvider))) return undefined;
    return getDateKey(stamp.timestampProvider) === dayKey ? stamp : undefined;
}

/**
 * register G62 - the readings a screen may draw for these records: each record's own stamp, observed on its own day,
 * and never a made-up (`mock`) one. The old `weatherSnapshot` field (the phone's reading of "now") is never one.
 */
export function farmReadingsOf(logs: readonly DailyLog[]): WeatherStamp[] {
    return logs.flatMap(log => {
        const stamp = weatherOfRecordDay(log.weatherStamp, log.date);
        return stamp && stamp.provider !== 'mock' ? [stamp] : [];
    });
}

/** The first of those a plot may be shown: never one recorded against another plot. */
export const farmReadingForPlot = (logs: readonly DailyLog[], plotId: string | undefined): WeatherStamp | undefined =>
    farmReadingsOf(logs).find(stamp => !stamp.plotId || stamp.plotId === plotId);

/** Takes another day's weather off records about to be written. In place: the same objects go on to the queue. */
export function dropWeatherOfAnotherDay(logs: readonly DailyLog[]): void {
    for (const log of logs) {
        if (log.weatherStamp && !weatherOfRecordDay(log.weatherStamp, log.date)) delete log.weatherStamp;
    }
}
