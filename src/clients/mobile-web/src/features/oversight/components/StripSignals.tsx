/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I28, lane L4b; founder D-3, D-40 §2) — THE STRIP: the owner's
 * instant control centre for the selected farm. It replaces the single "तुमच्यासाठी बाकी" button, whose rest state
 * said "आज पर्यन्त सर्व कामे पूर्ण आहेत" while late work waited (D-3).
 *
 * Up to three separate signals, each a tap to its own place, only when non-zero:
 *  - "मंजुरीसाठी N"  — the server's list for this farm, for someone who may confirm → the ONE review sheet;
 *  - "पाठवणे बाकी N" — THIS phone's records still on their way (never farm-wide, never called "अडकलेल्या") → the
 *    sync sheet; rows that really need him get the failure words instead, as their own signal;
 *  - the लक्ष द्या preview ("२ कामे उशिराची · १ आठवण आज") → लक्ष द्या.
 * With none of them, it says "मंजुरीसाठी नोंदी बाकी नाहीत" ONLY when the server's list for this farm was read and he
 * may confirm; an unread list says "यादी आत्ता दिसत नाही". Never an all-clear. The approvals themselves happen in the
 * sheet (no approve button here, D-3). The waiting drawer (who recorded since you last looked) stays one tap away.
 *
 * Look "D" (founder, 7 Dec 2026, plr-d10-schedule-mechanism-pilot-2026-11-22): what needs him sits in a deep red box
 * headed "तुमच्यासाठी बाकी" (the heading opens the drawer) with the approvals and the late work as two white buttons.
 * Records merely on their way, or a held मंजूर, are never red. With nothing, one calm line; an unread list looks different
 * on purpose.
 *
 * Lane L4b fix round 1:
 *  - M-3 (D-40 "trial expiry explained with a working action"): a मंजूर the server holds for the farm's subscription is
 *    not "पाठवणे बाकी"; it is its own line, "मंजुरीसाठी सदस्यता सुरू असावी लागते". Fix round 2 (re-review 2 N-2,
 *    orchestrator ruling): a plain line with NO button, in both languages, until the billing / trial lane gives it a real
 *    action — the billing page is English-only and its "Renew" only pops an alert (P5);
 *  - L-6: every count in Devanagari digits in Marathi mode;
 *  - L-10: after a failed refresh the rest line of an OLDER read is not shown (the list is "not known" now), and the
 *    drawer button says how fresh the picture is (its aria-label, as the old strip's did).
 */
import React from 'react';
import { ChevronDown, ClipboardCheck, CloudOff, CloudUpload, CreditCard, TriangleAlert } from 'lucide-react';
import type { Language } from '../../../i18n/language';
import { resolveOversightString } from '../../../i18n/oversightTranslations';
import { formatOversightTemplate } from '../formatOversightTemplate';
import { freshnessLine } from '../freshnessLine';
import { useOnline } from '../../compare/useOnline';
import { approvalWords, numberIn } from '../../approval/approvalWords';
import { ApprovalChip } from '../../approval/ApprovalChip';
import { useApprovalQueue } from '../../approval/useApprovalQueue';
import { useHeldApprovalCount, useUnsentRecordCount } from '../../approval/unsentRecords';
import { WarningTile } from '../../../shared/components/ui/WarningTile';
import type { AttentionPart } from '../../attention/attentionItems';

export interface StripSignalsProps {
    language: Language;
    farmId: string | null;
    /** Rows that need him: refused or past the retry cap, failed photo uploads, records nothing will send. */
    needsYouCount: number;
    /** The लक्ष द्या preview, from the same list as its page and the bottom bar's count. */
    attention?: { total: number; summary: string; parts: AttentionPart[] };
    onOpenSync: () => void;
    onOpenAttention?: () => void;
    onOpenWaiting: () => void;
    /** The sync cursor the picture is "up to" (`useSyncQueueStatus().lastSyncAt`); null = not known. */
    lastSyncAt?: string | null;
}

const chipBase = 'flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-[9px] border px-3 text-[13px] font-extrabold';

const StripSignals: React.FC<StripSignalsProps> = ({
    language, farmId, needsYouCount, attention, onOpenSync, onOpenAttention, onOpenWaiting, lastSyncAt = null,
}) => {
    const words = approvalWords(language);
    const approval = useApprovalQueue(farmId);
    const unsent = useUnsentRecordCount();
    const online = useOnline();
    const heldApprovals = useHeldApprovalCount(farmId);
    const showApproval = (approval.count ?? 0) > 0;
    const showUnsent = unsent > 0;
    const showNeedsYou = needsYouCount > 0;
    const showHeld = heldApprovals > 0;
    const showAttention = !!attention && attention.total > 0 && !!onOpenAttention;
    const anySignal = showApproval || showUnsent || showNeedsYou || showHeld || showAttention;

    // L-10 — the all-clear only from a read that is current: after a failed refresh the older answer is not "now".
    const listIsCurrent = approval.status === 'known' && !approval.lastReadFailed;
    let restLine: string | null = null;
    if (!anySignal) {
        if (listIsCurrent && approval.mayConfirm && approval.count === 0) restLine = words.empty;
        else if (!listIsCurrent) restLine = words.listUnknown;
    }

    // In-app test 30 Nov (item 10): the same sentence the drawer shows, with its internet hint only offline or when the sync is stale.
    const freshness = freshnessLine(language, lastSyncAt, online);
    const waitingTitle = resolveOversightString(language, 'waitingLabel');
    const drawer = {
        type: 'button' as const,
        onClick: onOpenWaiting,
        'data-testid': 'canonical-strip-waiting-button',
        'aria-label': `${waitingTitle} — ${freshness}`,
    };
    const roundDrawer = (
        <button {...drawer} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-stone-200 text-stone-800">
            <ChevronDown size={18} aria-hidden="true" />
        </button>
    );

    // The smaller signals, in ONE line that slides sideways (founder change note 2026-11-17).
    const moreRow = (showNeedsYou || showUnsent || showHeld) ? (
        <div data-testid="strip-more-row" className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {showNeedsYou && (
                <button type="button" onClick={onOpenSync} data-testid="strip-needs-you" className={`${chipBase} border-rose-200 bg-white text-rose-900`}>
                    <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
                    <span>{formatOversightTemplate(resolveOversightString(language, 'failedSends'), { count: numberIn(needsYouCount, language) })}</span>
                </button>
            )}
            {showUnsent && (
                <button type="button" onClick={onOpenSync} data-testid="strip-unsent" className={`${chipBase} border-sky-200 bg-sky-50 text-sky-900`}>
                    <CloudUpload size={16} aria-hidden="true" className="shrink-0" />
                    <span className="whitespace-nowrap">{words.unsentChip(unsent)}</span>
                </button>
            )}
            {showHeld && (
                <span data-testid="strip-held-approvals" className={`${chipBase} border-violet-200 bg-violet-50 text-violet-900`}>
                    <CreditCard size={16} aria-hidden="true" className="shrink-0" />
                    <span>{words.heldApprovals}</span>
                </span>
            )}
        </div>
    ) : null;

    if (showApproval || showAttention || showNeedsYou) {
        const first = showAttention ? attention?.parts[0] : undefined;
        const rest = showAttention ? (attention?.parts ?? []).slice(1).map(p => `${p.count} ${p.words}`).join(' · ') : '';
        return (
            <div data-testid="strip-signals" className="w-full">
                <div data-testid="strip-warning" className="w-full rounded-[14px] bg-[#991B1B] px-1.5 pb-1.5">
                    {/* The heading is the drawer's door; `before:` lets the thumb reach it from just above as well. */}
                    <button {...drawer} className="relative flex min-h-[28px] w-full items-center gap-[7px] px-1 text-left text-[13px] font-extrabold text-white before:absolute before:inset-x-0 before:-top-2 before:bottom-0 before:content-['']">
                        <TriangleAlert size={16} aria-hidden="true" className="shrink-0 text-[#FDE047]" />
                        <span className="min-w-0 flex-1">{waitingTitle}</span>
                        <ChevronDown size={18} aria-hidden="true" className="shrink-0" />
                    </button>
                    {(showApproval || first) && (
                        <div data-testid="strip-chip-row" className="flex flex-nowrap items-stretch gap-1.5">
                            {showApproval && <ApprovalChip farmId={farmId} language={language} variant="tile" data-testid="strip-approval" />}
                            {first && (
                                <WarningTile count={first.count} title={first.words} hint={rest || words.tileHint}
                                    ink="#991B1B" onClick={() => onOpenAttention?.()} data-testid="strip-attention" />
                            )}
                        </div>
                    )}
                    {moreRow && <div className="mt-1.5 flex">{moreRow}</div>}
                </div>
            </div>
        );
    }

    if (moreRow) {
        return (
            <div data-testid="strip-signals" className="flex w-full items-center gap-2 rounded-xl border border-stone-300 bg-white px-1.5 py-1.5">
                {moreRow}
                {roundDrawer}
            </div>
        );
    }

    if (!listIsCurrent) {
        return (
            <div data-testid="strip-signals" className="flex min-h-[52px] w-full items-center gap-2.5 rounded-xl border-[1.5px] border-dashed border-stone-400 bg-stone-100 py-1.5 pl-3 pr-1.5">
                <CloudOff size={20} aria-hidden="true" className="shrink-0 text-stone-600" />
                <span data-testid="strip-rest" className="flex min-w-0 flex-1 flex-col leading-[1.35]">
                    <span className="text-[13px] font-extrabold text-stone-800">{words.listUnknown}</span>
                    {!online && <span className="text-[11px] font-bold text-stone-600">{words.listUnknownHint}</span>}
                </span>
                {roundDrawer}
            </div>
        );
    }

    return (
        <div data-testid="strip-signals" className="flex min-h-[48px] w-full items-center gap-2 rounded-xl border border-stone-300 bg-white py-1.5 pl-3 pr-1.5">
            <ClipboardCheck size={18} aria-hidden="true" className="shrink-0 text-[#166534]" />
            <span className="min-w-0 flex-1 text-[12.5px] font-bold leading-snug text-stone-600">
                {restLine && <span data-testid="strip-rest">{restLine}</span>}
            </span>
            <button {...drawer} className="flex min-h-[36px] shrink-0 items-center rounded-[9px] bg-[#166534] px-[11px] text-[12px] font-extrabold text-white">
                {words.whatHappened} ›
            </button>
        </div>
    );
};

export default StripSignals;
