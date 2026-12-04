/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - an expense in one line ("२७ ऑक्टोबर · फवारणी · ₹३,००० · plots"), and a
 * split as it stands: each plot's part, where it is (sent / not counted), and who recorded it and when.
 */
import React from 'react';
import { moneyDayKey } from '../moneyDay';
import type { MoneyQuestions } from './MoneyQuestions';
import { QUESTION_WORDS, amountIn, categoryIn, dayIn, listIn, noteIn, plotNameIn, type QLang } from './questionWords';
import type { SharedExpense } from './sharedExpense';

export const contextLine = (x: SharedExpense, lang: QLang): string =>
    [dayIn(x.dateKey, lang), noteIn(x.note, lang) || categoryIn(x.category, lang), amountIn(x.amount, lang), listIn(x.plots.map(p => plotNameIn(p, lang)), lang)]
        .filter(Boolean).join(' · ');

export const SplitSummary: React.FC<{ expense: SharedExpense; q: Pick<MoneyQuestions, 'language' | 'nameOf'> }> = ({ expense, q }) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const note = expense.state === 'waiting' || expense.state === 'sent' || expense.state === 'standing' || expense.state === 'outdated'
        ? w.stateNote[expense.state]
        : expense.state === 'confirmed' && expense.ownNotTaken ? w.stateNote.ownNotTaken : '';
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
