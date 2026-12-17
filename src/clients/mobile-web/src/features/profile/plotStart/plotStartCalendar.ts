/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L4, P1)
 *
 * The month grid behind the add-plot wizard's calendar. Pure: day keys are plain YYYY-MM-DD strings (the app's own day), no time zone.
 */
export interface CalendarCell {
    /** YYYY-MM-DD */
    key: string;
    day: number;
}

export interface CalendarMonth {
    year: number;
    /** 0 = January */
    month: number;
}

export const monthOf = (key: string): CalendarMonth => {
    const [y, m] = key.split('-').map(Number);
    return { year: y, month: m - 1 };
};

export const shiftMonth = (m: CalendarMonth, by: number): CalendarMonth => {
    const t = new Date(Date.UTC(m.year, m.month + by, 1));
    return { year: t.getUTCFullYear(), month: t.getUTCMonth() };
};

export const sameMonth = (a: CalendarMonth, b: CalendarMonth): boolean => a.year === b.year && a.month === b.month;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Leading blanks (Sunday first) and the days of the month. */
export function monthGrid(m: CalendarMonth): { blanks: number; cells: CalendarCell[] } {
    const blanks = new Date(Date.UTC(m.year, m.month, 1)).getUTCDay();
    const count = new Date(Date.UTC(m.year, m.month + 1, 0)).getUTCDate();
    const cells: CalendarCell[] = [];
    for (let d = 1; d <= count; d++) cells.push({ key: `${m.year}-${pad(m.month + 1)}-${pad(d)}`, day: d });
    return { blanks, cells };
}
