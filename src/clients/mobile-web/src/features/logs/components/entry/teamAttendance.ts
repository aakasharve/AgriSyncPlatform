/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F7 "हजेरी card: who is marked, who remains") — the log page's team हजेरी card, read from two
 * things only: the people this seat takes हजेरी for (the SAME list the हजेरी screen lists: `fetchFieldOperators`, its active
 * people, cached on the phone) and today's real marks (`getLocalAttendanceMarks`: the server's, and the ones still on this phone).
 *
 *   - a person with a server mark today is "हजेरी झाली" (green tick);
 *   - a person whose only mark today is still on this phone is "हजेरी झाली" in the grey "लक्षात ठेवलं" look (P10: never told as the
 *     server's);
 *   - everyone else on the list is "बाकी".
 * Nothing is counted that is not a mark: no head count, no guess. A mark for someone not on the list is not this card's (it is not
 * one of his people). Two people with the same name are two rows (they are two people).
 *
 * Pure: no React, no storage.
 */
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { LocalAttendanceMark } from '../../../labour/data/attendanceLocal';
import type { FieldOperator } from '../../../labour/data/fieldOperatorClient';
import { plainNameIn } from '../../../labour/labourNames';
import { HOME_WORDS } from './entryWords';

export type TeamPersonState = 'marked' | 'queued' | 'remaining';

export interface TeamPerson {
    fieldOperatorId: string;
    name: string;
    state: TeamPersonState;
}

export interface TeamAttendance {
    /** How many people are on his list. */
    total: number;
    /** How many of them have a mark today (the server's, or one still on this phone). */
    markedCount: number;
    /** The marked ones ('marked' and 'queued'), in the list's order. */
    marked: TeamPerson[];
    /** The ones not marked yet. */
    remaining: TeamPerson[];
}

/** A mark that states something (a day, a night or hours), so the person's हजेरी is taken. */
const states = (m: LocalAttendanceMark): boolean =>
    m.dayMark != null || m.nightMark != null || m.hoursWorked != null || m.extraHours != null;

/** Today's team हजेरी; null = no list of his people is known on this phone (nothing is drawn: no list is invented). */
export function teamAttendanceOf(
    roster: readonly FieldOperator[] | null,
    marks: readonly LocalAttendanceMark[],
    todayKey: string,
    language: string | null | undefined,
): TeamAttendance | null {
    const people = (roster ?? []).filter(p => p.isActive);
    if (people.length === 0) return null;
    const today = marks.filter(m => m.workDate === todayKey && states(m));
    const onServer = new Set(today.filter(m => m.source === 'server').map(m => m.fieldOperatorId));
    const onPhone = new Set(today.filter(m => m.source === 'queue').map(m => m.fieldOperatorId));
    const rows: TeamPerson[] = people.map(p => ({
        fieldOperatorId: p.id,
        name: plainNameIn(p.displayName, language),
        state: onServer.has(p.id) ? 'marked' : onPhone.has(p.id) ? 'queued' : 'remaining',
    }));
    const marked = rows.filter(r => r.state !== 'remaining');
    return { total: rows.length, markedCount: marked.length, marked, remaining: rows.filter(r => r.state === 'remaining') };
}

export interface TeamAttendanceWords {
    title: string;
    count: (total: number, marked: number) => string;
    markedHead: string;
    remainingHead: string;
    remembered: string;
    takeRest: string;
    allDone: string;
}

const mr: TeamAttendanceWords = {
    title: HOME_WORDS.attendance, // REUSED "आजची हजेरी"
    count: (total, marked) => `${digitsFor(total, 'mr')} पैकी ${digitsFor(marked, 'mr')} जणांची हजेरी झाली`, // FOUNDER (F7 brief)
    markedHead: 'हजेरी झाली', // FOUNDER
    remainingHead: 'बाकी', // FOUNDER
    remembered: 'लक्षात ठेवलं', // REUSED (the phone's own claim)
    takeRest: 'बाकीची हजेरी घ्या', // FOUNDER
    allDone: 'सगळ्यांची हजेरी झाली', // FOUNDER
};

const en: TeamAttendanceWords = {
    title: "Today's attendance", // PROPOSED (English)
    count: (total, marked) => `Attendance done for ${marked} of ${total}`, // PROPOSED (English)
    markedHead: 'Attendance done', // PROPOSED (English)
    remainingHead: 'Remaining', // PROPOSED (English)
    remembered: 'Kept on this phone', // PROPOSED (English)
    takeRest: 'Take the rest', // PROPOSED (English)
    allDone: 'Attendance done for everyone', // PROPOSED (English)
};

export const teamAttendanceWords = (language?: string | null): TeamAttendanceWords => (language === 'en' ? en : mr);
