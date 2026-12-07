/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026) - the Home's हजेरी book. Drawn the way the two doors
 * are (round icon, title, small line) but on a light warm card with smaller text, because "झालेले काम सांगा" and "नियोजन करा" are
 * the core of the product. Its two parts sit side by side: the हजेरी action (solid amber), and "हजेरी वही बघा" (green outline).
 * Colours: the brighter picture the founder approved the same day.
 *
 * What it says and where each tap goes is unchanged (`homeAttendanceShape`, the ATT-LOG words):
 *   'rule' - nothing told: the rule note; "हजेरी घ्या" waits greyed.
 *   'ask'  - work told, no head count: the work echoed and the rule; "किती जण होते ते सांगा" (also a tap on the card).
 *   'card' - a head count was said: ready (names), or the work still missing, or a paid rest day.
 *
 * Home only. The result screen after he speaks keeps `TodayAttendanceCard`.
 */
import React from 'react';
import { Check, ClipboardCheck } from 'lucide-react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { SANS } from '../../../../shared/components/ui/placeUi';
import { attendanceCardWords } from './attendanceCardWords';
import { placeText, workText } from './TodayAttendanceCard';
import type { TodayAttendance } from './todayAttendance';

export interface HomeAttendanceCardProps {
    shape: 'card' | 'ask' | 'rule';
    state: TodayAttendance;
    /** The crop -> plot -> mic steps of "झालेले काम सांगा". */
    onTell: () => void;
    /** The names. Absent = no "हजेरी घ्या" on a ready card. */
    onOpenNames?: () => void;
    /** The हजेरी place (its वही). */
    onOpenRegister: () => void;
}

interface Action {
    label: string;
    testId: string;
    /** Absent = greyed: not possible yet. */
    onClick?: () => void;
}

const countText = (n: number | null): string => (n === null ? '—' : String(n));

const Line: React.FC<{ told: boolean; text: string; testId: string; extra?: React.ReactNode }> = ({ told, text, testId, extra }) => (
    <span data-testid={testId} data-told={told ? 'yes' : 'no'}
        className={`flex items-center gap-1.5 text-[13px] font-bold leading-snug ${told ? 'text-emerald-700' : 'text-amber-800'}`}>
        <i aria-hidden="true" className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full not-italic text-[11px] text-white ${told ? 'bg-emerald-600' : 'bg-amber-600'}`}>
            {told ? <Check size={12} strokeWidth={3} /> : '!'}
        </i>
        <span className="min-w-0">{text}</span>
        {extra}
    </span>
);

export const HomeAttendanceCard: React.FC<HomeAttendanceCardProps> = ({ shape, state, onTell, onOpenNames, onOpenRegister }) => {
    const language = useOptionalLanguage()?.language;
    const W = attendanceCardWords(language);
    const what = state.work ? workText(state.work, language) : '';
    const where = state.work ? placeText(state.work, language, W) : '';
    const chip = state.provisional ? (
        <span data-testid="attendance-card-provisional" className="ml-1.5 inline-block shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 align-middle text-[11px] font-bold text-amber-900">{W.provisional}</span>
    ) : null;

    let testId = 'attendance-card';
    let dataState: string | undefined;
    let note: React.ReactNode;
    let dashed = false;
    let primary: Action | undefined;
    let cardTap: (() => void) | undefined;

    if (shape === 'rule') {
        testId = 'home-attendance-rule';
        dashed = true;
        note = <span className="block text-[13px] font-semibold leading-snug text-stone-700">{W.homeRuleWork}</span>;
        primary = { label: W.take, testId: 'attendance-card-take' };
    } else if (shape === 'ask') {
        testId = 'home-attendance-ask';
        dashed = true;
        note = (
            <>
                <span data-testid="home-attendance-told" className="block text-[13px] font-bold leading-snug text-emerald-700">{W.workTold(what)}</span>
                <span className="mt-1 block text-[13px] font-semibold leading-snug text-stone-700">{W.homeRuleCount}</span>
            </>
        );
        primary = { label: W.tellCount, testId: 'home-attendance-tell', onClick: onTell };
        cardTap = onTell;
    } else if (state.restDay && !state.work) {
        dataState = 'rest';
        note = <span data-testid="attendance-card-rest" className="block text-[14px] font-extrabold leading-snug text-stone-900">{W.restDay}</span>;
    } else if (state.work && state.headcount !== null) {
        dataState = 'ready';
        note = (
            <>
                <span data-testid="attendance-card-ready" className="block text-[15px] font-extrabold leading-snug text-stone-900">{W.ready(countText(state.headcount))}{chip}</span>
                <span className="mt-0.5 block text-[12.5px] font-semibold leading-snug text-stone-700">{W.readyLine(what && where ? `${what} (${where})` : what || where)}</span>
            </>
        );
        if (onOpenNames) {
            primary = { label: W.take, testId: 'attendance-card-take', onClick: onOpenNames };
            cardTap = onOpenNames;
        }
    } else {
        dataState = 'count-told';
        dashed = true;
        note = (
            <>
                <span data-testid="attendance-card-rule" className="block text-[13px] font-semibold leading-snug text-stone-700">{W.rule}</span>
                <span className="mt-1.5 flex flex-col gap-1">
                    <Line told={false} testId="attendance-card-work" text={W.workMissing} />
                    <Line told testId="attendance-card-count" text={W.countTold(countText(state.headcount))} extra={chip} />
                </span>
            </>
        );
        primary = { label: W.tellWork, testId: 'attendance-card-tell', onClick: onTell };
    }

    // A tap anywhere on the card does what its first part does, as the old card did; each button keeps its own tap.
    const only = (fn: () => void) => (event: React.MouseEvent) => { event.stopPropagation(); fn(); };
    const button = 'min-h-[48px] w-full rounded-[14px] px-2 py-2 text-[14px] font-extrabold leading-snug';

    return (
        <section data-testid={testId} data-state={dataState} onClick={cardTap} style={{ fontFamily: SANS }}
            className={`w-full rounded-[20px] bg-[#fffaf0] p-3 text-left ${dashed ? 'border-2 border-dashed border-amber-400' : 'border border-amber-400 shadow-[0_1px_3px_rgba(28,25,23,0.08)]'}`}>
            <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#ea8a04] text-white"><ClipboardCheck size={22} strokeWidth={2.2} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                    <span className="block text-[18px] font-extrabold leading-tight text-[#0f3b20]">
                        {W.bookTitle}<span className="text-[13px] font-bold text-stone-600"> — {W.bookToday}</span>
                    </span>
                    <span className="mt-0.5 block text-[12px] font-semibold leading-snug text-stone-600">{W.bookSub}</span>
                </span>
            </div>
            <div className="mt-2.5 rounded-[12px] bg-[#fff0d1] px-3 py-2">{note}</div>
            <div data-testid="attendance-parts" className={`mt-2.5 grid gap-2 ${primary ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {primary && (
                    <button type="button" data-testid={primary.testId} disabled={!primary.onClick}
                        onClick={primary.onClick ? only(primary.onClick) : undefined}
                        className={`${button} ${primary.onClick ? 'border border-[#fbb615] bg-[#fbb615] text-stone-900 active:scale-[0.98]' : 'border border-stone-200 bg-stone-100 text-stone-400'}`}>
                        {primary.label}
                    </button>
                )}
                <button type="button" data-testid="attendance-card-register" onClick={only(onOpenRegister)}
                    className={`${button} border-[1.5px] border-[#14532d] bg-white text-[#14532d] active:scale-[0.98]`}>
                    {W.register}
                </button>
            </div>
        </section>
    );
};

export default HomeAttendanceCard;
