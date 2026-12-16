/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane WIZARD-F2; founder pick F2, 2026-11-19: "at plot creation ask only the date;
 * the checked schedule for the crop is followed by itself; change it later in the schedule tab").
 *
 * The pure rules behind the add-plot wizard's one question "ही लागवड केव्हा केली?". No screen, no storage.
 *   - which dates may be chosen: not after today, not more than 3 years back (a date is never guessed for him);
 *   - the day counter shown under the question: the SAME count the schedule tab shows (`daysBetween`, stored day 0 = the chosen day, printed
 *     as day 1 through `shownScheduleDay`);
 *   - the schedule that follows by itself: the crop's ShramSafal-CHECKED schedule, found by the one rule the schedule tab uses for a plot
 *     that chose nothing (`defaultScheduleForCrop`). A crop with no checked schedule has NONE: the unchecked sample and the app's
 *     stand-in are never named, so they can never be adopted (doctrine P4).
 */
import type { ScheduleReferenceType } from '../../../domain/types/scheduler.types';
import { defaultScheduleForCrop } from '../../scheduler/planning/followableDefault';
import { addDays, daysBetween } from '../../scheduler/schedulePage/scheduleDates';

/** How far back the crop may have been planted and still be asked about here. */
export const MAX_YEARS_BACK = 3;

const KEY = /^\d{4}-\d{2}-\d{2}$/;

const isRealDay = (key: string): boolean => {
    if (!KEY.test(key)) return false;
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/** The earliest day he may name: the same day `MAX_YEARS_BACK` years ago (29 February falls back to 28 February). */
export function earliestPlantingDate(todayKey: string): string {
    const [y, m, d] = todayKey.split('-').map(Number);
    const back = new Date(Date.UTC(y - MAX_YEARS_BACK, m - 1, d));
    // 29 Feb of a leap year has no twin three years back: Date rolls it to 1 March, so step one day back to 28 February.
    return back.getUTCMonth() !== m - 1 ? addDays(back.toISOString().slice(0, 10), -1) : back.toISOString().slice(0, 10);
}

export type PlantingDateProblem = 'unreadable' | 'future' | 'too-old';

/** Why a typed or picked day cannot be used; `null` when it can. */
export function plantingDateProblem(key: string, todayKey: string): PlantingDateProblem | null {
    if (!isRealDay(key)) return 'unreadable';
    if (key > todayKey) return 'future';
    if (key < earliestPlantingDate(todayKey)) return 'too-old';
    return null;
}

/**
 * Today's STORED day number if day 0 is `plantedKey` - exactly the stored count the schedule tab holds for the plot once it follows a schedule
 * from that day (`scheduleModel.todayDay`): planting today is stored day 0. What the farmer READS is `shownScheduleDay` of it (planting
 * today reads DAY 1 - the schedule tab, the editor's "म्हणजे आज दिवस N" and this counter all print it that way). One count in the whole app.
 */
export function dayCountOn(plantedKey: string, todayKey: string): number {
    return daysBetween(plantedKey, todayKey);
}

export type PlantingWordKey = ScheduleReferenceType;

/** What the crop's date is called: from what its schedule counts from; a crop with no schedule is asked about planting. */
export function plantingWordKey(referenceType: string | null | undefined): PlantingWordKey {
    return referenceType === 'PRUNING' || referenceType === 'SOWING' || referenceType === 'TRANSPLANTING' ? referenceType : 'PLANTING';
}

/**
 * What the wizard hands on with the new plot besides the plot itself: the schedule it follows by itself (`null` for a crop with no checked
 * schedule - then NO adopt is made) and the day that schedule counts from, which is also the plot's own start date.
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - a plot added during land preparation has no day 1 yet: `referenceDate` is
 * `null` and no schedule is named (nothing is adopted, so nothing is reminded before day 1); `preparationStartedOn` is the preparation day.
 */
export interface NewPlotStart {
    scheduleTemplateId: string | null;
    /** YYYY-MM-DD: the crop's day 1; `null` while the land is still being made ready. */
    referenceDate: string | null;
    /** YYYY-MM-DD: the day land preparation started, when he said so. */
    preparationStartedOn?: string | null;
}

/** "आज", "आधी केली", or (R16 L5) "अजून नाही - जमिनीची तयारी चालू आहे"; `null` until he chooses. */
export type PlotStartMode = 'today' | 'earlier' | 'preparing' | null;

/** What the date question's answer comes to. */
export interface PlotStartOutcome {
    /** The crop's day 1 (YYYY-MM-DD), or `null` while in preparation or not answered. */
    dayOneKey: string | null;
    /** The day land preparation started (YYYY-MM-DD), or `null` when none was told. */
    preparationKey: string | null;
    /** Answered with days that can be kept: the plot may be made. */
    ready: boolean;
    /** Why the picked day 1 (or, in preparation, the preparation day) cannot be used; `null` when it can. */
    problem: PlantingDateProblem | null;
}

/**
 * R16 L5 - the date question's answer, from what he picked. "आज": day 1 is today. "आधी केली": day 1 is the picked day, and a preparation
 * day may be picked too, BEFORE day 1 (one on or after it is not kept). "अजून नाही": no day 1; the preparation day is the picked one,
 * today until he picks another. Nothing is guessed: an unusable day answers nothing.
 */
export function plotStartOutcome(mode: PlotStartMode, earlierKey: string, prepKey: string, todayKey: string): PlotStartOutcome {
    if (mode === 'today') return { dayOneKey: todayKey, preparationKey: null, ready: true, problem: null };
    if (mode === 'preparing') {
        const prep = prepKey || todayKey;
        const problem = plantingDateProblem(prep, todayKey);
        return { dayOneKey: null, preparationKey: problem ? null : prep, ready: problem === null, problem };
    }
    if (mode === 'earlier') {
        const problem = earlierKey !== '' ? plantingDateProblem(earlierKey, todayKey) : null;
        const dayOne = earlierKey !== '' && problem === null ? earlierKey : null;
        const prepUsable = dayOne !== null && prepKey !== '' && plantingDateProblem(prepKey, todayKey) === null && prepKey < dayOne;
        return { dayOneKey: dayOne, preparationKey: prepUsable ? prepKey : null, ready: dayOne !== null, problem };
    }
    return { dayOneKey: null, preparationKey: null, ready: false, problem: null };
}

export interface CheckedScheduleForCrop {
    templateId: string;
    /** The schedule's own name as the catalog holds it (shown in Marathi through `scheduleNameMr`). */
    name: string;
    referenceType: ScheduleReferenceType;
}

/** The ShramSafal-checked schedule a new plot of this crop follows by itself, or `null` when the crop has none (then the plot is made with no schedule). */
export function checkedScheduleForCrop(cropName: string): CheckedScheduleForCrop | null {
    const found = defaultScheduleForCrop(cropName);
    if (!found || found.kind !== 'checked') return null;
    return { templateId: found.template.id, name: found.template.name, referenceType: found.template.referenceType };
}
