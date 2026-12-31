/**
 * S5 stage 1 (D-206) - ONE rate-list estimate line, the same on the result screen and the money home (the look of the dashed amber
 * `MachineEstimateCard` lines):
 *   - the day and his machine; "२ तास × ₹ 900 तासाला" or "३ एकर × ₹ 800 एकरी · प्लॉटचं पूर्ण क्षेत्र धरून"; "अंदाजे ₹ 1,800"; and where it came
 *     from: "दरपत्रकातून · दर आवृत्ती ‹v›";
 *   - a rate the record cannot use: the rate and "नोंदीत किती ते सांगितलेलं नाही" (no amount); a refusal: its plain words (no amount);
 *   - for a seat that confirms (the server's rule): "हा खर्च बरोबर" / "बदला" (a sheet: another amount, an optional reason); for a seat the server
 *     would refuse, one line saying who confirms it; otherwise nothing (`ConfirmOffer`, review B004);
 *   - the tap re-checks the estimate: changed since shown = the new one is shown with "दर बदलला आहे…" and nothing is saved.
 * `UnsentConfirmLine`: a confirmed line not on the server yet - "पक्का केला — अजून पाठवलेला नाही", or the refusal words.
 */
import React, { useState } from 'react';
import { rateDate, rateRupees, perWhat } from '../farmRates/farmRateFormat';
import { farmRateWords } from '../farmRates/farmRateWords';
import { machineRateWords } from '../machineRates/machineRateWords';
import { correctionWords } from '../../logs/components/correction/correctionWords';
import type { ConfirmOutcome, ShownEstimate } from './confirmEstimate';
import { estimateWords } from './estimateWords';
import type { RecordEstimate } from './recordEstimate';
import { RateConfirmSheet } from './RateConfirmSheet';
import type { UnsentConfirm } from './useRecordEstimates';

/**
 * What the line offers (review B004): `confirm` = the two buttons; `noRight` = "someone who checks money entries confirms this cost" (ONLY for
 * a seat the server would refuse); `quiet` = nothing (rights not known yet, no save path yet, or a line that cannot be confirmed here).
 */
export type ConfirmOffer = 'confirm' | 'noRight' | 'quiet';

interface EstimateLineProps {
    estimate: RecordEstimate;
    language: string;
    offer: ConfirmOffer;
    onConfirm: (shown: ShownEstimate, amount: number, reason?: string) => Promise<ConfirmOutcome>;
    testId: string;
    /** R18 W6.1 (D-244): the record is his own (पक्का करा) or someone else's (मंजूर करा). Absent = today's words. */
    own?: boolean;
}

const LINE = 'rounded-2xl bg-white/90 p-3 ring-1 ring-amber-200';

export const EstimateLine: React.FC<EstimateLineProps> = ({ estimate: given, language, offer, onConfirm, testId, own = true }) => {
    const words = estimateWords(language, own);
    const machineWords = machineRateWords(language);
    const rateWords = farmRateWords(language);
    // After a re-check found another estimate, THAT one is shown (and confirmed next) until the screen's own estimate catches up.
    const [fresh, setFresh] = useState<{ from: RecordEstimate; to: RecordEstimate | null } | null>(null);
    const [notice, setNotice] = useState<'rateChanged' | 'failed' | null>(null);
    const [sheet, setSheet] = useState(false);
    const [saving, setSaving] = useState(false);
    const shownNow = fresh && fresh.from === given ? fresh.to : given;
    if (!shownNow) {
        return <li className={LINE} data-testid={testId}><p className="m-0 text-[13px] font-bold text-amber-900" data-testid={`${testId}-notice`}>{words.rateChanged}</p></li>;
    }
    const estimate = shownNow;

    const confirm = async (amount: number, reason?: string) => {
        if (estimate.kind !== 'estimate' || saving) return;
        setSaving(true);
        const outcome = await onConfirm(estimate, amount, reason).catch((): ConfirmOutcome => ({ kind: 'failed' }));
        setSaving(false);
        if (outcome.kind === 'saved') { setSheet(false); setNotice(null); return; }
        if (outcome.kind === 'rateChanged') { setSheet(false); setFresh({ from: given, to: outcome.fresh }); setNotice('rateChanged'); return; }
        setNotice('failed');
    };

    const title = [rateDate(estimate.dateKey, language), estimate.machine?.name].filter(Boolean).join(' · ');
    const per = estimate.rate ? perWhat(estimate.rate, rateWords) : '';

    return (
        <li className={LINE} data-testid={testId}>
            <p className="m-0 text-[14px] font-extrabold text-stone-800 [overflow-wrap:anywhere]">{title}</p>
            {estimate.kind === 'estimate' && (
                <>
                    <p className="m-0 mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 text-[13.5px] font-bold text-stone-600">
                        <span data-testid={`${testId}-basis`}>
                            {estimate.basis === 'PerHour'
                                ? `${machineWords.hours(estimate.quantity)} × ${rateRupees(estimate.rate.amount)} ${per}`
                                : `${words.acres(estimate.quantity)} × ${rateRupees(estimate.rate.amount)} ${per} · ${words.wholePlotArea}`}
                        </span>
                        <span className="text-[15px] font-extrabold text-amber-800" data-testid={`${testId}-amount`}>{words.estimated(rateRupees(estimate.amount))}</span>
                    </p>
                    <p className="m-0 text-[12.5px] font-bold text-stone-500" data-testid={`${testId}-source`}>{words.source(estimate.rate.version)}</p>
                </>
            )}
            {estimate.kind === 'noQuantity' && (
                <p className="m-0 mt-0.5 text-[13px] font-bold leading-snug text-stone-600">{machineWords.noQuantity(rateRupees(estimate.rate.amount), per)}</p>
            )}
            {estimate.kind === 'refused' && (
                <p className="m-0 mt-0.5 text-[13px] font-bold leading-snug text-stone-600" data-testid={`${testId}-refused`}>{words.refusal[estimate.why]}</p>
            )}
            {notice && <p className="m-0 mt-1 text-[13px] font-bold text-amber-900" role="status" data-testid={`${testId}-notice`}>{notice === 'rateChanged' ? words.rateChanged : words.saveFailed}</p>}
            {estimate.kind === 'estimate' && offer === 'confirm' && (
                <div className="mt-2 flex gap-2">
                    <button type="button" disabled={saving} onClick={() => void confirm(estimate.amount)} data-testid={`${testId}-confirm`}
                        className="min-h-[44px] flex-[2] rounded-xl bg-emerald-700 px-3 text-[14.5px] font-extrabold text-white disabled:opacity-50">{words.confirm}</button>
                    <button type="button" disabled={saving} onClick={() => setSheet(true)} data-testid={`${testId}-change`}
                        className="min-h-[44px] flex-1 rounded-xl border-2 border-amber-700 bg-white px-3 text-[14.5px] font-extrabold text-amber-800 disabled:opacity-50">{words.change}</button>
                </div>
            )}
            {estimate.kind === 'estimate' && offer === 'noRight' && (
                <p className="m-0 mt-1.5 text-[12.5px] font-bold leading-snug text-stone-600" data-testid={`${testId}-no-right`}>{words.noRight}</p>
            )}
            {sheet && estimate.kind === 'estimate' && (
                <RateConfirmSheet estimate={estimate} title={title} words={words} saving={saving} onClose={() => setSheet(false)}
                    onSave={(amount, reason) => void confirm(amount, reason)} />
            )}
        </li>
    );
};

/** A confirmed line of the record that the server has not taken yet (held), or has refused. */
export const UnsentConfirmLine: React.FC<{ item: UnsentConfirm; language: string; testId: string; own?: boolean }> = ({ item, language, testId, own = true }) => {
    const words = estimateWords(language, own);
    const refused = item.state.state === 'refused';
    const why = item.state.state !== 'refused' ? '' : item.state.why === 'right' ? words.refused
        : item.state.why === 'mark' ? words.refusedMark : item.state.why === 'orphan' ? words.refusedOrphan : correctionWords(language).serverRefused;
    return (
        <li className={LINE} data-testid={testId} data-state={item.state.state}>
            <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-2 text-[14px] font-extrabold text-stone-800">
                <span>{rateDate(item.dateKey, language)}</span>
                {typeof item.line.totalAmount === 'number' && <span className="text-stone-700">{rateRupees(item.line.totalAmount)}</span>}
            </p>
            <p className={`m-0 mt-0.5 text-[13px] font-bold leading-snug ${refused ? 'text-red-700' : 'text-amber-900'}`} role="status">
                {refused ? why : words.held}
            </p>
        </li>
    );
};
