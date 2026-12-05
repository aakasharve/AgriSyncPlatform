/**
 * spec: plr-d10 lane G-MONEY review fix B001 (founder D-18) - "ही कोणत्या नोंदीची पुन्हा नोंद आहे?": from a line he says
 * is a double, he names the entry it repeats (the server takes no ₹0 without it). The two then stand side by side and he
 * says which one counts. New screen element (PROPOSED).
 */
import React from 'react';
import { GlassCard } from '../../../shared/components/ui/placeUi';
import type { MoneyQuestions } from './MoneyQuestions';
import { pairOf, sameAsCandidates } from './possibleRepeat';
import { QuestionSheet, RowButton } from './QuestionSheet';
import { QUESTION_WORDS, amountIn, categoryIn, dayIn, listIn, noteIn, plotNameIn } from './questionWords';

export const SameAsSheet: React.FC<{ entryId: string; q: MoneyQuestions; onClose: () => void }> = ({ entryId, q, onClose }) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const others = sameAsCandidates(q.snapshot, entryId);

    const pick = (otherId: string) => {
        const pair = pairOf(q.snapshot, [entryId], [otherId]);
        if (!pair) return;
        onClose();
        q.open({ kind: 'repeat', pairKey: pair.key, ids: [[entryId], [otherId]], choosing: true });
    };

    return (
        <QuestionSheet testId="same-as-sheet" lang={lang} title={w.sameAsTitle} onClose={onClose}>
            {others.length === 0 && <p className="m-0 text-[14px] font-bold text-stone-700">{w.sameAsNone}</p>}
            {others.map(({ event, effectiveAmount }) => {
                const plot = event.plotId ? plotNameIn(q.plot(event.plotId), lang) : '';
                const what = [noteIn(event.notes, lang) || categoryIn(event.category, lang), event.vendorName?.trim(), plot].filter(Boolean) as string[];
                return (
                    <GlassCard key={event.id} className="flex items-center justify-between gap-3">
                        <span className="min-w-0">
                            <span className="block text-[18px] font-extrabold text-stone-900">{amountIn(effectiveAmount, lang)}</span>
                            <span className="block break-words text-[13.5px] font-bold text-stone-700">{dayIn(event.dateTime.slice(0, 10), lang)} · {listIn(what, lang)}</span>
                        </span>
                        <span className="shrink-0">
                            <RowButton testId={`same-as-pick-${event.id}`} onClick={() => pick(event.id)}>{w.thisOne}</RowButton>
                        </span>
                    </GlassCard>
                );
            })}
        </QuestionSheet>
    );
};
