/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane WIZARD-F2; founder pick F2, 2026-11-19)
 *
 * The add-plot wizard's one required question on step 3: "ही लागवड केव्हा केली?" - big choices ("आज", "आधी केली" with a date picker, and
 * (R16 L5) "अजून नाही - जमिनीची तयारी चालू आहे" with the brown preparation calendar),
 * nothing pre-selected; under it the live day count ("आज दिवस N", the schedule tab's own count; the chosen day is day 1); under that a plain card saying which
 * checked schedule will follow by itself - or, for a crop with none, that the plot is made without one. The state lives in the wizard;
 * this is the picture of it.
 */
import React, { useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, daysBetween, shownScheduleDay } from '../../scheduler/schedulePage/scheduleDates';
import { scheduleNameMr } from '../../scheduler/schedulePage/scheduleNames';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import type { CheckedScheduleForCrop, PlantingDateProblem, PlantingWordKey, PlotStartMode } from './plotStartChoice';
import { plotStartWords } from './plotStartCopy';
import { monthGrid, monthOf, sameMonth, shiftMonth, type CalendarMonth } from './plotStartCalendar';

export type { PlotStartMode } from './plotStartChoice';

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
    /**
     * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5, founder pictures r16-dayone / r16-prep) - the day land preparation started
     * (YYYY-MM-DD, '' = none picked; in "अजून नाही" that means today). With `onPrepKey` the third choice and the brown "तयारी सुरू निवडा"
     * calendar mode are drawn; without it the question is the two-choice one.
     */
    prepKey?: string;
    onPrepKey?: (key: string) => void;
}

const choiceClass = (on: boolean) =>
    `min-h-[56px] rounded-2xl border-2 px-3 py-2 text-[18px] font-extrabold transition-colors ${on ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-white text-slate-800'}`;

const PREP_CELL = 'bg-[#f3e3cf] text-[#7a4a12]';
const modeClass = (on: boolean, prep: boolean) =>
    `min-h-[44px] rounded-xl border-2 px-2 text-[15px] font-extrabold ${on ? (prep ? 'border-[#a16207] bg-[#a16207] text-white' : 'border-emerald-700 bg-emerald-700 text-white') : 'border-slate-300 bg-white text-slate-800'}`;

const PlotStartQuestion: React.FC<PlotStartQuestionProps> = ({
    language, wordKey, mode, onMode, earlierKey, onEarlierKey, minKey, maxKey, todayKey, problem, dayCount, checked, prepKey = '', onPrepKey,
}) => {
    const words = plotStartWords(language, wordKey);
    const [shown, setShown] = useState<CalendarMonth>(() => monthOf(earlierKey || todayKey));
    // R16 L5: under "आधी केली" a tap picks day 1 or (the brown mode) the day preparation started.
    const [calMode, setCalMode] = useState<'one' | 'prep'>('one');
    const [prepWarn, setPrepWarn] = useState(false);
    // The calendar opens on the picked day's month (or today's) each time "आधी केली" or "अजून नाही" is chosen.
    useEffect(() => {
        if (mode === 'earlier') setShown(monthOf(earlierKey || todayKey));
        if (mode === 'preparing') setShown(monthOf(prepKey || todayKey));
        setCalMode('one');
        setPrepWarn(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-opened only by choosing the mode, not by every pick
    }, [mode]);

    const pickedKey = mode === 'today' ? todayKey : mode === 'earlier' && earlierKey !== '' && !problem ? earlierKey : '';
    // The preparation day drawn in brown: in "अजून नाही" the picked one or today; under "आधी केली" only one before day 1.
    const prepShown = mode === 'preparing' ? (prepKey || todayKey)
        : mode === 'earlier' && prepKey !== '' && (pickedKey === '' || prepKey < pickedKey) ? prepKey : '';
    const pickingPrep = mode === 'preparing' || (mode === 'earlier' && calMode === 'prep');
    const pick = (key: string) => {
        setPrepWarn(false);
        if (pickingPrep) {
            if (mode === 'earlier' && pickedKey !== '' && key >= pickedKey) { setPrepWarn(true); return; }
            onPrepKey?.(key);
            return;
        }
        onEarlierKey(key);
        // A day 1 on or before the preparation day leaves no preparation (the picture's rule).
        if (prepKey !== '' && prepKey >= key) onPrepKey?.('');
    };
    const showCalendar = mode === 'earlier' || (mode === 'preparing' && !!onPrepKey);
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

            {/* R16 L5: the third choice, "अजून नाही - जमिनीची तयारी चालू आहे" (the approved picture stacks the three). */}
            <div className={`grid gap-3 ${onPrepKey ? 'grid-cols-1' : 'grid-cols-2'}`} data-testid="plot-start-choices">
                <button type="button" onClick={() => onMode('today')} aria-pressed={mode === 'today'} data-testid="plot-start-today" className={choiceClass(mode === 'today')}>
                    {words.today}
                </button>
                <button type="button" onClick={() => onMode('earlier')} aria-pressed={mode === 'earlier'} data-testid="plot-start-earlier" className={choiceClass(mode === 'earlier')}>
                    {words.earlier}
                </button>
                {onPrepKey && (
                    <button type="button" onClick={() => onMode('preparing')} aria-pressed={mode === 'preparing'} data-testid="plot-start-preparing" className={choiceClass(mode === 'preparing')}>
                        {words.preparing}
                    </button>
                )}
            </div>

            {mode === 'earlier' && onPrepKey && (
                <div className="grid grid-cols-2 gap-2" data-testid="plot-start-cal-modes">
                    <button type="button" onClick={() => { setCalMode('one'); setPrepWarn(false); }} aria-pressed={calMode === 'one'} data-testid="plot-start-mode-one" className={modeClass(calMode === 'one', false)}>
                        {words.pickDayOne}
                    </button>
                    <button type="button" onClick={() => { setCalMode('prep'); setPrepWarn(false); }} aria-pressed={calMode === 'prep'} data-testid="plot-start-mode-prep" className={modeClass(calMode === 'prep', true)}>
                        {words.pickPrep}
                    </button>
                </div>
            )}

            {showCalendar && (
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
                            const isPrepDay = prepShown !== '' && c.key === prepShown;
                            // The brown days: from the preparation day up to the day before day 1 (only the preparation day while there is no day 1).
                            const inPrep = prepShown !== '' && (pickedKey !== '' ? c.key >= prepShown && c.key < pickedKey : isPrepDay);
                            const out = c.key > maxKey || c.key < minKey;
                            const sub = isDay1 ? words.day1
                                : isToday && pickedKey ? words.dayN(shownScheduleDay(dayCount ?? 0))
                                    : isPrepDay ? words.prepCell
                                        : isToday ? words.todayCell : '';
                            return (
                                <button key={c.key} type="button" disabled={out} onClick={() => pick(c.key)}
                                    data-testid={`plot-start-cal-${c.key}`} data-today={isToday ? 'true' : undefined} data-day1={isDay1 ? 'true' : undefined}
                                    data-prep={inPrep ? 'true' : undefined}
                                    aria-label={`${digitsFor(c.day, language)} ${words.monthName(shown.month)}${sub ? ` · ${sub}` : ''}`}
                                    aria-pressed={pickingPrep ? isPrepDay : isDay1}
                                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl p-0 text-[16px] font-bold leading-none disabled:opacity-30 ${isDay1 ? 'bg-emerald-700 text-white' : inPrep ? PREP_CELL : 'bg-slate-100 text-slate-900'} ${isToday ? (isDay1 ? 'ring-2 ring-inset ring-white' : 'ring-2 ring-inset ring-emerald-900') : ''}`}>
                                    {digitsFor(c.day, language)}
                                    {sub && <span className="mt-0.5 whitespace-nowrap text-[14px] font-extrabold leading-none">{sub}</span>}
                                </button>
                            );
                        })}
                    </div>
                    {onPrepKey && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] font-semibold text-slate-600" data-testid="plot-start-key">
                            <span><i aria-hidden="true" className="mr-1 inline-block h-3 w-3 rounded bg-emerald-700 align-[-1px]" />{words.legendDayOne}</span>
                            <span><i aria-hidden="true" className={`mr-1 inline-block h-3 w-3 rounded align-[-1px] ${PREP_CELL}`} />{words.legendPrep}</span>
                            <span><i aria-hidden="true" className="mr-1 inline-block h-3 w-3 rounded align-[-1px] ring-2 ring-inset ring-emerald-900" />{words.legendToday}</span>
                        </div>
                    )}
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
            {prepShown !== '' && (
                <p className="m-0 text-[15px] font-bold text-[#7a4a12]" data-testid="plot-start-prep-line">
                    {pickedKey !== '' && mode === 'earlier'
                        ? words.prepRange(prepShown, addDays(pickedKey, -1), daysBetween(prepShown, pickedKey))
                        : words.prepStarted(prepShown)}
                </p>
            )}
            {prepWarn && (
                <p role="alert" className="m-0 flex items-center gap-1.5 text-[14px] font-bold text-red-700" data-testid="plot-start-prep-warn">
                    <AlertTriangle size={16} aria-hidden="true" /> {words.prepAfterDayOne}
                </p>
            )}

            {checked ? (
                <div className="flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-emerald-200" data-testid="plot-start-schedule">
                    <BadgeCheck size={22} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div className="min-w-0">
                        <p className="m-0 text-[16px] font-extrabold text-slate-900">{mode === 'preparing' ? words.scheduleAfterDayOne : words.scheduleTitle}</p>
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
