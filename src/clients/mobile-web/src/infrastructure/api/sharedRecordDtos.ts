/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205) - the pull's parts for one record over several plots, as the server writes
 * them (`DailyLogDto.weatherStamp`, `.sharedPlotCount`, `.plotEntries`). Any field may be null or left out.
 */

/** The server's `WeatherStampDto`: sent only for a reading of the record's own day by a named provider. */
export interface PulledWeatherStampDto {
    id: string;
    plotId?: string | null;
    timestampLocal: string;
    timestampProvider: string;
    provider: string;
    tempC: number;
    humidity: number;
    windKph: number;
    precipMm: number;
    cloudCoverPct: number;
    conditionText: string;
    iconCode: string;
    rainProbNext6h: number;
    windGustKph?: number | null;
    soilMoistureVolumetric0To10?: number | null;
    uvIndex?: number | null;
    alerts?: string[] | null;
}

export interface PlotScheduleCheckDto {
    taskId: string;
    outcome: string;
    scheduleSubscriptionId?: string | null;
    prescribedTaskId?: string | null;
    deltaDays?: number | null;
}

/** The record fields above, as `DailyLogDto` carries them. Left out = the response states nothing about it. */
export interface SharedRecordFields {
    /** The server's weather for the record's day. */
    weatherStamp?: PulledWeatherStampDto | null;
    /** How many plots this one record covers; left out for one plot or the whole farm. */
    sharedPlotCount?: number | null;
    /** One row per plot for the record's day; `[]` = the server holds none. */
    plotEntries?: DailyLogPlotEntryDto[] | null;
}

export interface DailyLogPlotEntryDto {
    plotId: string;
    cropCycleId?: string | null;
    cropName?: string | null;
    dayZeroDate?: string | null;
    dayZeroSource?: string | null;
    scheduleTemplateId?: string | null;
    dayOfSeason?: number | null;
    stageName?: string | null;
    scheduleChecks?: PlotScheduleCheckDto[] | null;
    derivedAtUtc: string;
}
