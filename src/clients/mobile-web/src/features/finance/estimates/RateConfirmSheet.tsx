/**
 * S5 stage 1 (D-206) - "बदला" on a rate-list estimate: a small sheet in the money sheets' look (`CostCorrectionSheet`) to confirm ANOTHER
 * amount, with an optional reason (never required). The estimate stays on the mark beside the amount he confirms, so a changed amount is
 * visible. Nothing is saved until "पक्का करा"; an emptied box is empty, never ₹ 0.
 */
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { SANS } from '../../../shared/components/ui/placeUi';
import { rateRupees } from '../farmRates/farmRateFormat';
import { confirmableAmount, type ShownEstimate } from './confirmEstimate';
import type { EstimateWords } from './estimateWords';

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
                <div className="flex items-center justify-between border-b border-stone-100 p-4">
                    <div>
                        <h3 className="m-0 text-lg font-black text-stone-800">{words.sheetTitle}</h3>
                        <p className="m-0 text-[13px] font-bold text-stone-500 [overflow-wrap:anywhere]">{title}</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label={words.cancel} className="rounded-full bg-stone-100 p-2">
                        <X size={18} className="text-stone-500" aria-hidden="true" />
                    </button>
                </div>
                <div className="space-y-4 p-5">
                    <p className="m-0 text-[14px] font-bold text-amber-800" data-testid="rate-confirm-estimate">{words.estimated(rateRupees(estimate.amount))}</p>
                    <label className="block">
                        <span className="mb-1 block text-[13px] font-extrabold text-stone-600">{words.sheetAmount}</span>
                        <input type="number" inputMode="decimal" value={typed} onChange={e => setTyped(e.target.value)} data-testid="rate-confirm-amount"
                            className="w-full rounded-xl border border-stone-200 p-3 text-xl font-black text-stone-800 outline-none focus:border-emerald-500" />
                    </label>
                    <label className="block">
                        <span className="mb-1 block text-[13px] font-extrabold text-stone-600">{words.sheetReason}</span>
                        <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={400} rows={2} data-testid="rate-confirm-reason"
                            className="w-full resize-none rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm font-medium text-stone-700 outline-none focus:border-emerald-500" />
                    </label>
                </div>
                <div className="flex gap-3 border-t border-stone-100 p-4">
                    <button type="button" onClick={onClose} className="min-h-[48px] flex-1 rounded-xl font-bold text-stone-600">{words.cancel}</button>
                    <button type="button" disabled={amount === null || saving} onClick={() => amount !== null && onSave(amount, reason)} data-testid="rate-confirm-save"
                        className="min-h-[48px] flex-[2] rounded-xl bg-emerald-700 font-extrabold text-white disabled:opacity-50">
                        {words.sheetSave}
                    </button>
                </div>
            </div>
        </div>
    );
};
