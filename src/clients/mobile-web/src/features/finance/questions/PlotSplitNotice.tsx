/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - beside a plot's money: "या प्लॉटच्या खर्चाची वाटणी बाकी आहे" when an expense
 * naming this plot has no counted split, so a plot total is never read as complete. The expenses are listed and each
 * can be opened. New note (the sentence is the founder's; the rest PROPOSED). Nothing for a seat that may not see money.
 */
import React from 'react';
import { MoneyQuestionsProvider, useMoneyQuestions } from './MoneyQuestions';
import { splitAction } from './LedgerMarks';
import { RowButton } from './QuestionSheet';
import { QUESTION_WORDS, fontFor } from './questionWords';
import { unsplitForPlots } from './sharedExpense';
import { contextLine } from './SplitSummary';

interface NoticeProps {
    plotIds: readonly string[];
    /** YYYY-MM-DD bounds of the figures this note stands beside. */
    fromDate?: string;
    toDate?: string;
}

const Notice: React.FC<NoticeProps> = ({ plotIds, fromDate, toDate }) => {
    const q = useMoneyQuestions();
    if (!q) return null;
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const from = fromDate?.slice(0, 10);
    const to = toDate?.slice(0, 10);
    const waiting = unsplitForPlots(q.shared, plotIds)
        .filter(x => (!from || x.dateKey >= from) && (!to || x.dateKey <= to));
    if (waiting.length === 0) return null;

    return (
        <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="plot-split-notice" lang={lang} style={{ fontFamily: fontFor(lang) }}>
            <p className="m-0 text-[14px] font-extrabold leading-snug text-amber-900">{w.plotNotice} {w.plotExcludes}</p>
            {waiting.map(expense => (
                <div key={expense.costEntryId} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-[13px] font-bold text-stone-800">{contextLine(expense, lang)}</span>
                    <span className="shrink-0">
                        <RowButton testId={`plot-split-open-${expense.costEntryId}`} onClick={() => q.open({ kind: 'split', costEntryId: expense.costEntryId })}>
                            {splitAction(expense, q.seat.mayConfirm, lang)}
                        </RowButton>
                    </span>
                </div>
            ))}
        </div>
    );
};

export const PlotSplitNotice: React.FC<NoticeProps> = props => (
    <MoneyQuestionsProvider><Notice {...props} /></MoneyQuestionsProvider>
);
