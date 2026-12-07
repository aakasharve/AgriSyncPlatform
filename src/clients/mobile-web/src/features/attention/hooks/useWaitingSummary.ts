/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026). The live inputs of
 * the one number (`waitingSummary.ts`): the attention list, this phone's queue and the farm's approval list. The app
 * shell (home line and bottom badge) and the लक्ष द्या page both come through here.
 */
import { useEffect, useMemo } from 'react';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { AUTHORITY, holdsAuthority } from '../../../core/session/farmAuthorities';
import { useSeatForTabs } from '../../../core/session/lastKnownSeats';
import type { MeFarm } from '../../../core/session/MeContextService';
import { approvalCountOf, mayConfirmFrom } from '../../approval/approvalQueue';
import { useApprovalQueue } from '../../approval/useApprovalQueue';
import { useSyncQueueStatus, useUnqueueableLogCount } from '../../sync';
import { buildWaitingSummary, type NeedsYou, type WaitingSummary } from '../waitingSummary';
import type { AttentionModelState } from './useAttentionModel';

/** Failed sends and records nothing will send; `null` until this phone's queue has been read once. */
export function useNeedsYou(): NeedsYou | null {
    const queue = useSyncQueueStatus();
    const unsendable = useUnqueueableLogCount();
    const failed = queue.hasLoaded ? queue.failedCount + queue.failedUploads : null;
    return useMemo(() => (failed === null ? null : { failed, unsendable }), [failed, unsendable]);
}

/** Draws nothing: keeps the 3-second queue poll out of the app shell, which hears only a change of the counts. */
export function NeedsYouProbe({ onChange }: { onChange: (needsYou: NeedsYou | null) => void }): null {
    const needsYou = useNeedsYou();
    useEffect(() => { onChange(needsYou); }, [needsYou, onChange]);
    return null;
}

export function useWaitingSummary(
    attention: Pick<AttentionModelState, 'counts' | 'board'>,
    farmId: string | null,
    needsYou: NeedsYou | null,
): WaitingSummary {
    const approval = useApprovalQueue(farmId);
    const open = useOptionalFarmContext()?.currentFarm ?? null;
    const seat = useSeatForTabs(farmId, open && open.farmId === farmId ? open : null);
    // The server's answer once the list was read; before that the seat's. An unknown seat stays unknown.
    const mayConfirm = approval.data
        ? mayConfirmFrom(approval.data)
        : seat ? holdsAuthority(seat as Pick<MeFarm, 'role' | 'authorities'>, AUTHORITY.confirmRecords) : null;

    return buildWaitingSummary({
        attention: attention.counts,
        boardRead: attention.board.hasLoaded && !attention.board.loadFailed,
        needsYou,
        approvals: {
            mayConfirm,
            count: approvalCountOf(approval),
            current: approval.status === 'known' && !approval.lastReadFailed,
        },
    });
}
