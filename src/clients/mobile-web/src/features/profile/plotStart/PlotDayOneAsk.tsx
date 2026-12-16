/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L5, founder picture r16-prep P2, approved 16 Dec)
 *
 * On a plot added during land preparation: the brown "तयारी · दिवस N" mark and the one ask "लागवड झाली? दिवस १ निवडा". The ask opens the
 * calendar of the approved day-1 picture: the preparation day brown ("तयारी"), the days from it up to the picked day brown too, the picked
 * day green ("दिवस १"); no day before the preparation day and none after today. Saving hands the day to `onSave` (the plot's owner queues
 * it for the server); the ask is gone once the plot has its day 1, so it is asked once.
 */
import React, { useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { landPreparationDay } from '../../../domain/schedule/landPreparation';
import type { PlantingWordKey } from './plotStartChoice';
import { plotStartWords } from './plotStartCopy';
import { monthGrid, monthOf, sameMonth, shiftMonth, type CalendarMonth } from './plotStartCalendar';

const PREP_CELL = 'bg-[#f3e3cf] text-[#7a4a12]';

interface PlotDayOneAskProps {
    plotId: string;
    /** YYYY-MM-DD, the day land preparation started (the plot's `landPrep.startedAt`). */
    prepKey: string;
    todayKey: string;
    language: string;
    wordKey: PlantingWordKey;
    /** Absent: the mark only (a seat that may not change the farm's setup is not asked). Resolves false when the day could not be saved. */
    onSave?: (dayOneKey: string) => Promise<boolean>;
}

export const PlotDayOneAsk: React.FC<PlotDayOneAskProps> = ({ plotId, prepKey, todayKey, language, wordKey, onSave }) => {
    const words = plotStartWords(language, wordKey);
    const [open, setOpen] = useState(false);
    const [picked, setPicked] = useState('');
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [shown, setShown] = useState<CalendarMonth>(() => monthOf(todayKey));
    const day = landPreparationDay({ landPrep: { startedAt: prepKey } }, todayKey);

    const save = async () => {
        if (!onSave || picked === '' || busy) return;
        setBusy(true);
        setFailed(false);
        const ok = await onSave(picked).catch(() => false);
        setBusy(false);
        if (ok) setOpen(false); else setFailed(true);
    };

    const grid = monthGrid(shown);
    return (
        <div className="space-y-2" data-testid={`plot-prep-${plotId}`}>
            <span data-testid={`plot-prep-chip-${plotId}`} className={`inline-block rounded-full px-2.5 py-0.5 text-[14px] font-extrabold ${PREP_CELL}`}>
                {day != null ? words.prepChip(day) : `${words.prepCell} · —`}
            </span>
            {onSave && !open && (
                <button type="button" onClick={() => { setOpen(true); setPicked(''); setFailed(false); setShown(monthOf(todayKey)); }}
                    data-testid={`plot-dayone-ask-${plotId}`}
                    className="flex min-h-[44px] w-full items-center justify-center rounded-full bg-emerald-700 px-4 text-[15px] font-extrabold text-white">
                    {words.askDayOne}
                </button>
            )}
            {onSave && open && (
                <div className="space-y-2 rounded-2xl bg-white p-2 ring-1 ring-slate-300" data-testid={`plot-dayone-cal-${plotId}`}>
                    <div className="flex items-center justify-between">
                        <button type="button" onClick={() => setShown(shiftMonth(shown, -1))} disabled={sameMonth(shown, monthOf(prepKey))} aria-label={words.prevMonth}
                            data-testid={`plot-dayone-prev-${plotId}`} className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-800 disabled:opacity-30">
                            <ChevronLeft size={20} aria-hidden="true" />
                        </button>
                        <b className="text-[17px] font-extrabold text-slate-900">{words.monthName(shown.month)} {words.year(shown.year)}</b>
                        <button type="button" onClick={() => setShown(shiftMonth(shown, 1))} disabled={sameMonth(shown, monthOf(todayKey))} aria-label={words.nextMonth}
                            data-testid={`plot-dayone-next-${plotId}`} className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 text-slate-800 disabled:opacity-30">
                            <ChevronRight size={20} aria-hidden="true" />
                        </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                        {words.weekdays.map(w => <span key={w} className="text-center text-[14px] font-bold text-slate-600">{w}</span>)}
                        {Array.from({ length: grid.blanks }, (_, i) => <span key={`b${i}`} />)}
                        {grid.cells.map(c => {
                            const isToday = c.key === todayKey;
                            const isDay1 = c.key === picked;
                            const isPrepDay = c.key === prepKey;
                            const inPrep = !isDay1 && c.key >= prepKey && (picked !== '' ? c.key < picked : isPrepDay);
                            const out = c.key > todayKey || c.key < prepKey;
                            const sub = isDay1 ? words.day1 : isPrepDay ? words.prepCell : isToday ? words.todayCell : '';
                            return (
                                <button key={c.key} type="button" disabled={out} onClick={() => { setPicked(c.key); setFailed(false); }}
                                    data-testid={`plot-dayone-cell-${c.key}`} data-day1={isDay1 ? 'true' : undefined} data-prep={inPrep ? 'true' : undefined}
                                    aria-label={`${digitsFor(c.day, language)} ${words.monthName(shown.month)}${sub ? ` · ${sub}` : ''}`} aria-pressed={isDay1}
                                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl p-0 text-[16px] font-bold leading-none disabled:opacity-30 ${isDay1 ? 'bg-emerald-700 text-white' : inPrep ? PREP_CELL : 'bg-slate-100 text-slate-900'} ${isToday ? (isDay1 ? 'ring-2 ring-inset ring-white' : 'ring-2 ring-inset ring-emerald-900') : ''}`}>
                                    {digitsFor(c.day, language)}
                                    {sub && <span className="mt-0.5 whitespace-nowrap text-[14px] font-extrabold leading-none">{sub}</span>}
                                </button>
                            );
                        })}
                    </div>
                    {failed && (
                        <p role="alert" className="m-0 flex items-center gap-1.5 text-[14px] font-bold text-red-700" data-testid={`plot-dayone-failed-${plotId}`}>
                            <AlertTriangle size={16} aria-hidden="true" /> {words.dayOneNotSent}
                        </p>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setOpen(false)} data-testid={`plot-dayone-cancel-${plotId}`}
                            className="min-h-[44px] rounded-full bg-white text-[15px] font-extrabold text-slate-800 ring-1 ring-slate-300">{words.dayOneCancel}</button>
                        <button type="button" onClick={() => { void save(); }} disabled={picked === '' || busy} data-testid={`plot-dayone-save-${plotId}`}
                            className="min-h-[44px] rounded-full bg-emerald-700 text-[15px] font-extrabold text-white disabled:opacity-40">{words.dayOneSave}</button>
                    </div>
                </div>
            )}
        </div>
    );
};
