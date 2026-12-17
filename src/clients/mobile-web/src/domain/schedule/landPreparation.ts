/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2) - land preparation before day 1. Pure.
 *
 * A plot added with "अजून नाही - जमिनीची तयारी चालू आहे" keeps its preparation day in `landPrep.startedAt` and has NO `startDate` (the
 * crop's day 1) until he picks it ("लागवड झाली? दिवस १ निवडा"). While so it is in तयारी: it shows "तयारी · दिवस N" (the preparation day
 * is day 1 of तयारी) and follows no schedule, so nothing is reminded before day 1. The server is the truth: `plotSeasonDaysFromServer`
 * reads its season (the season's start never moves; day 1 is `dayOneOn` when the season began with preparation).
 */

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const utcOf = (key: string): number => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};

/** The parts of a plot this rule reads. */
export interface PlotSeasonDays {
    startDate?: string;
    landPrep?: { startedAt?: string } | null;
}

/** True while the plot has a preparation day and no day 1 yet. */
export function isInLandPreparation(plot: PlotSeasonDays | null | undefined): boolean {
    return !!plot && !!plot.landPrep?.startedAt && !plot.startDate;
}

/** "तयारी · दिवस N": N for `todayKey` (the preparation day is 1), or null when the plot is not in तयारी or the day is unreadable. */
export function landPreparationDay(plot: PlotSeasonDays | null | undefined, todayKey: string): number | null {
    if (!isInLandPreparation(plot)) return null;
    const started = plot!.landPrep!.startedAt!.slice(0, 10);
    if (!DAY_KEY.test(started) || !DAY_KEY.test(todayKey) || todayKey < started) return null;
    return Math.round((utcOf(todayKey) - utcOf(started)) / DAY_MS) + 1;
}

/** What the server's season says, as the plot keeps it. */
export interface ServerSeasonDays {
    startDate: string;
    preparationStartedOn?: string | null;
    dayOneOn?: string | null;
}

/**
 * The plot's day 1 (`startDate`, undefined while in तयारी) and preparation day from the server's season. A season with no preparation day
 * (every older one, and every one an older server sends) is ordinary: its start IS day 1, exactly as before.
 */
export function plotSeasonDaysFromServer(cycle: ServerSeasonDays): { startDate: string | undefined; preparationStartedOn: string | null } {
    const prep = cycle.preparationStartedOn ?? null;
    if (!prep) return { startDate: cycle.startDate, preparationStartedOn: null };
    return { startDate: cycle.dayOneOn ?? undefined, preparationStartedOn: prep };
}
