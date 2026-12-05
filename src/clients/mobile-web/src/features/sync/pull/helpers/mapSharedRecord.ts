/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; doctrine P1, P4) - reads what the pull says about one record over several
 * plots, and about its weather (`DailyLogDto.sharedPlotCount`, `.plotEntries`, `.weatherStamp`), into log fields. Pure.
 * An absent key states nothing and adds no field; a null part stays absent. Nothing is filled in.
 */
import type { DailyLog } from '../../../../domain/types/log.types';
import type { DailyLogPlotEntry } from '../../../../domain/types/plotEntry.types';
import type { WeatherStamp } from '../../../../domain/types/weather.types';
import type { DailyLogDto } from '../../../../infrastructure/api/dtos';
import type { DailyLogPlotEntryDto, PulledWeatherStampDto } from '../../../../infrastructure/api/sharedRecordDtos';

const DAY_ZERO_SOURCES: ReadonlySet<string> = new Set(['schedule', 'crop-cycle-start', 'stated-later']);
/** A reading counts only from a provider that really measured it: never a made-up or unrecognised one. */
const REAL_PROVIDERS: ReadonlySet<string> = new Set(['tomorrow.io', 'open_weather']);

/** A copy without the keys whose value is null or absent. */
const stated = (value: object): Record<string, unknown> =>
    Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined));

/** The words of the record's task line a check is about; undefined when this response did not send that line. */
type LineOf = (taskId: string | undefined) => string | undefined;

function linesOf(source: DailyLogDto): LineOf {
    const lines = new Map((source.tasks ?? []).map(task => [task.id.toLowerCase(), task.activityType]));
    return taskId => (taskId ? lines.get(taskId.toLowerCase()) : undefined);
}

/** One plot's row, stamped with the record's day it was sent for and each check with its line's words (both phone only). */
function toEntry(row: DailyLogPlotEntryDto, recordDate: string, lineOf: LineOf): DailyLogPlotEntry {
    const { dayZeroSource, scheduleChecks, ...rest } = row;
    return stated({
        ...rest,
        recordDate,
        dayZeroSource: dayZeroSource && DAY_ZERO_SOURCES.has(dayZeroSource) ? dayZeroSource : undefined,
        scheduleChecks: Array.isArray(scheduleChecks) ? scheduleChecks.map(check => stated({ ...check, workLine: lineOf(check.taskId) })) : undefined,
    }) as unknown as DailyLogPlotEntry;
}

export function pulledWeatherStamp(dto: PulledWeatherStampDto | null | undefined): WeatherStamp | undefined {
    if (!dto || !REAL_PROVIDERS.has(dto.provider) || !Number.isFinite(dto.tempC)) return undefined;
    return stated(dto) as unknown as WeatherStamp;
}

export function sharedRecordFields(source: DailyLogDto): Partial<DailyLog> {
    const weatherStamp = pulledWeatherStamp(source.weatherStamp);
    return {
        ...(typeof source.sharedPlotCount === 'number' && source.sharedPlotCount >= 2 && { sharedPlotCount: source.sharedPlotCount }),
        ...(Array.isArray(source.plotEntries) && { plotEntries: source.plotEntries.map(row => toEntry(row, source.logDate, linesOf(source))) }),
        ...(weatherStamp && { weatherStamp }),
    };
}
