/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I28, lane L4b; founder D-3, D-40 §2) — THE STRIP under the three
 * big buttons for the selected farm. Never an all-clear (D-3): "मंजुरीसाठी नोंदी बाकी नाहीत" only when the server's list
 * for this farm was read and he may confirm; a list that cannot be read says so.
 *
 * One place for warnings (founder, 7 Dec 2026, choice 1; plr-d10-schedule-mechanism-pilot-2026-11-22) — it is ONE line,
 * and every form of it opens लक्ष द्या, where the number is broken down (it replaces look "D"):
 *  - something waits: red, "तुमच्यासाठी बाकी" and the one number (`waitingSummary.ts`); no number when not all was read;
 *  - nothing waits: a calm white line - the held मंजूर (M-3, never red, never a billing button), else what this phone is
 *    still sending (L-6 Devanagari digits), else that no approvals wait (L-10, from a current read only);
 *  - cannot be checked: a dashed line.
 * The line's aria-label says how fresh the picture is (L-10), as the drawer's door did.
 */
import React from 'react';
import { ChevronRight, ClipboardCheck, CloudOff, CloudUpload, CreditCard, TriangleAlert } from 'lucide-react';
import type { Language } from '../../../i18n/language';
import { resolveOversightString } from '../../../i18n/oversightTranslations';
import { freshnessLine } from '../freshnessLine';
import { useOnline } from '../../compare/useOnline';
import { approvalWords, numberIn } from '../../approval/approvalWords';
import { useApprovalQueue } from '../../approval/useApprovalQueue';
import { useHeldApprovalCount, useUnsentRecordCount } from '../../approval/unsentRecords';
import type { WaitingSummary } from '../../attention/waitingSummary';

export interface StripSignalsProps {
    language: Language;
    farmId: string | null;
    /** The one number and its state - the same answer the bottom badge and लक्ष द्या show. */
    waiting: WaitingSummary;
    onOpenAttention: () => void;
    /** The sync cursor the picture is "up to" (`useSyncQueueStatus().lastSyncAt`); null = not known. */
    lastSyncAt?: string | null;
}

const StripSignals: React.FC<StripSignalsProps> = ({ language, farmId, waiting, onOpenAttention, lastSyncAt = null }) => {
    const words = approvalWords(language);
    const approval = useApprovalQueue(farmId);
    const unsent = useUnsentRecordCount();
    const heldApprovals = useHeldApprovalCount(farmId);
    const online = useOnline();
    // In-app test 30 Nov (item 10): the same sentence the drawer shows, with its internet hint only offline or when the sync is stale.
    const freshness = freshnessLine(language, lastSyncAt, online);
    const line = (said: string) => ({
        type: 'button' as const,
        onClick: onOpenAttention,
        'data-testid': 'strip-line',
        'data-state': waiting.state,
        'aria-label': `${said} — ${freshness}`,
    });

    if (waiting.state === 'waiting') {
        const label = resolveOversightString(language, 'waitingLabel');
        const number = waiting.total === null ? null : numberIn(waiting.total, language);
        return (
            <div data-testid="strip-signals" className="w-full">
                <button {...line(number ? `${label} ${number}` : label)}
                    className="flex min-h-[52px] w-full items-center gap-3 rounded-[14px] bg-[#991B1B] py-1.5 pl-3.5 pr-2.5 text-left text-white">
                    <TriangleAlert size={19} aria-hidden="true" className="shrink-0 text-[#FDE047]" />
                    <span className="min-w-0 flex-1 text-[15px] font-extrabold leading-snug">{label}</span>
                    {number && <span className="shrink-0 text-[26px] font-black leading-none">{number}</span>}
                    <ChevronRight size={20} aria-hidden="true" className="shrink-0" />
                </button>
            </div>
        );
    }

    // What this phone itself knows (a held मंजूर, records not yet sent) is said before "cannot check".
    if (waiting.state === 'unknown' && heldApprovals === 0 && unsent === 0) {
        return (
            <div data-testid="strip-signals" className="w-full">
                <button {...line(words.listUnknown)}
                    className="flex min-h-[52px] w-full items-center gap-2.5 rounded-xl border-[1.5px] border-dashed border-stone-400 bg-stone-100 py-1.5 pl-3 pr-2.5 text-left">
                    <CloudOff size={20} aria-hidden="true" className="shrink-0 text-stone-600" />
                    <span data-testid="strip-rest" className="flex min-w-0 flex-1 flex-col leading-[1.35]">
                        <span className="text-[13px] font-extrabold text-stone-800">{words.listUnknown}</span>
                        {!online && <span className="text-[11px] font-bold text-stone-600">{words.listUnknownHint}</span>}
                    </span>
                    <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-stone-600" />
                </button>
            </div>
        );
    }

    // L-10 — "no approvals wait" only from a read that is current.
    const listIsCurrent = approval.status === 'known' && !approval.lastReadFailed;
    let said = resolveOversightString(language, 'attention');
    let icon = <ClipboardCheck size={18} aria-hidden="true" className="shrink-0 text-[#166534]" />;
    if (heldApprovals > 0) {
        said = words.heldApprovals;
        icon = <CreditCard size={18} aria-hidden="true" className="shrink-0 text-violet-900" />;
    } else if (unsent > 0) {
        said = words.unsentChip(unsent);
        icon = <CloudUpload size={18} aria-hidden="true" className="shrink-0 text-sky-900" />;
    } else if (listIsCurrent && approval.mayConfirm && approval.count === 0) {
        said = words.empty;
    }

    return (
        <div data-testid="strip-signals" className="w-full">
            <button {...line(said)}
                className="flex min-h-[48px] w-full items-center gap-2 rounded-xl border border-stone-300 bg-white py-1.5 pl-3 pr-2.5 text-left">
                {icon}
                <span data-testid="strip-rest" className="min-w-0 flex-1 text-[12.5px] font-bold leading-snug text-stone-600">{said}</span>
                <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-stone-600" />
            </button>
        </div>
    );
};

export default StripSignals;
