import React, { useState } from 'react';
import { CornerDownRight, AlertCircle } from 'lucide-react';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import { financeCommandService } from '../financeCommandService';
import { categoryLabel } from '../moneyLabels';
import { isCorrectionAmount } from '../ownCorrections';
import { CORRECTION_AMOUNT_PROBLEM, CORRECTION_REASON_NEEDED } from '../correctionWords';
import { SANS } from '../../../shared/components/ui/placeUi';
import { SpokenReasonBox } from '../../approval/SpokenReasonBox';

interface Props {
     costEntryId: string;
     originalAmount: number;
     category: string;
     onClose: () => void;
     onCorrected: () => void;
}

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I8) — words in Marathi (the kind of cost too); what
 * "दुरुस्ती जतन करा" writes, and when it may be pressed, are unchanged.
 *
 * CostCorrectionSheet — Bottom sheet for correcting a cost entry amount.
 *
 * Creates a correction record (not an edit) — the original remains in the ledger
 * with a strikethrough, and the new corrected amount is shown alongside.
 */
const CostCorrectionSheet: React.FC<Props> = ({ costEntryId, originalAmount, category, onClose, onCorrected }) => {
     // What is in the box, as typed: an emptied box is empty, never ₹0 (G-MONEY second review, finding 1).
     const [typed, setTyped] = useState(String(originalAmount));
     const [reason, setReason] = useState('');
     const [isSubmitting, setIsSubmitting] = useState(false);

     const correctedAmount = typed.trim() === '' ? Number.NaN : Number(typed);
     const amountOk = isCorrectionAmount(correctedAmount);
     const canSubmit = amountOk && reason.trim().length > 0 && correctedAmount !== originalAmount;

     const handleSubmit = () => {
          if (!canSubmit) return;
          setIsSubmitting(true);

          try {
               financeCommandService.applyAdjustment({
                    adjustsMoneyEventId: costEntryId,
                    correctedFields: { amount: correctedAmount },
                    reason: reason.trim(),
                    correctedByUserId: 'current_user', // resolved by command service
               });
               onCorrected();
               onClose();
          } catch (e) {
               console.error('Correction failed', e);
          } finally {
               setIsSubmitting(false);
          }
     };

     return (
          <div className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in" style={{ fontFamily: SANS }}>
               <div className="bg-white w-full max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl animate-in slide-in-from-bottom-8">
                    {/* r18 W10.2 (titles page A4): the name in the middle of the band under the grab handle; the × goes, the strip at the bottom closes. */}
                    <TitleBand variant="sheet" title="रक्कम दुरुस्त करा" sub={categoryLabel(category)} testId="cost-correction-title" />

                    <div className="p-5 space-y-5">
                         {/* Original amount */}
                         <div className="p-4 bg-slate-50 rounded-xl border border-slate-100">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">आधीची रक्कम</p>
                              <p className="text-xl font-black text-slate-400 line-through">
                                   ₹{originalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </p>
                         </div>

                         {/* Corrected amount */}
                         <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">बरोबर रक्कम</p>
                              <div className="flex items-center gap-2 p-3 bg-white border border-slate-200 rounded-xl focus-within:border-emerald-400 transition-colors">
                                   <span className="text-xl font-black text-slate-600">₹</span>
                                   <input
                                        type="number"
                                        value={typed}
                                        onChange={(e) => setTyped(e.target.value)}
                                        className="flex-1 text-xl font-black text-slate-800 outline-none bg-transparent"
                                        autoFocus
                                   />
                              </div>
                              {!amountOk && (
                                   <p data-testid="correction-amount-problem" role="status" lang="mr" className="mt-2 text-xs font-bold text-red-600">
                                        {CORRECTION_AMOUNT_PROBLEM}
                                   </p>
                              )}
                              {amountOk && correctedAmount !== originalAmount && (
                                   <div className="flex items-center gap-1 mt-2 text-xs font-bold">
                                        <CornerDownRight size={12} className="text-slate-400" />
                                        <span className={correctedAmount > originalAmount ? 'text-red-600' : 'text-emerald-600'}>
                                             {correctedAmount > originalAmount ? '+' : ''}₹{(correctedAmount - originalAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                   </div>
                              )}
                         </div>

                         {/* Reason */}
                         <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">दुरुस्तीचं कारण *</p>
                              {/* R18 - said first ("कारण बोलून सांगा"), typed as the fallback; the saved reason is the words in the box. */}
                              <SpokenReasonBox value={reason} onChange={setReason} testId="cost-reason" maxLength={500} rows={3}
                                   placeholder="ही रक्कम का बदलायची?"
                                   boxClassName="w-full p-3 border border-slate-200 rounded-xl text-sm font-medium text-slate-700 outline-none focus:border-emerald-400 resize-none transition-colors bg-slate-50" />
                              <div className="flex justify-between mt-1">
                                   {reason.length === 0 && (
                                        <span className="text-[10px] text-red-400 font-medium flex items-center gap-1">
                                             <AlertCircle size={10} /> {CORRECTION_REASON_NEEDED}
                                        </span>
                                   )}
                                   <span className="text-[10px] text-slate-300 font-medium ml-auto">{reason.length}/500</span>
                              </div>
                         </div>
                    </div>

                    {/* Footer */}
                    <div className="p-4 border-t border-slate-100 flex gap-3">
                         <button onClick={onClose} className="flex-1 py-3 text-slate-500 font-bold hover:bg-slate-50 rounded-xl transition-colors">
                              रद्द करा
                         </button>
                         <button
                              onClick={handleSubmit}
                              disabled={!canSubmit || isSubmitting}
                              className="flex-[2] py-3 bg-amber-500 text-white font-bold rounded-xl shadow-lg shadow-amber-200 disabled:opacity-50 disabled:shadow-none transition-all active:scale-[0.98]"
                         >
                              {isSubmitting ? 'दुरुस्ती होत आहे…' : 'दुरुस्ती जतन करा'}
                         </button>
                    </div>
                    <BackStrip onBack={onClose} disabled={isSubmitting} aboveTabs={false} testId="cost-correction-back" />
               </div>
          </div>
     );
};

export default CostCorrectionSheet;
