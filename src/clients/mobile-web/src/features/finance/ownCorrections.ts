/**
 * spec: plr-d10 lane G-MONEY, second independent review (findings 1, 2) - one rule for HIS OWN corrections in this
 * phone's outbox, read the same way by the money pages (`financeService`) and the money questions (`moneySnapshot`):
 *   - applied: the server took it. It counts, also before its copy has come back;
 *   - waiting: never judged (queued, being sent, or only waiting for signal). It counts, and its row says it is on its
 *     way;
 *   - refused: the server read it and did not take it (parked, or charged a try). It counts nowhere, and its row says so;
 *   - dropped: he took it back. Nothing.
 * A "same purchase" answer (a correction naming the entry it repeats) counts only once applied: until then both entries
 * stand (D-18). Pure: no reads, no writes.
 */
import type { MutationQueueItem } from '../../infrastructure/storage/DexieDatabase.types';
import type { MoneyAdjustment } from './finance.types';

export interface CorrectPayload {
    costEntryId?: string;
    financeCorrectionId?: string;
    correctedAmount?: number;
    reason?: string;
    duplicateOfCostEntryId?: string;
}

/**
 * Told only when what his own corrections count or say has changed (never on an ordinary re-read), so a screen that
 * works its figures out with a refreshing read may follow it without reading for ever.
 */
export const OWN_CORRECTIONS_CHANGED = 'agrisync:finance-corrections-changed';

export type CorrectionStanding = 'applied' | 'waiting' | 'refused' | 'dropped';

export function correctionStanding(row: Pick<MutationQueueItem, 'status' | 'retryCount'>): CorrectionStanding {
    if (row.status === 'APPLIED') return 'applied';
    if (row.status === 'REJECTED_DROPPED') return 'dropped';
    return row.status === 'REJECTED_USER_REVIEW' || row.retryCount > 0 ? 'refused' : 'waiting';
}

/** A plain correction states an amount above zero. Nothing at all is not ₹0 (P4). */
export const isCorrectionAmount = (amount: number): boolean => Number.isFinite(amount) && amount > 0;

interface OwnCorrection { row: MutationQueueItem; payload: CorrectPayload & { costEntryId: string; financeCorrectionId: string } }

const ownOf = (rows: readonly MutationQueueItem[]): OwnCorrection[] => rows.flatMap(row => {
    const p = row.payload as CorrectPayload | undefined;
    return p?.costEntryId && p.financeCorrectionId ? [{ row, payload: p as OwnCorrection['payload'] }] : [];
});

/** His corrections that change a figure now and that the server's own copies (`serverIds`) do not carry yet. */
export function ownCountingCorrections(rows: readonly MutationQueueItem[], serverIds: ReadonlySet<string>): MoneyAdjustment[] {
    return ownOf(rows).flatMap(({ row, payload: p }) => {
        const standing = correctionStanding(row);
        const counts = standing === 'applied' || (standing === 'waiting' && !p.duplicateOfCostEntryId);
        if (!counts || serverIds.has(p.financeCorrectionId)) return [];
        return [{
            id: p.financeCorrectionId, adjustsMoneyEventId: p.costEntryId,
            ...(p.correctedAmount !== undefined ? { correctedFields: { amount: p.correctedAmount } } : {}),
            reason: p.reason ?? '', correctedByUserId: '', correctedAt: row.createdAt,
        }];
    });
}

export type CorrectionMark = 'waiting' | 'refused';

/**
 * Per entry, what its row says of his latest own PLAIN correction (a "same purchase" answer speaks on its pair). Nothing
 * once the server holds it, once it was applied, or when a later correction of the server's replaced a refused one.
 * `unsent`: corrections made a moment ago that the outbox does not show yet.
 */
export function correctionMarksOf(
    rows: readonly MutationQueueItem[], server: readonly MoneyAdjustment[], unsent: readonly MoneyAdjustment[] = [],
): Map<string, CorrectionMark> {
    const latest = new Map<string, OwnCorrection>();
    for (const own of ownOf(rows)) {
        if (own.payload.duplicateOfCostEntryId || correctionStanding(own.row) === 'dropped') continue;
        const held = latest.get(own.payload.costEntryId);
        if (!held || held.row.createdAt <= own.row.createdAt) latest.set(own.payload.costEntryId, own);
    }
    const serverIds = new Set(server.map(c => c.id));
    const marks = new Map<string, CorrectionMark>();
    for (const [entryId, { row, payload }] of latest) {
        const standing = correctionStanding(row);
        if (serverIds.has(payload.financeCorrectionId) || (standing !== 'waiting' && standing !== 'refused')) continue;
        if (standing === 'refused' && server.some(c => c.adjustsMoneyEventId === entryId && Date.parse(c.correctedAt) > Date.parse(row.createdAt))) continue;
        marks.set(entryId, standing);
    }
    for (const correction of unsent) {
        if (correction.correctedFields?.amount !== undefined) marks.set(correction.adjustsMoneyEventId, 'waiting');
    }
    return marks;
}
