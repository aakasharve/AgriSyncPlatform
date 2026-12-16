/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane WIZARD-F2; founder pick F2, 2026-11-19)
 *
 * The add-plot wizard's one required question on step 3: "ही लागवड केव्हा केली?" - two big choices ("आज", "आधी केली" with a date picker),
 * nothing pre-selected; under it the live day count ("आज दिवस N", the schedule tab's own count; the chosen day is day 1); under that a plain card saying which
 * checked schedule will follow by itself - or, for a crop with none, that the plot is made without one. The state lives in the wizard;
 * this is the picture of it.
 */
import React, { useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { shownScheduleDay } from '../../scheduler/schedulePage/scheduleDates';
import { scheduleNameMr } from '../../scheduler/schedulePage/scheduleNames';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import type { CheckedScheduleForCrop, PlantingDateProblem, PlantingWordKey } from './plotStartChoice';
import { plotStartWords } from './plotStartCopy';
import { monthGrid, monthOf, sameMonth, shiftMonth, type CalendarMonth } from './plotStartCalendar';

export type PlotStartMode = 'today' | 'earlier' | null;

interface PlotStartQuestionProps {
    language: string;
    wordKey: PlantingWordKey;
    mode: PlotStartMode;
    onMode: (mode: Exclude<PlotStartMode, null>) => void;
    /** The picked day while "आधी केली" is on (YYYY-MM-DD, '' until he picks). */
    earlierKey: string;
    onEarlierKey: (key: string) => void;
    minKey: string;
    maxKey: string;
    /** Today's day (YYYY-MM-DD): the calendar outlines it and opens on its month. */
    todayKey: string;
    problem: PlantingDateProblem | null;
    /** Today's STORED day number (day 0 = the chosen day, `dayCountOn`) once a usable date is chosen; `null` until then. It is printed as day + 1. */
    dayCount: number | null;
    /** The crop's checked schedule, or `null` when the crop has none. */
    checked: CheckedScheduleForCrop | null;
}

const choiceClass = (on: boolean) =>
    `min-h-[56px] rounded-2xl border-2 px-3 py-2 text-[18px] font-extrabold transition-colors ${on ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-white text-slate-800'}`;

const PlotStartQuestion: React.FC<PlotStartQuestionProps> = ({
    language, wordKey, mode, onMode, earlierKey, onEarlierKey, minKey, maxKey, todayKey, problem, dayCount, checked,
}) => {
    const words = plotStartWords(language, wordKey);
    const [shown, setShown] = useState<CalendarMonth>(() => monthOf(earlierKey || todayKey));
    // The calendar opens on the picked day's month (or today's) each time "आधी केली" is chosen.
    useEffect(() => {
        if (mode === 'earlier') setShown(monthOf(earlierKey || todayKey));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-opened only by choosing the mode, not by every pick
    }, [mode]);

    const pickedKey = mode === 'today' ? todayKey : mode === 'earlier' && earlierKey !== '' && !problem ? earlierKey : '';
    const grid = monthGrid(shown);
    const atFirst = sameMonth(shown, monthOf(minKey));
    const atLast = sameMonth(shown, monthOf(maxKey));

    return (
        <div className="space-y-3" data-testid="plot-start-section-wrap">
            {/* R16 P1: why the crop's day 1 is asked, BEFORE the question. */}
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3" data-testid="plot-start-why">
                <p className="m-0 text-[16px] font-extrabold leading-snug text-sky-950">{words.whyTitle}</p>
                <p className="m-0 mt-1 text-[15px] font-semibold leading-snug text-slate-800">{words.whyLines[0]}</p>
                <ul className="m-0 mt-1 list-disc space-y-0.5 pl-5 text-[15px] font-semibold leading-snug text-slate-800">
                    {words.whyLines.slice(1).map(line => <li key={line}>{line}</li>)}
                </ul>
            </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3" data-testid="plot-start-section">
            <p className="m-0 text-[18px] font-extrabold leading-snug text-slate-900" data-testid="plot-start-question">
                {words.question} <span aria-hidden="true">*</span>
            </p>

            {/* Two choices now. The third, "अजून नाही - जमिनीची तयारी चालू आहे" (and the brown "तयारी सुरू" calendar mode), is lane L5's: land
                preparation needs a date kept on the server. It joins this row then; nothing is drawn for it until it works. */}
            <div className="grid grid-cols-2 gap-3" data-testid="plot-start-choices">
                <button type="button" onClick={() => onMode('today')} aria-pressed={mode === 'today'} data-testid="plot-start-today" className={choiceClass(mode === 'today')}>
                    {words.today}
                </button>
                <button type="button" onClick={() => onMode('earlier')} aria-pressed={mode === 'earlier'} data-testid="plot-start-earlier" className={choiceClass(mode === 'earlier')}>
                    {words.earlier}
                </button>
            </div>

            {mode === 'earlier' && (
                <div className="rounded-2xl bg-white p-2 ring-1 ring-slate-300" data-testid="plot-start-cal">
                    <div className="flex items-center justify-between">
                        <button type="button" onClick={() => setShown(shiftMonth(shown, -1))} disabled={atFirst} aria-label={words.prevMonth}
                            data-testid="plot-start-cal-prev" className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-800 disabled:opacity-30">
                            <ChevronLeft size={20} aria-hidden="true" />
                        </button>
                        <b className="text-[17px] font-extrabold text-slate-900" data-testid="plot-start-cal-title">{words.monthName(shown.month)} {words.year(shown.year)}</b>
                        <button type="button" onClick={() => setShown(shiftMonth(shown, 1))} disabled={atLast} aria-label={words.nextMonth}
                            data-testid="plot-start-cal-next" className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-800 disabled:opacity-30">
                            <ChevronRight size={20} aria-hidden="true" />
                        </button>
                    </div>
                    <div className="mt-2 grid grid-cols-7 gap-1">
                        {words.weekdays.map(w => <span key={w} className="text-center text-[14px] font-bold text-slate-600">{w}</span>)}
                        {Array.from({ length: grid.blanks }, (_, i) => <span key={`b${i}`} />)}
                        {grid.cells.map(c => {
                            const isToday = c.key === todayKey;
                            const isDay1 = c.key === pickedKey;
                            const out = c.key > maxKey || c.key < minKey;
                            const sub = isDay1 ? words.day1 : isToday ? (pickedKey ? words.dayN(shownScheduleDay(dayCount ?? 0)) : words.todayCell) : '';
                            return (
                                <button key={c.key} type="button" disabled={out} onClick={() => onEarlierKey(c.key)}
                                    data-testid={`plot-start-cal-${c.key}`} data-today={isToday ? 'true' : undefined} data-day1={isDay1 ? 'true' : undefined}
                                    aria-label={`${digitsFor(c.day, language)} ${words.monthName(shown.month)}${sub ? ` · ${sub}` : ''}`}
                                    aria-pressed={isDay1}
                                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl p-0 text-[16px] font-bold leading-none disabled:opacity-30 ${isDay1 ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-900'} ${isToday ? (isDay1 ? 'ring-2 ring-inset ring-white' : 'ring-2 ring-inset ring-emerald-900') : ''}`}>
                                    {digitsFor(c.day, language)}
                                    {sub && <span className="mt-0.5 whitespace-nowrap text-[14px] font-extrabold leading-none">{sub}</span>}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {problem && (
                <p role="alert" className="m-0 flex items-center gap-1.5 text-[14px] font-bold text-red-700" data-testid="plot-start-problem">
                    <AlertTriangle size={16} aria-hidden="true" /> {words.problem(problem)}
                </p>
            )}

            {dayCount !== null && pickedKey && (
                <p className="m-0 text-[17px] font-black text-emerald-800" data-testid="plot-start-day">{words.resultLine(pickedKey, shownScheduleDay(dayCount))}</p>
            )}

            {checked ? (
                <div className="flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-emerald-200" data-testid="plot-start-schedule">
                    <BadgeCheck size={22} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div className="min-w-0">
                        <p className="m-0 text-[16px] font-extrabold text-slate-900">{words.scheduleTitle}</p>
                        <p className="m-0 mt-0.5 text-[15px] font-bold text-slate-800">{language === 'en' ? checked.name : scheduleNameMr(checked.name)}</p>
                        <p className="m-0 text-[14px] font-bold text-emerald-700">{words.checkedBy}</p>
                        <p className="m-0 mt-1 text-[14px] font-semibold text-slate-600">{words.changeLater}</p>
                    </div>
                </div>
            ) : (
                <p className="m-0 rounded-xl bg-amber-50 p-3 text-[15px] font-bold text-amber-900 ring-1 ring-amber-200" data-testid="plot-start-no-schedule">{words.noChecked}</p>
            )}
        </div>
        </div>
    );
};

export default PlotStartQuestion;
