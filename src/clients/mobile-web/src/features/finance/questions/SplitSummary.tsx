/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - an expense in one line ("२७ ऑक्टोबर · फवारणी · ₹३,००० · plots"), and a
 * split as it stands: each plot's part, where it is (sent / not counted), and who recorded it and when.
 */
import React from 'react';
import { openPlaceWords } from '../../logs/components/openPlace/openPlaceWords';
import { moneyDayKey } from '../moneyDay';
import type { MoneyQuestions } from './MoneyQuestions';
import { QUESTION_WORDS, amountIn, categoryIn, dayIn, listIn, noteIn, plotNameIn, type QLang } from './questionWords';
import { isRefusal, type SharedExpense } from './sharedExpense';

export const contextLine = (x: SharedExpense, lang: QLang): string =>
    [dayIn(x.dateKey, lang), noteIn(x.note, lang) || categoryIn(x.category, lang), amountIn(x.amount, lang),
        // G60 - while the plot is not decided, the plots the entry is kept on are not said as its plots.
        x.placeUndecided ? openPlaceWords(lang).undecided : listIn(x.plots.map(p => plotNameIn(p, lang)), lang)]
        .filter(Boolean).join(' · ');

/**
 * What is said under a split: where it is; and, while the plot is not decided, why it cannot be made (again) yet, and for
 * one still waiting to go no promise that it will be counted on the plots (the server refuses it as things stand).
 */
function noteOf(expense: SharedExpense, lang: QLang): string {
    const w = QUESTION_WORDS[lang].stateNote;
    if (expense.placeUndecided && (expense.state === 'refused' || expense.state === 'outdated')) {
        return `${isRefusal(expense.refusalCode, 'SplitPlotNotDecided') ? w.refusedUndecided : w.notDecided} ${w.placeFirst}`;
    }
    if (expense.placeUndecided && expense.state === 'waiting') return `${w.notDecided} ${w.waitingNowhere}`;
    if (expense.state === 'waiting' || expense.state === 'sent' || expense.state === 'standing' || expense.state === 'outdated') return w[expense.state];
    return expense.state === 'confirmed' && expense.ownNotTaken ? w.ownNotTaken : '';
}

export const SplitSummary: React.FC<{ expense: SharedExpense; q: Pick<MoneyQuestions, 'language' | 'nameOf'> }> = ({ expense, q }) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const note = noteOf(expense, lang);
    return (
        <div className="space-y-1" data-testid={`split-summary-${expense.costEntryId}`}>
            {(expense.shares ?? []).map(share => (
                <p key={share.plotId} className="m-0 text-[14.5px] font-extrabold text-stone-900">
                    {plotNameIn(expense.plots.find(p => p.plotId === share.plotId), lang)} {amountIn(share.amount, lang)}
                </p>
            ))}
            {/* Review fix B008 - the farm's own day (India time), not the date in front of the instant's `T`. */}
            {expense.splitAt && <p className="m-0 text-[13px] font-bold text-stone-600">{w.splitBy(q.nameOf(expense.splitBy), dayIn(moneyDayKey(expense.splitAt), lang))}</p>}
            {note && <p className="m-0 text-[13px] font-bold leading-snug text-amber-900">{note}</p>}
        </div>
    );
};
