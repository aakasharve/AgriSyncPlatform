/**
 * S5 stage 1 (D-206) - where a confirmed rate-list line stands, read from the sync queue's own rows (the same evidence rule as
 * `correction/refusedRevision.ts`): never shown as done before the server has it (P10).
 *   - `held`: the edit that added the line waits in the queue (not sent, sending, or failed below the retry cap) - "पक्का केला — अजून पाठवलेला
 *     नाही", and no total moves (the phone writes money only from the server's answer);
 *   - `refused`: the server refused that edit (parked, dropped, or failed past the cap) and he has not discarded it - it stays on this phone
 *     only (the existing parked-revision path); discarding it takes the line back off the record (`takeBackDiscardedEdit`), and the estimate
 *     shows again;
 *   - `sent`: the server took it (or the line came from the server): nothing more to say here; the record shows it as a confirmed line.
 */
import { liveQuery } from 'dexie';
import { useEffect, useMemo, useState } from 'react';
import type { DailyLog } from '../../../domain/types/log.types';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase.types';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { refusalReasonOf } from '../../logs/components/correction/refusedRevision';

export type ConfirmState =
    | { state: 'held' }
    /** `why`: `right` = confirming needs the right to check money entries; `mark` = the server could not take the mark; else `other`. */
    | { state: 'refused'; why: 'right' | 'mark' | 'orphan' | 'other' }
    | { state: 'sent' };

interface QueuedEdit { row: MutationQueueItem; expenseIds: Set<string> }

const editsOf = (rows: readonly MutationQueueItem[], logIds: ReadonlySet<string>): QueuedEdit[] => rows.flatMap(row => {
    const payload = (row.payload ?? {}) as { dailyLogId?: unknown; content?: { activityExpenses?: unknown } };
    if (!logIds.has(String(payload.dailyLogId ?? ''))) return [];
    const expenses = Array.isArray(payload.content?.activityExpenses) ? payload.content.activityExpenses as Array<{ id?: unknown; rateConfirmed?: unknown }> : [];
    return [{ row, expenseIds: new Set(expenses.filter(e => !!e?.rateConfirmed).map(e => String(e.id ?? ''))) }];
});

const isRefused = (row: MutationQueueItem): boolean => row.status === 'REJECTED_USER_REVIEW' || row.status === 'REJECTED_DROPPED'
    || (row.status === 'FAILED' && row.retryCount >= MAX_AUTO_RETRY_COUNT);

const FOR_THE_RIGHT: ReadonlySet<string> = new Set(['rateConfirmNotYours', 'pricesNotYours', 'notAllowed']);
const WHY_OF = (reason: string): 'right' | 'mark' | 'orphan' | 'other' => (FOR_THE_RIGHT.has(reason) ? 'right'
    : reason === 'rateConfirmMarkInvalid' ? 'mark' : reason === 'rateConfirmOrphan' ? 'orphan' : 'other');

/** The state of one confirmed line from the queued edits of its record (pure; exported for the tests). */
export function confirmStateOf(expenseId: string, edits: readonly QueuedEdit[]): ConfirmState {
    // The EARLIEST edit still standing that carries the line is the one that added it; a later edit only carries it along.
    const adding = edits
        .filter(e => e.expenseIds.has(expenseId) && (e.row as QueueRowWithFacts).takenBack !== true)
        .sort((a, b) => a.row.createdAt.localeCompare(b.row.createdAt) || (a.row.id ?? 0) - (b.row.id ?? 0))[0];
    if (!adding || adding.row.status === 'APPLIED') return { state: 'sent' };
    if (isRefused(adding.row)) {
        return { state: 'refused', why: WHY_OF(refusalReasonOf(adding.row.errorCode, adding.row.lastError)) };
    }
    return { state: 'held' };
}

/** Confirmed line id -> its state, for the confirmed lines of these records. */
export async function readConfirmStates(logIds: readonly string[], expenseIds: readonly string[]): Promise<Map<string, ConfirmState>> {
    const out = new Map<string, ConfirmState>();
    if (expenseIds.length === 0) return out;
    try {
        const rows = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.ReviseLogContent).toArray();
        const edits = editsOf(rows, new Set(logIds));
        for (const id of expenseIds) out.set(id, confirmStateOf(id, edits));
    } catch (error) {
        // No evidence either way: the line is not shown as sent (held is the honest "not known to be on the server").
        console.warn('confirmState: the sync queue could not be read', error);
        for (const id of expenseIds) out.set(id, { state: 'held' });
    }
    return out;
}

/** The same, read again whenever the records' confirmed lines or `refreshKey` (the app's last sync) change. */
export function useConfirmStates(logIds: readonly string[], expenseIds: readonly string[], refreshKey?: unknown): ReadonlyMap<string, ConfirmState> {
    const [states, setStates] = useState<ReadonlyMap<string, ConfirmState>>(() => new Map());
    const logKey = logIds.join(',');
    const lineKey = expenseIds.join(',');
    useEffect(() => {
        let alive = true;
        void readConfirmStates(logKey ? logKey.split(',') : [], lineKey ? lineKey.split(',') : []).then(next => { if (alive) setStates(next); });
        return () => { alive = false; };
    }, [logKey, lineKey, refreshKey]);
    return states;
}

/**
 * Lane E review B001 - every confirmed rate-list line of these records -> 'held' | 'refused' | 'sent', read LIVE from the sync queue, for
 * the screens that NAME the line (the result screen, आढावा's day, the open-place card). Until the queue has been read the map is empty and
 * those screens show the neutral label (never "पक्का" before the evidence is in).
 */
export function useConfirmedLineStates(logs: readonly DailyLog[]): ReadonlyMap<string, ConfirmState['state']> {
    const [states, setStates] = useState<ReadonlyMap<string, ConfirmState['state']>>(() => new Map());
    const { logKey, lineKey } = useMemo(() => {
        const marked = logs.filter(l => (l.activityExpenses ?? []).some(e => !!e.rateConfirmed));
        return {
            logKey: marked.map(l => l.id).join(','),
            lineKey: marked.flatMap(l => (l.activityExpenses ?? []).filter(e => !!e.rateConfirmed).map(e => e.id ?? '')).filter(Boolean).join(','),
        };
    }, [logs]);
    useEffect(() => {
        if (!lineKey) { setStates(new Map()); return undefined; }
        let alive = true;
        const subscription = liveQuery(() => readConfirmStates(logKey.split(','), lineKey.split(','))).subscribe({
            next: next => { if (alive) setStates(new Map([...next].map(([id, s]) => [id, s.state]))); },
            error: () => { if (alive) setStates(new Map()); },
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, [logKey, lineKey]);
    return states;
}
