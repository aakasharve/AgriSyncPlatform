/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A7; doctrine P1, P4) - what a plot's page says about ITS OWN
 * part in a record over several plots: its crop, stage and day of that day, and the verdict against the schedule it
 * followed that day. All of it comes from the server's row for that plot. What the row does not say is left blank:
 * never filled from the plot's season or schedule of today, and never from another plot. Pure.
 */
import type { DailyLog } from '../../../domain/types/log.types';
import type { DailyLogPlotEntry } from '../../../domain/types/plotEntry.types';
import { plotEntryOf, sharedPlotCountOf } from '../../../domain/logs/sharedRecord';
import { cropNameIn, stageNameIn } from '../../../shared/names/namesIn';
import { shownScheduleDay } from '../../scheduler/schedulePage/scheduleDates';
import { reflectCopy } from '../reflectCopy';
import { contextWords, verdictText } from './sharedRecordWords';
import { verdictWorkName } from './verdictWork';

type Lang = string | null | undefined;

/** The schedule a followed subscription is of, as the phone's copy holds it (lower case); undefined when it does not know. */
export type TemplateOfSubscription = (subscriptionId: string) => string | undefined;

export const NO_TEMPLATES: TemplateOfSubscription = () => undefined;

/** Is a change of this record's details really waiting to be sent (`useEditsOnTheirWay`)? */
export type EditOnItsWay = (logId: string) => boolean;

export const NO_EDIT_ON_ITS_WAY: EditOnItsWay = () => false;

/** How many plots the records over several plots among these cover, each count once; empty when there is none. */
export const sharedCountsOf = (logs: readonly DailyLog[]): number[] =>
    [...new Set(logs.map(sharedPlotCountOf).filter((plots): plots is number => plots !== null))];

export interface PlotRowContext {
    /** `या प्लॉटवर: द्राक्ष · फुलोरा · दिवस ४१`; absent when the row states none of the three. */
    plotLine?: string;
    /** `शेड्यूल: छाटणी २ दिवस उशिरा`, each verdict beside its work; absent when there is none against the schedule of that day. */
    scheduleLine?: string;
    /** register G62 - said where the row had such a line, it is held back after an edit made on this phone, and that edit is still waiting to be sent (B007). */
    scheduleNote?: string;
}

/** The row's day as printed (the start day is day 1); undefined when the row states none, or a day before the start. */
const rowDayOf = (row: DailyLogPlotEntry | undefined): number | undefined =>
    (row?.dayOfSeason !== undefined && row.dayOfSeason >= 0 ? shownScheduleDay(row.dayOfSeason) : undefined);

/**
 * Only a verdict against the schedule the row says covered the record's day. The server also judges a line against the
 * schedule followed NOW where none covered the day (or keeps such a verdict from then): that is not that day's schedule.
 * Each verdict is said beside its work; one whose work cannot be named is left out.
 */
function verdictsOf(row: DailyLogPlotEntry, templateOf: TemplateOfSubscription, language: Lang, record: DailyLog): string[] {
    const covering = row.scheduleTemplateId?.toLowerCase();
    if (!covering) return [];
    const said = (row.scheduleChecks ?? []).flatMap(check => {
        if (!check.scheduleSubscriptionId || templateOf(check.scheduleSubscriptionId) !== covering) return [];
        const text = verdictText(check.outcome, check.deltaDays, language);
        const work = text && check.workLine ? verdictWorkName(record, check.workLine, language) : '';
        return work ? [`${work} ${text}`] : [];
    });
    return [...new Set(said)];
}

/** One plot's row of `record` in words; undefined when nothing of it can be shown. `editWaiting`: see {@link EditOnItsWay}. */
export function plotRowContext(row: DailyLogPlotEntry | undefined, templateOf: TemplateOfSubscription, language: Lang, record: DailyLog, editWaiting = false): PlotRowContext | undefined {
    if (!row) return undefined;
    const w = contextWords(language);
    const day = rowDayOf(row);
    const facts = [
        row.cropName ? cropNameIn(row.cropName, language) : '',
        stageNameIn(row.stageName, language),
        day === undefined ? '' : reflectCopy(language).seasonDay(day),
    ].filter(Boolean);
    const verdicts = verdictsOf(row, templateOf, language, record);
    // Only where the verdicts set aside would have made a line by the same rules: never on a row that showed none. And only
    // while his change is still waiting: refused, out of its tries, discarded or never queued, nothing is promised.
    const heldBack = editWaiting && !!row.scheduleChecksWithheld
        && verdictsOf({ ...row, scheduleChecks: row.scheduleChecksWithheld }, templateOf, language, record).length > 0;
    if (facts.length === 0 && verdicts.length === 0 && !heldBack) return undefined;
    return {
        ...(facts.length > 0 && { plotLine: `${w.thisPlot}: ${facts.join(' · ')}` }),
        ...(verdicts.length > 0 && { scheduleLine: `${w.schedule}: ${verdicts.join(' · ')}` }),
        ...(heldBack && { scheduleNote: w.scheduleHeldBack }),
    };
}

/**
 * The season day printed for a plot on a chosen day (its card's title, its day view). A record over several plots speaks
 * with this plot's own row:
 *   - the day those rows agree on;
 *   - nothing, when they disagree, or when all that was told that day are such records whose rows name no day (the
 *     plot's season of today is not that day's);
 *   - otherwise `usual`, the plot's season day as before.
 */
export function plotDayLabelOf(logs: readonly DailyLog[], plotId: string | undefined, usual: string | undefined, language: Lang): string | undefined {
    if (!plotId) return usual;
    const rows = logs.map(log => plotEntryOf(log, plotId));
    const days = [...new Set(rows.map(rowDayOf).filter((day): day is number => day !== undefined))];
    if (days.length === 1) return reflectCopy(language).seasonDay(days[0]);
    if (days.length > 1) return undefined;
    return rows.length > 0 && rows.every(Boolean) ? undefined : usual;
}
