/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18) - on the money home: the expenses still not split and the entries
 * that may be one purchase, each openable. New card (PROPOSED). Nothing waiting, or a seat that may not see the farm's
 * money: nothing at all.
 */
import React from 'react';
import { GlassCard } from '../../../shared/components/ui/placeUi';
import { PairChip, splitAction } from './LedgerMarks';
import { MoneyQuestionsProvider, useMoneyQuestions } from './MoneyQuestions';
import { RowButton } from './QuestionSheet';
import { QUESTION_WORDS, amountIn, dayIn, fontFor } from './questionWords';
import { maySplit } from './sharedExpense';
import { contextLine } from './SplitSummary';

const Waiting: React.FC = () => {
    const q = useMoneyQuestions();
    if (!q) return null;
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const splits = q.shared.filter(x => maySplit(x.state));
    if (splits.length === 0 && q.repeats.length === 0) return null;

    return (
        <div lang={lang} style={{ fontFamily: fontFor(lang) }}>
            <GlassCard testId="money-questions" className="space-y-2">
                {q.repeats.length > 0 && <p className="m-0 text-[16px] font-extrabold text-stone-900">{w.homeRepeats(q.repeats.length)}</p>}
                {q.repeats.map(pair => (
                    <div key={pair.key} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 text-[13.5px] font-bold text-stone-700">
                            {amountIn(pair.newer.amount, lang)} · {dayIn(pair.newer.dateKey, lang)}
                            {pair.state !== 'asking' && <span className="mt-1 block"><PairChip pair={pair} lang={lang} /></span>}
                        </span>
                        <RowButton testId={`repeat-open-${pair.newer.entryIds[0]}`} onClick={() => q.open({ kind: 'repeat', pairKey: pair.key })}>{w.compare}</RowButton>
                    </div>
                ))}
                {splits.length > 0 && <p className="m-0 text-[16px] font-extrabold text-stone-900">{w.homeSplits(splits.length)}</p>}
                {splits.map(expense => (
                    <div key={expense.costEntryId} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 text-[13.5px] font-bold text-stone-700">{contextLine(expense, lang)}</span>
                        <span className="shrink-0">
                            <RowButton testId={`split-open-${expense.costEntryId}`} onClick={() => q.open({ kind: 'split', costEntryId: expense.costEntryId })}>
                                {splitAction(expense, q.seat.mayConfirm, lang)}
                            </RowButton>
                        </span>
                    </div>
                ))}
            </GlassCard>
        </div>
    );
};

export const MoneyQuestionsCard: React.FC<{ nameOf?: (userId: string) => string | undefined }> = ({ nameOf }) => (
    <MoneyQuestionsProvider nameOf={nameOf}><Waiting /></MoneyQuestionsProvider>
);
