/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - "खर्च कसा वाटायचा?": the original expense, then समान वाटा (each plot's
 * part shown before anything is confirmed), वेगळी वाटणी (the one blank plot takes the rest), नंतर ठरवू. Who may change
 * money confirms; anyone else who sees the money suggests (kept on this phone, said so). A split already confirmed,
 * waiting, sent or held by the server is only shown, with who and when; one left behind by a changed amount may be
 * made again (review fix B006).
 */
import React, { useState } from 'react';
import { Divide, PencilLine, Clock3 } from 'lucide-react';
import { BigButton, GlassCard, Tap } from '../../../shared/components/ui/placeUi';
import type { MoneyQuestions } from './MoneyQuestions';
import { QuestionSheet } from './QuestionSheet';
import { SplitSummary, contextLine } from './SplitSummary';
import { QUESTION_WORDS, amountIn, plotNameIn } from './questionWords';
import { canSplit, confirmSplit, fillCustom, isRefusal, proposeSplit, splitEqually, type SharedExpense } from './sharedExpense';

type Mode = 'equal' | 'custom';

export const SplitSheet: React.FC<{ expense: SharedExpense; q: MoneyQuestions; onClose: () => void }> = ({ expense, q, onClose }) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const mayConfirm = q.seat.mayConfirm;
    const proposal = expense.proposal;
    const [mode, setMode] = useState<Mode | null>(proposal ? 'custom' : null);
    const [typed, setTyped] = useState<Record<string, string>>(
        () => Object.fromEntries((proposal?.shares ?? []).map(s => [s.plotId, String(s.amount)])),
    );
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);

    const ids = expense.plots.map(p => p.plotId);
    const equal = splitEqually(expense.amount, ids);
    const fill = fillCustom(expense.amount, ids, typed);
    const shares = mode === 'equal' ? equal : mode === 'custom' ? fill.shares : null;
    const open = canSplit(expense);
    const refusedNote = isRefusal(expense.refusalCode, 'SplitPlotNotDecided') ? w.stateNote.refusedUndecided
        : isRefusal(expense.refusalCode, 'SplitPlotNotInRecord') ? w.stateNote.refusedPlot : w.stateNote.refused;
    const whole = amountIn(expense.amount, lang);
    const touched = Object.values(typed).some(v => v.trim() !== '');

    const submit = async () => {
        if (!shares || saving) return;
        setSaving(true);
        setFailed(false);
        try {
            if (mayConfirm) await confirmSplit(expense, shares);
            else await proposeSplit(expense, shares, { userId: q.seat.userId, name: q.seat.ownName });
            onClose();
        } catch (error) {
            console.error('The split could not be kept', error);
            setFailed(true);
            setSaving(false);
        }
    };

    const option = (key: Mode, label: string, icon: React.ReactNode) => (
        <Tap onClick={() => setMode(key)} aria-pressed={mode === key} data-testid={`split-${key}`}
            className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-4 text-left text-[16px] font-extrabold ${mode === key ? 'bg-blue-700 text-white' : 'bg-white text-stone-900 ring-1 ring-stone-300'}`}>
            {icon}{label}
        </Tap>
    );

    return (
        <QuestionSheet testId="split-sheet" lang={lang} title={w.splitTitle} onClose={onClose}>
            {open
                ? <p className="m-0 text-[19px] font-extrabold leading-snug text-stone-900" data-testid="split-question">{w.question(whole, ids.length)}</p>
                : null}
            <p className="m-0 text-[14px] font-bold text-stone-700" data-testid="split-context">{contextLine(expense, lang)}</p>

            {/* A split left behind by a changed amount is shown (who made it, when) above the way to split again. */}
            {(!open || expense.state === 'outdated') && <SplitSummary expense={expense} q={q} />}

            {open && (
                <>
                    {expense.state === 'refused' && <p className="m-0 rounded-2xl bg-amber-50 p-3 text-[14px] font-bold text-amber-900">{refusedNote}</p>}
                    {proposal && <p className="m-0 rounded-2xl bg-amber-50 p-3 text-[14px] font-bold text-amber-900" data-testid="split-proposal">{w.proposedBy(proposal.byName)}</p>}
                    <p className="m-0 text-[13.5px] font-semibold leading-snug text-stone-600">{w.untilThen}</p>

                    {option('equal', w.equal, <Divide size={20} aria-hidden="true" />)}
                    {mode === 'equal' && (
                        <GlassCard>
                            {expense.plots.map(plot => (
                                <p key={plot.plotId} className="m-0 flex justify-between gap-3 py-1 text-[16px] font-extrabold text-stone-900" data-testid={`split-part-${plot.plotId}`}>
                                    <span className="min-w-0 truncate">{plotNameIn(plot, lang)}</span>
                                    <span className="shrink-0">{amountIn(equal.find(s => s.plotId === plot.plotId)!.amount, lang)}</span>
                                </p>
                            ))}
                            <p className="m-0 mt-1 text-[13px] font-semibold text-stone-600">{w.equalHint}</p>
                        </GlassCard>
                    )}

                    {option('custom', w.custom, <PencilLine size={20} aria-hidden="true" />)}
                    {mode === 'custom' && (
                        <GlassCard>
                            {expense.plots.map(plot => {
                                const rest = fill.autoPlotId === plot.plotId ? fill.values[plot.plotId] : null;
                                const name = plotNameIn(plot, lang);
                                return (
                                    <label key={plot.plotId} className="block py-1.5">
                                        <span className="block text-[14px] font-extrabold text-stone-800">{name}</span>
                                        <input
                                            type="text" inputMode="decimal" value={typed[plot.plotId] ?? ''}
                                            aria-label={w.amountFor(name)} data-testid={`split-amount-${plot.plotId}`}
                                            onChange={e => setTyped(t => ({ ...t, [plot.plotId]: e.target.value }))}
                                            placeholder={rest !== null && rest > 0 ? amountIn(rest, lang) : '₹'}
                                            className="mt-1 min-h-[48px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[18px] font-extrabold text-stone-900"
                                        />
                                        {rest !== null && rest > 0 && (
                                            <span className="mt-1 block text-[13.5px] font-extrabold text-emerald-800" data-testid={`split-rest-${plot.plotId}`}>
                                                {w.rest}: {amountIn(rest, lang)}
                                            </span>
                                        )}
                                    </label>
                                );
                            })}
                            {fill.problem && touched && (
                                <p className="m-0 mt-1 text-[14px] font-extrabold text-rose-700" data-testid="split-problem" role="status">{w.problem[fill.problem](whole)}</p>
                            )}
                        </GlassCard>
                    )}

                    <Tap onClick={onClose} data-testid="split-later"
                        className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-white px-4 text-left text-[16px] font-extrabold text-stone-900 ring-1 ring-stone-300">
                        <Clock3 size={20} aria-hidden="true" />{w.later}
                    </Tap>

                    {mode && (
                        <>
                            <p className="m-0 text-[13px] font-semibold leading-snug text-stone-600">{mayConfirm ? w.confirmNote : w.proposeNote}</p>
                            <BigButton onClick={() => void submit()} disabled={!shares || saving} testId="split-confirm">{mayConfirm ? w.confirm : w.propose}</BigButton>
                        </>
                    )}
                    {failed && <p className="m-0 text-[14px] font-extrabold text-rose-700" role="status">{w.failed}</p>}
                </>
            )}
        </QuestionSheet>
    );
};
