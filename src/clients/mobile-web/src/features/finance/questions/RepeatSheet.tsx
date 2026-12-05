/**
 * spec: plr-d10 lane G-MONEY (founder D-18; audit B10) - "ही त्याच खरेदीची नोंद आहे का?": the two entries side by side
 * with everything that is known of each, and his answer. Saving was never blocked: both are already saved and counted.
 * "एकच खरेदी" (only who may change money) asks which one counts, then asks the server to correct the other to ₹0 -
 * never deleted. Until the server has done it the sheet says it is waiting, and when it did not happen it says so and
 * offers it again (review fix B001). The entry carrying the plots is the one that may be kept (review fix B005).
 */
import React, { useState } from 'react';
import { BigButton, GlassCard } from '../../../shared/components/ui/placeUi';
import { billOf } from './entryBills';
import type { MoneyQuestions } from './MoneyQuestions';
import { keepBoth, keepOne, keptIsLeaving, type RepeatPair, type RepeatSide } from './possibleRepeat';
import { QuestionSheet, RowButton } from './QuestionSheet';
import { QUESTION_WORDS, amountIn, categoryIn, dayIn, listIn, noteIn, plotNameIn } from './questionWords';

type Which = 'earlier' | 'newer';

export const RepeatSheet: React.FC<{ pair: RepeatPair; q: MoneyQuestions; choosing?: boolean; onClose: () => void }> = ({
    pair, q, choosing: startChoosing = false, onClose,
}) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const mayConfirm = q.seat.mayConfirm;
    const [choosing, setChoosing] = useState(startChoosing && mayConfirm);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);

    const answer = async (work: () => Promise<void>, then: () => void) => {
        if (saving) return;
        setSaving(true);
        setFailed(false);
        try {
            await work();
            setSaving(false);
            then();
        } catch (error) {
            console.error('The answer about the two entries could not be kept', error);
            setFailed(true);
            setSaving(false);
        }
    };
    // The sheet stays: only the server's answer makes "same purchase" done (then the pair, and the sheet, are gone).
    const sameKeeping = (which: Which) => void answer(() => keepOne(pair, which), () => setChoosing(false));

    const blocked = (which: Which, why: string | null) => (why
        ? <p className="m-0 mt-2 text-[12.5px] font-bold leading-snug text-amber-900" data-testid={`repeat-blocked-${which}`}>{why}</p>
        : null);

    const card = (side: RepeatSide, which: Which) => {
        const other = which === 'earlier' ? pair.newer : pair.earlier;
        const vendor = side.facts.map(f => f.event.vendorName?.trim()).find(Boolean);
        const notes = [...new Set(side.facts.map(f => noteIn(f.event.notes, lang)).filter(Boolean))];
        const plots = side.plotIds.map(id => plotNameIn(q.plot(id), lang));
        const billEntry = side.entryIds.find(id => billOf(q.snapshot, id));
        return (
            <GlassCard testId={`repeat-${which}`} className="min-w-0">
                <p className="m-0 text-[12.5px] font-extrabold text-stone-500">{which === 'earlier' ? w.earlier : w.newer}</p>
                <p className="m-0 text-[22px] font-extrabold text-stone-900">{amountIn(side.amount, lang)}</p>
                <p className="m-0 text-[13.5px] font-bold text-stone-800">{dayIn(side.dateKey, lang)}</p>
                <p className="m-0 text-[13.5px] font-bold text-stone-800">{side.categories.map(c => categoryIn(c, lang)).join(', ')}</p>
                {notes.length > 0 && <p className="m-0 break-words text-[13.5px] font-semibold text-stone-700">{notes.join(', ')}</p>}
                {vendor && <p className="m-0 break-words text-[13.5px] font-semibold text-stone-700">{vendor}</p>}
                {plots.length > 0 && <p className="m-0 text-[13.5px] font-semibold text-stone-700">{listIn(plots, lang)}</p>}
                <p className="m-0 mt-1 text-[12.5px] font-extrabold text-stone-500">{side.fromBill ? w.fromBill : w.noBill}</p>
                {!choosing && pair.kept === which && <p className="m-0 mt-1 text-[12.5px] font-extrabold text-blue-800">{w.keeping}</p>}
                {billEntry && <div className="mt-2"><RowButton testId={`repeat-bill-${which}`} onClick={() => q.open({ kind: 'bill', entryId: billEntry })}>{w.viewBill}</RowButton></div>}
                {choosing && (blocked(which, other.plotStake > side.plotStake
                    ? (other.plotStake === 3 ? w.keepOtherForSplit : w.keepOtherForPlots)
                    // An entry he already answered away cannot now be the one kept (second review, finding 8).
                    : keptIsLeaving(q.snapshot.sameAsRows, pair, which) ? w.keepNotLeaving : null)
                    ?? (
                        <div className="mt-2">
                            <BigButton testId={`repeat-keep-${which}`} disabled={saving} onClick={() => sameKeeping(which)}>{w.keepThis}</BigButton>
                        </div>
                    ))}
            </GlassCard>
        );
    };

    const separate = (
        <>
            <BigButton tone="white" testId="repeat-separate" disabled={saving} onClick={() => void answer(() => keepBoth(pair), onClose)}>{w.separate}</BigButton>
            <BigButton tone="white" testId="repeat-later" onClick={onClose}>{w.later}</BigButton>
            <p className="m-0 text-[12.5px] font-semibold text-stone-500">{w.separateLocal}</p>
        </>
    );
    const ownerDecides = <p className="m-0 rounded-2xl bg-stone-100 p-3 text-[14px] font-bold text-stone-700">{w.ownerDecides}</p>;

    let actions: React.ReactNode;
    if (choosing) {
        actions = (
            <>
                <p className="m-0 rounded-2xl bg-amber-50 p-3 text-[14px] font-bold text-amber-900" data-testid="repeat-which">{w.which}</p>
                <BigButton tone="white" testId="repeat-back" onClick={() => setChoosing(false)}>{w.back}</BigButton>
            </>
        );
    } else if (pair.state === 'sending') {
        actions = (
            <>
                <p className="m-0 rounded-2xl bg-blue-50 p-3 text-[14px] font-bold text-blue-900" data-testid="repeat-sending" role="status">{w.repeatSending}</p>
                <BigButton tone="white" testId="repeat-close" onClick={onClose}>{w.close}</BigButton>
            </>
        );
    } else if (pair.state === 'failed') {
        const kept = pair.kept;
        actions = (
            <>
                <p className="m-0 rounded-2xl bg-rose-50 p-3 text-[14px] font-bold text-rose-800" data-testid="repeat-failed" role="status">{w.repeatFailed}</p>
                {mayConfirm && kept
                    ? (
                        <>
                            <BigButton testId="repeat-retry" disabled={saving} onClick={() => sameKeeping(kept)}>{w.retry}</BigButton>
                            <BigButton tone="white" testId="repeat-same" onClick={() => setChoosing(true)}>{w.chooseAgain}</BigButton>
                        </>
                    )
                    : ownerDecides}
                {separate}
            </>
        );
    } else {
        actions = (
            <>
                {mayConfirm ? <BigButton testId="repeat-same" onClick={() => setChoosing(true)}>{w.same}</BigButton> : ownerDecides}
                {separate}
            </>
        );
    }

    return (
        <QuestionSheet testId="repeat-sheet" lang={lang} title={w.repeatTitle} onClose={onClose}>
            {pair.state === 'asking' && <p className="m-0 text-[13.5px] font-semibold leading-snug text-stone-700">{w.repeatNote}</p>}
            {pair.serverFlagged && <p className="m-0 text-[13.5px] font-bold text-amber-900">{w.serverFlag}</p>}
            <div className="grid grid-cols-2 gap-2">
                {card(pair.earlier, 'earlier')}
                {card(pair.newer, 'newer')}
            </div>
            {actions}
            {failed && <p className="m-0 text-[14px] font-extrabold text-rose-700" role="status">{w.failed}</p>}
        </QuestionSheet>
    );
};
