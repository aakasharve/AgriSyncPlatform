import React, { useState } from 'react';
import { FinanceFilters, EffectiveMoneyEvent } from '../finance.types';
import { financeSelectors } from '../financeSelectors';
import { financeCommandService } from '../financeCommandService';
import { financeService } from '../financeService';
import { isCorrectionAmount } from '../ownCorrections';
import { CORRECTION_AMOUNT_PROBLEM, CORRECTION_REASON_NEEDED } from '../correctionWords';
import { CorrectionMarkChip } from './CorrectionMarkChip';
import { useMoneyCache } from '../useMoneyCache';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { SANS } from '../../../shared/components/ui/placeUi';
import { BUCKET_LABEL, SOURCE_LABEL, categoryLabel, entryState, formatMoneyDate, rupees } from '../moneyLabels';
import { BillApprovalLine, useBillApprovalOutbox } from './BillApprovalLine';
import { billApprovalSeat } from '../billApproval';
import { seeMoneyDoor, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { isReadableScope, scopeForFarm } from '../../../infrastructure/storage/accessScopeStore';
import { AUTHORITY, holdsAuthority } from '../../../core/session/farmAuthorities';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { SpokenReasonBox } from '../../approval/SpokenReasonBox';
import { useOptionalAuth } from '../../../app/providers/AuthProvider';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { MarkDoubleButton } from '../questions/MarkDoubleButton';
import { PlotSplitNotice } from '../questions/PlotSplitNotice';
import { QUESTION_WORDS, amountIn, fontFor } from '../questions/questionWords';
import { MoneyHistoryLines, useMoneyHistories } from './MoneyHistoryLines';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';

// spec: plr-d10-redesign-real-integration-2026-10-25 (I8) — the money drawer behind a tapped amount, in
// Marathi with the पैसे व हिशोब words (`moneyLabels.ts`). Same reads and the same two writes as before.
// Lane BILL-1 (founder D-12) — each bill opened here carries its मंजूर line: the stamp for whoever sees the bill, and
// "मंजूर करा" for a reviewer (the server's rule) on a bill no stamp covers at its version.
// Lane G-MONEY (founder D-39) — a plot's drawer says when an expense naming the plot is not split yet; a line that is the
// plot's part of a confirmed split says so with the whole, and carries no correction or approval (those act on the whole).
// S5 lane R (D-206) — each whole entry lists its changes ("या खर्चातले बदल": a confirmed rate-list estimate, later corrections).

interface MoneyLensDrawerProps {
    isOpen: boolean;
    onClose: () => void;
    filters?: FinanceFilters;
    canAdjust?: boolean;
    currentUserId?: string;
    /** S5 lane R — a known name for a person in the changes list; absent = only "you" is named (never an id, never a guess). */
    nameOf?: (userId: string) => string | undefined;
}

const TRUST_TONE: Record<string, string> = {
    Unverified: 'bg-amber-50 text-amber-700 border-amber-200',
    Verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Adjusted: 'bg-blue-50 text-blue-700 border-blue-200'
};

export const MoneyLensDrawer: React.FC<MoneyLensDrawerProps> = ({
    isOpen,
    onClose,
    filters,
    canAdjust = true,
    currentUserId = 'owner',
    nameOf,
}) => {
    const [selected, setSelected] = useState<EffectiveMoneyEvent | null>(null);
    const [amount, setAmount] = useState<string>('');
    const [note, setNote] = useState('');

    // One full read of the phone for each opening, then what the cache announces. A closed drawer reads nothing.
    useMoneyCache(isOpen);
    useBackDismiss(isOpen, onClose);
    const farmContext = useOptionalFarmContext();
    const auth = useOptionalAuth();
    const language = useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
    const [outbox, refreshOutbox] = useBillApprovalOutbox(isOpen);
    const storedScopes = useStoredAccessScopes();
    // One read of the breakdown per render (fix round 1, B005), taken before the early return so the hook order holds.
    const shown = isOpen ? financeSelectors.peekBreakdown(filters) : null;
    const histories = useMoneyHistories(shown ? shown.lines.map(l => l.id) : [], isOpen);
    if (!isOpen || !shown) return null;
    const breakdown = shown;
    // G-MONEY second review (findings 1, 2) - a line says when his own correction of it is on its way, or was not taken.
    const marks = financeService.peekCorrectionMarks();
    // A cleared box, ₹ 0 or less is never saved: `Number('')` is 0, and saving it would erase the amount (P4).
    const nextAmount = amount.trim() === '' ? Number.NaN : Number(amount);
    const amountOk = isCorrectionAmount(nextAmount);
    // R18 (founder 31 Dec) - the typed "कारण / टीप" IS the reason the correction is sent with; none written is refused the correction
    // sheet's way (the save stays shut and says so). The drawer's old fixed reason (`DRAWER_FIX_REASON`) is no longer sent.
    const reason = note.trim();
    const reasonOk = reason.length > 0;
    // fix round 1 (review L4) — and, for a chosen-plots seat, only bills on his plots (the server's write rule).
    // founder C3 = C (2026-11-23) — and never his own bill unless he is the owner: who he is, from the signed-in person.
    const myUserId = farmContext?.meContext?.me?.userId ?? auth?.session?.userId ?? null;
    const meName = farmContext?.meContext?.me?.displayName?.trim();
    const historyNameOf = (userId: string) => (userId === myUserId && meName ? meName : nameOf?.(userId));
    // S5 lane R fix 2 (m1) — may this seat read PAY rates on the farm (a confirmed wage's rate version and estimate)? The stored
    // answer when there is one (see wages, and never an own-records-only seat: the server's FarmRateGate); else /me/context's
    // see-wages authority; refused by default.
    const meFarmOf = (farmId: string) => farmContext?.farms?.find(f => f.farmId === farmId);
    const seesPayRates = (farmId: string): boolean => {
        const scope = scopeForFarm(storedScopes, farmId);
        if (scope) return isReadableScope(scope) && scope.seeWages && !scope.ownRecordsOnly;
        return holdsAuthority(meFarmOf(farmId), AUTHORITY.seeWages);
    };
    const seatOn = (bill: EffectiveMoneyEvent) =>
        !!farmContext && farmContext.currentFarmId === bill.farmId
            ? billApprovalSeat(farmContext.currentFarm, scopeForFarm(storedScopes, bill.farmId), bill, myUserId)
            : 'no';

    const openFix = (line: EffectiveMoneyEvent) => {
        setSelected(line);
        setAmount(String(Math.round(line.effectiveAmount)));
        // R18: the reason starts empty - it must be HIS words for this correction, never the entry's own note standing in for one.
        setNote('');
    };

    const handleApplyFix = () => {
        if (!selected || !amountOk || !reasonOk) return;
        financeCommandService.applyAdjustment({
            adjustsMoneyEventId: selected.id,
            deltaAmount: nextAmount - selected.effectiveAmount,
            correctedFields: { amount: nextAmount },
            reason,
            correctedByUserId: currentUserId
        });
        setSelected(null);
    };

    return (
        <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50" style={{ fontFamily: SANS }}>
            <div className="w-full max-w-2xl rounded-t-3xl bg-white p-4 pt-0 max-h-[85vh] overflow-y-auto">
                {/* r18 W10.2 (titles page A4.39): the name in the middle of the band under the grab handle; बंद करा goes, the strip at the
                    bottom closes. */}
                <div className="-mx-4 mb-4"><TitleBand variant="sheet" title="पैशांचा तपशील" sub="हा आकडा वहीतल्या या नोंदींचा आहे." testId="money-lens-title" /></div>

                <div className="mb-3 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                        <p className="text-slate-500">खर्च</p>
                        <p className="text-sm font-black text-slate-800">{rupees(breakdown.totals.totalExpense)}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                        <p className="text-slate-500">जमा</p>
                        <p className="text-sm font-black text-slate-800">{rupees(breakdown.totals.totalIncome)}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                        <p className="text-slate-500">न तपासलेले</p>
                        <p className="text-sm font-black text-slate-800">{rupees(breakdown.totals.unverifiedTotal)}</p>
                    </div>
                </div>

                {filters?.plotId && filters.type !== 'Income' && !filters.sourceId && (
                    <div className="mb-3 empty:hidden">
                        <PlotSplitNotice plotIds={[filters.plotId]} fromDate={filters.fromDate} toDate={filters.toDate} />
                    </div>
                )}

                <div className="space-y-2">
                    {breakdown.lines.map(line => (
                        <div key={line.id} className="rounded-xl border border-slate-200 p-3">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-sm font-bold text-slate-800">{categoryLabel(line.category)}</p>
                                    <p className="text-xs text-slate-500">
                                        {[SOURCE_LABEL[line.sourceType], line.vendorName, formatMoneyDate(line.dateTime)].filter(Boolean).join(' · ')}
                                    </p>
                                </div>
                                <p className="text-sm font-black text-slate-900">{rupees(line.effectiveAmount)}</p>
                            </div>
                            <div className="mt-2 flex items-center justify-between">
                                <div className="flex flex-wrap items-center gap-1">
                                    <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${TRUST_TONE[line.trustStatus] || 'bg-slate-50 text-slate-700 border-slate-200'}`}>
                                        {BUCKET_LABEL[entryState(line)]}
                                    </span>
                                    <CorrectionMarkChip mark={marks.get(line.id)} testId={`lens-correction-${line.id}`} />
                                </div>
                                {canAdjust && !line.sharedPart && (
                                    <button
                                        onClick={() => openFix(line)}
                                        className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-bold text-white"
                                    >
                                        दुरुस्त करा
                                    </button>
                                )}
                            </div>
                            {line.sharedPart ? (
                                <p className="m-0 mt-2 text-xs font-bold text-slate-600" data-testid={`lens-part-${line.id}`} lang={language} style={{ fontFamily: fontFor(language) }}>
                                    {QUESTION_WORDS[language].partOf(amountIn(line.sharedPart.wholeAmount, language))}
                                </p>
                            ) : (
                                <BillApprovalLine
                                    bill={line}
                                    mayApprove={seatOn(line) === 'may'}
                                    ownBill={seatOn(line) === 'ownBill'}
                                    outbox={outbox}
                                    language={language}
                                    onQueued={refreshOutbox}
                                />
                            )}
                            {!line.sharedPart && (
                                <MoneyHistoryLines
                                    history={histories.get(line.id.toLowerCase())}
                                    language={language}
                                    nameOf={historyNameOf}
                                    maySeeMoney={seeMoneyDoor(storedScopes, line.farmId, meFarmOf(line.farmId)) === true}
                                    seesWages={seesPayRates(line.farmId)}
                                    testId={`lens-history-${line.id}`}
                                />
                            )}
                        </div>
                    ))}
                    {breakdown.lines.length === 0 && (
                        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                            या आकड्यामागे वहीत एकही नोंद नाही.
                        </div>
                    )}
                </div>

                {selected && canAdjust && (
                    <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3">
                        <p className="text-sm font-bold text-blue-900">दुरुस्ती: {categoryLabel(selected.category)}</p>
                        <div className="mt-2 flex flex-col gap-2">
                            <input
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm"
                                type="number"
                                placeholder="बरोबर रक्कम"
                            />
                            {/* R18 - the reason is said first ("कारण बोलून सांगा"), typed as the fallback; the words in the box are the reason. */}
                            <SpokenReasonBox value={note} onChange={setNote} testId="lens-reason" farmId={selected.farmId} rows={2}
                                placeholder="कारण / टीप"
                                boxClassName="w-full resize-none rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm" />
                        </div>
                        {!amountOk && (
                            <p data-testid="lens-amount-problem" role="status" lang="mr" className="m-0 mt-2 text-xs font-bold text-red-600">
                                {CORRECTION_AMOUNT_PROBLEM}
                            </p>
                        )}
                        {!reasonOk && (
                            <p data-testid="lens-reason-problem" role="status" lang="mr" className="m-0 mt-2 text-xs font-bold text-red-600">
                                {CORRECTION_REASON_NEEDED}
                            </p>
                        )}
                        <div className="mt-2 flex gap-2">
                            <button onClick={handleApplyFix} disabled={!amountOk || !reasonOk} className="rounded-lg bg-blue-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-50">
                                दुरुस्ती जतन करा
                            </button>
                            {/* Review fix B001 — a double is removed only by naming the entry it repeats. */}
                            <MarkDoubleButton entryId={selected.id} />
                            <button onClick={() => setSelected(null)} className="rounded-lg bg-slate-200 px-3 py-1 text-xs font-bold text-slate-700">
                                रद्द करा
                            </button>
                        </div>
                    </div>
                )}
                <BackStrip onBack={onClose} aboveTabs={false} testId="money-lens-back" language={language} />
            </div>
        </div>
    );
};
