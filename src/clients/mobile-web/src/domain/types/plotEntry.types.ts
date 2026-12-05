/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; doctrine P4, P7) - what the SERVER kept about ONE plot of a record, for
 * that record's day. One voice record over several plots stays ONE record; each plot's page shows its own row. Every
 * value is the server's (`DailyLogDto.plotEntries`): an absent one is unknown and is shown blank, never filled from the
 * plot's current season or schedule. A row carries no quantity, labour or money: those exist once, on the record.
 */

/** Where the day count starts: the schedule followed that day, the crop season's start, or a day he named later. */
export type PlotDayZeroSource = 'schedule' | 'crop-cycle-start' | 'stated-later';

/** One work line's verdict on one plot, given when a person saved the record. */
export interface PlotScheduleCheck {
    taskId: string;
    /** As the server states it: 'OnTime', 'Early', 'Late' or 'Unscheduled'. */
    outcome: string;
    scheduleSubscriptionId?: string;
    prescribedTaskId?: string;
    /** The day logged less the day planned: positive = after, negative = before. */
    deltaDays?: number;
    /** THIS PHONE ONLY: the activity words of the record's task line `taskId` names, as the same pull sent it. Absent = not sent. */
    workLine?: string;
}

export interface DailyLogPlotEntry {
    plotId: string;
    /** THIS PHONE ONLY: the record's day when the server sent the row. A record moved to another day shows no row until the server sends one. */
    recordDate: string;
    cropCycleId?: string;
    cropName?: string;
    dayZeroDate?: string;
    dayZeroSource?: PlotDayZeroSource;
    /** The schedule followed on the record's day. Absent = none covered that day. */
    scheduleTemplateId?: string;
    /** As stored: day 0 is 0. Shown with `shownScheduleDay`. */
    dayOfSeason?: number;
    stageName?: string;
    scheduleChecks?: PlotScheduleCheck[];
    /**
     * THIS PHONE ONLY: the verdicts this row held before an edit made here changed the work, for the work the record still
     * says. Never shown as verdicts, only that their line is held back; the server's next row carries none of this.
     */
    scheduleChecksWithheld?: PlotScheduleCheck[];
    derivedAtUtc: string;
}
