/**
 * S5 stage 1 (D-206) - "बदला" on a rate-list estimate: a small sheet in the money sheets' look (`CostCorrectionSheet`) to confirm ANOTHER
 * amount, with an optional reason (never required). The estimate stays on the mark beside the amount he confirms, so a changed amount is
 * visible. Nothing is saved until "पक्का करा"; an emptied box is empty, never ₹ 0.
 */
import React, { useState } from 'react';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import { SANS } from '../../../shared/components/ui/placeUi';
import { rateRupees } from '../farmRates/farmRateFormat';
import { confirmableAmount, type ShownEstimate } from './confirmEstimate';
import type { EstimateWords } from './estimateWords';
import { SpokenReasonBox } from '../../approval/SpokenReasonBox';

interface RateConfirmSheetProps {
    estimate: ShownEstimate;
    title: string;
    words: EstimateWords;
    saving: boolean;
    onClose: () => void;
    onSave: (amount: number, reason: string) => void;
}

export const RateConfirmSheet: React.FC<RateConfirmSheetProps> = ({ estimate, title, words, saving, onClose, onSave }) => {
    const [typed, setTyped] = useState(String(estimate.amount));
    const [reason, setReason] = useState('');
    const amount = typed.trim() === '' ? null : confirmableAmount(Number(typed));

    return (
        <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" style={{ fontFamily: SANS }} data-testid="rate-confirm-sheet">
            <div className="w-full max-w-lg rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl" role="dialog" aria-modal="true" aria-label={words.sheetTitle}>
                {/* r18 W10.2 (titles page A4): the name in the middle of the band under the grab handle; the × goes, the strip at the bottom closes. */}
                <TitleBand variant="sheet" title={words.sheetTitle} sub={title} testId="rate-confirm-title" />
                <div className="space-y-4 p-5">
                    <p className="m-0 text-[14px] font-bold text-amber-800" data-testid="rate-confirm-estimate">{words.estimated(rateRupees(estimate.amount))}</p>
                    <label className="block">
                        <span className="mb-1 block text-[13px] font-extrabold text-stone-600">{words.sheetAmount}</span>
                        <input type="number" inputMode="decimal" value={typed} onChange={e => setTyped(e.target.value)} data-testid="rate-confirm-amount"
                            className="w-full rounded-xl border border-stone-200 p-3 text-xl font-black text-stone-800 outline-none focus:border-emerald-500" />
                    </label>
                    <div className="block">
                        <span className="mb-1 block text-[13px] font-extrabold text-stone-600">{words.sheetReason}</span>
                        {/* R18 - said first ("कारण बोलून सांगा"), typed as the fallback; still optional here, as before. */}
                        <SpokenReasonBox value={reason} onChange={setReason} testId="rate-confirm-reason" maxLength={400} rows={2}
                            boxClassName="w-full resize-none rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm font-medium text-stone-700 outline-none focus:border-emerald-500" />
                    </div>
                </div>
                <div className="flex gap-3 border-t border-stone-100 p-4">
                    <button type="button" onClick={onClose} className="min-h-[48px] flex-1 rounded-xl font-bold text-stone-600">{words.cancel}</button>
                    <button type="button" disabled={amount === null || saving} onClick={() => amount !== null && onSave(amount, reason)} data-testid="rate-confirm-save"
                        className="min-h-[48px] flex-[2] rounded-xl bg-emerald-700 font-extrabold text-white disabled:opacity-50">
                        {words.sheetSave}
                    </button>
                </div>
                <BackStrip onBack={onClose} disabled={saving} aboveTabs={false} testId="rate-confirm-back" />
            </div>
        </div>
    );
};
