/**
 * spec: plr-d10 lane G-MONEY review fix B001 (founder D-18) - the money drawer's "दुहेरी नोंद म्हणून काढा". It writes
 * nothing itself: it opens the same "same purchase" flow, which names the entry this one repeats and shows the answer as
 * done only once the server has done it. Nothing for a seat that may not change money.
 */
import React from 'react';
import { toPaise } from '../confirmedSplits';
import { MoneyQuestionsProvider, useMoneyQuestions } from './MoneyQuestions';
import { QUESTION_WORDS, fontFor } from './questionWords';

const Button: React.FC<{ entryId: string }> = ({ entryId }) => {
    const q = useMoneyQuestions();
    const fact = q?.snapshot.byId.get(entryId);
    if (!q || !q.seat.mayConfirm || !fact || fact.event.type !== 'Expense' || toPaise(fact.effectiveAmount) <= 0) return null;
    return (
        <button type="button" onClick={() => q.open({ kind: 'same', entryId })} data-testid="mark-double"
            lang={q.language} style={{ fontFamily: fontFor(q.language) }}
            className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white">
            {QUESTION_WORDS[q.language].markDouble}
        </button>
    );
};

export const MarkDoubleButton: React.FC<{ entryId: string }> = ({ entryId }) => (
    <MoneyQuestionsProvider><Button entryId={entryId} /></MoneyQuestionsProvider>
);
