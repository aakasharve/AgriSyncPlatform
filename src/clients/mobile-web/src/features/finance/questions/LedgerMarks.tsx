/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18, D-19, D-41) - what a row of the वही says and offers about its money:
 * where a several-plot split stands (in place of "not on a plot"), a possible repeat to compare, "बिल पाहा", and (सविस्तर)
 * the split's parts with who and when, or "बिल जोडा". New screen elements (PROPOSED). Without a
 * `MoneyQuestionsProvider` value - which a seat that may not see the farm's money never gets - the row is as it was.
 */
import React from 'react';
import { Copy, FileText, Paperclip, Split } from 'lucide-react';
import { Chip, type Tone } from '../../../shared/components/ui/placeUi';
import { billOf, mayAttachBill } from './entryBills';
import { useMoneyQuestions } from './MoneyQuestions';
import { countedElsewhere } from './moneySnapshot';
import type { RepeatPair, RepeatState } from './possibleRepeat';
import { RowButton } from './QuestionSheet';
import { QUESTION_WORDS, fontFor, type QLang } from './questionWords';
import { maySplit, type SharedExpense, type SplitState } from './sharedExpense';
import { SplitSummary } from './SplitSummary';

const SPLIT_TONE: Record<SplitState, Tone> = {
    pending: 'amber', waiting: 'blue', sent: 'blue', confirmed: 'green', refused: 'rose', standing: 'amber', outdated: 'amber',
};
const PAIR_TONE: Record<RepeatState, Tone> = { asking: 'amber', sending: 'blue', failed: 'rose' };

/** Where a possible repeat stands: to be asked, waiting for the server, or not done. */
export const PairChip: React.FC<{ pair: RepeatPair; lang: QLang }> = ({ pair, lang }) => {
    const w = QUESTION_WORDS[lang];
    const label = pair.state === 'sending' ? w.sendingChip : pair.state === 'failed' ? w.failedChip : w.repeatChip;
    return <Chip tone={PAIR_TONE[pair.state]}>{label}</Chip>;
};

/** The words on the button that opens a split: do it, do it again, suggest it, or only look. */
export function splitAction(expense: SharedExpense, mayConfirm: boolean, lang: QLang): string {
    const w = QUESTION_WORDS[lang];
    if (!maySplit(expense.state)) return w.seeSplit;
    if (!mayConfirm) return w.suggestIt;
    return expense.state === 'outdated' ? w.splitAgain : w.splitIt;
}

export const EntryPlotChip: React.FC<{ entryId: string; fallback: React.ReactNode }> = ({ entryId, fallback }) => {
    const q = useMoneyQuestions();
    const expense = q?.shared.find(x => x.costEntryId === entryId);
    if (!q || !expense) return <>{fallback}</>;
    return (
        <span data-testid={`split-chip-${entryId}`} lang={q.language} style={{ fontFamily: fontFor(q.language) }}>
            <Chip tone={SPLIT_TONE[expense.state]}>{QUESTION_WORDS[q.language].state[expense.state]}</Chip>
        </span>
    );
};

export const EntryQuestionActions: React.FC<{ entryId: string; detail: boolean }> = ({ entryId, detail }) => {
    const q = useMoneyQuestions();
    const fact = q?.snapshot.byId.get(entryId);
    if (!q || !fact || fact.event.farmId !== q.seat.farmId) return null;
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const expense = q.shared.find(x => x.costEntryId === entryId);
    const mine = q.repeats.filter(p => p.earlier.entryIds.includes(entryId) || p.newer.entryIds.includes(entryId));
    // An answer already given (waiting, or not done) is shown before another pair that is only a question.
    const pair = mine.find(p => p.state !== 'asking') ?? mine[0];
    const bill = billOf(q.snapshot, entryId);
    const elsewhere = !!countedElsewhere(fact);
    const canAdd = detail && !bill && !elsewhere && mayAttachBill(fact);
    if (!expense && !pair && !bill && !elsewhere && !canAdd) return null;

    return (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" lang={lang} style={{ fontFamily: fontFor(lang) }}>
            {expense && (
                <RowButton testId={`split-open-${entryId}`} onClick={() => q.open({ kind: 'split', costEntryId: entryId })}>
                    <Split size={14} aria-hidden="true" />{splitAction(expense, q.seat.mayConfirm, lang)}
                </RowButton>
            )}
            {expense?.proposal && <Chip tone="amber">{w.suggestionWaiting}</Chip>}
            {pair && (
                <>
                    <PairChip pair={pair} lang={lang} />
                    <RowButton testId={`repeat-open-${entryId}`} onClick={() => q.open({ kind: 'repeat', pairKey: pair.key })}>
                        <Copy size={14} aria-hidden="true" />{w.compare}
                    </RowButton>
                </>
            )}
            {elsewhere && <Chip tone="stone">{w.countedElsewhere}</Chip>}
            {bill && (
                <RowButton testId={`bill-view-${entryId}`} onClick={() => q.open({ kind: 'bill', entryId })}>
                    <FileText size={14} aria-hidden="true" />{w.viewBill}
                </RowButton>
            )}
            {canAdd && (
                <RowButton testId={`bill-add-${entryId}`} onClick={() => q.open({ kind: 'bill', entryId })}>
                    <Paperclip size={14} aria-hidden="true" />{w.addBill}
                </RowButton>
            )}
            {detail && expense?.shares && (
                <div className="w-full rounded-2xl bg-stone-50 p-2.5 ring-1 ring-stone-200" data-testid={`split-detail-${entryId}`}>
                    <SplitSummary expense={expense} q={q} />
                </div>
            )}
        </div>
    );
};
