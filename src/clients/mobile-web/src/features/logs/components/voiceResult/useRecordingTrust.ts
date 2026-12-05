/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13; inventory LP-08, LP-13)
 *
 * Two honest facts about the recording he just made:
 *
 * 1. WHERE IT IS (`useLogSyncState`). "लक्षात ठेवलं" is true the moment the screen exists (it appears only
 *    after the durable phone write). "On the server" is claimed ONLY when the sync queue holds the server's
 *    acknowledgement for that log's create (`APPLIED`), the same evidence rule as the header chip
 *    (`syncHonestyState.ts`). A row parked for review is "needs a hand". No row = no server claim at all.
 *
 * 2. THE OWNER'S CONFIRM (`useConfirmRecording`). Spec I27 (founder D-44 / D-46) AMENDS I13: the speaker is
 *    never asked to confirm his own record. Only the PRIMARY OWNER sees "पक्कं आहे" on his own recording — his
 *    "save and confirm" — and it sends the EXISTING verify (`verify_log_v2`, decision `verify`) for THAT log only,
 *    with `reviewBasis` 'heard' when he played his clip and 'read' otherwise (D-44: "noted as read-not-heard").
 *    The record counts whether or not anyone ever confirms it (founder 2026-09-02).
 *    "तुम्ही पक्कं केलं" states HIS act (queued on this phone), never that the server has accepted it.
 *    register G60, round 3 (F2): and never a confirm that did not go. One kept back, refused or out of its tries (read
 *    from its queue row, live) is not confirmed: the reason is given and the button stays.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from '@xstate/react';
import { getRootStore } from '../../../../app/state/RootStore';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { MAX_AUTO_RETRY_COUNT } from '../../../../infrastructure/sync/retryCap';
import { verifyLog } from '../../../../application/usecases/VerifyLog';
import type { AuditPort } from '../../../../application/ports/AuditPort';
import type { LogsRepository } from '../../../../application/ports';
import type { FarmerProfile } from '../../../../types';
import { readUnsentDecisions, useUnsentDecisions } from '../../../sync/conflict/unsentDecisions';

export type LogSyncState = 'onPhone' | 'onServer' | 'needsFix';

/** The sync claim for these logs, from their `create_daily_log` rows. Re-read after every sync cycle. */
/** Lane OF-S fix 1 (B011) — when this phone last synced: a screen re-reads what the queue says after each sync. */
export const useLastSyncAt = (): unknown => useSelector(getRootStore().sync, s => s.context.lastSyncAtMs);

export function useLogSyncState(logIds: readonly string[]): LogSyncState {
    const [state, setState] = useState<LogSyncState>('onPhone');
    const lastSyncAtMs = useSelector(getRootStore().sync, s => s.context.lastSyncAtMs);
    const key = logIds.join(',');
    useEffect(() => {
        let cancelled = false;
        const ids = new Set(key ? key.split(',') : []);
        void (async () => {
            try {
                const rows = (await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CreateDailyLog).toArray())
                    .filter(r => ids.has(String((r.payload as { dailyLogId?: unknown } | null)?.dailyLogId ?? '')));
                const next: LogSyncState = rows.some(r => r.status === 'REJECTED_USER_REVIEW' || (r.status === 'FAILED' && r.retryCount >= MAX_AUTO_RETRY_COUNT))
                    ? 'needsFix'
                    : rows.length > 0 && rows.length >= ids.size && rows.every(r => r.status === 'APPLIED') ? 'onServer' : 'onPhone';
                if (!cancelled) setState(next);
            } catch {
                if (!cancelled) setState('onPhone');
            }
        })();
        return () => { cancelled = true; };
    }, [key, lastSyncAtMs]);
    return state;
}

/**
 * In-app test 30 Nov (item 3): is this log's create still waiting on this phone (queued, being sent, or failed and to be tried again)?
 * Then the server does not have the record yet, and a question about it would only be refused (404). No row at all is NOT waiting: an
 * older record, or one made on another phone, has no row here and is on the server. A queue that cannot be read answers "not waiting".
 */
export async function isLogCreateWaiting(logId: string): Promise<boolean> {
    try {
        const rows = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CreateDailyLog).toArray();
        return rows.some(r => String((r.payload as { dailyLogId?: unknown } | null)?.dailyLogId ?? '') === logId
            && (r.status === 'PENDING' || r.status === 'SENDING' || r.status === 'FAILED'));
    } catch {
        return false;
    }
}

export interface ConfirmDeps {
    verifierUserId: string | null;
    repository: LogsRepository;
    auditPort: AuditPort;
    profile: FarmerProfile;
    /** The records the screen shows: a confirm of one that did not go is said, whenever it was queued. */
    logIds?: readonly string[];
    language?: string | null;
}

const NO_IDS: readonly string[] = [];

export function useConfirmRecording({ verifierUserId, repository, auditPort, profile, logIds = NO_IDS, language }: ConfirmDeps) {
    const [queued, setQueued] = useState<ReadonlySet<string>>(() => new Set());
    const unsent = useUnsentDecisions(logIds, language);
    const [failed, setFailed] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // Logs whose verify is queued or on its way, read synchronously: a second tap in the same moment (before
    // React re-renders) must not queue a second verify for the same log.
    const sent = useRef(new Set<string>());
    // F2 — a confirm that did not go may be tapped again.
    useEffect(() => { unsent.forEach((_, logId) => sent.current.delete(logId)); }, [unsent]);

    // lane F1 (founder D-46) — `logVersion` is the record version this screen SHOWED (`DailyLog.contentVersion`,
    // from the pull); the server refuses a confirm of a version that has since changed. Absent = not yet known.
    const confirm = useCallback(async (logId: string, reviewBasis: 'heard' | 'read', logVersion?: number): Promise<boolean> => {
        if (!verifierUserId || sent.current.has(logId)) return false;
        sent.current.add(logId);
        setBusy(true);
        setFailed(null);
        try {
            const result = await verifyLog({ logId, verifierId: verifierUserId, action: 'approve', reviewBasis, ...(typeof logVersion === 'number' && { logVersion }) }, repository, auditPort, profile);
            if (!result.success) {
                sent.current.delete(logId);
                setFailed(logId);
                return false;
            }
            // F2 — queued is not sent: kept back at once, or refused by the push just made, it is not his confirm.
            if ((await readUnsentDecisions([logId], language)).has(logId)) {
                sent.current.delete(logId);
                return false;
            }
            setQueued(s => new Set(s).add(logId));
            return true;
        } finally {
            setBusy(false);
        }
    }, [verifierUserId, repository, auditPort, profile, language]);

    const confirmed: ReadonlySet<string> = useMemo(() => new Set([...queued].filter(logId => !unsent.has(logId))), [queued, unsent]);
    /** Why a confirm of these records did not go, each reason once; empty when all went or are on their way. */
    const notSent = [...new Set(logIds.flatMap(logId => unsent.get(logId)?.lines ?? []))];

    return { confirmed, notSent, failed, busy, confirm };
}
