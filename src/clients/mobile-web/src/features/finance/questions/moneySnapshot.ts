/**
 * spec: plr-d10 lane G-MONEY (founder D-18, D-19, D-39) - one read of everything this phone holds that the money
 * questions need: the server's money copies and corrections, plus this phone's own unsent money and corrections, the
 * records, the pulled splits, the split sends in the outbox, the attachments and the answers kept here. A pure read of
 * the phone's tables (no refresh, no announcement), so a screen may re-read it as often as the tables change.
 */
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { AttachmentRecord, MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase.types';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import type { DayLedgerDto } from '../../../infrastructure/api/dtos';
import type { DailyLog } from '../../../types';
import { mapCorrection, mapCostEntryToMoneyEvent } from '../financeService';
import type { MoneyAdjustment, MoneyEvent } from '../finance.types';
import { toPaise } from '../confirmedSplits';
import { readQuestionMarks, type QuestionMarks } from './questionMarks';

export interface MoneyFact {
    event: MoneyEvent;
    /** The amount after the latest correction (the finance pages' own rule). */
    effectiveAmount: number;
    adjustments: MoneyAdjustment[];
    /** The server holds this entry: its copy came back, or it answered the add. */
    onServer: boolean;
    /** When THIS phone queued the entry (absent: it came from the server only). */
    queuedAt?: string;
}

export interface MoneySnapshot {
    facts: MoneyFact[];
    byId: Map<string, MoneyFact>;
    logs: DailyLog[];
    ledgers: DayLedgerDto[];
    /** This phone's `allocate_global_expense` rows. */
    allocationRows: MutationQueueItem[];
    /** This phone's "same purchase" answers (a correction naming the entry it repeats) that he has not taken back. */
    sameAsRows: MutationQueueItem[];
    attachments: AttachmentRecord[];
    marks: QuestionMarks;
}

type ServerEntry = Parameters<typeof mapCostEntryToMoneyEvent>[0];
type ServerCorrection = Parameters<typeof mapCorrection>[0];

interface AddPayload {
    costEntryId?: string; farmId?: string; plotId?: string; categoryId?: string; description?: string; amount?: number;
    entryDate?: string; direction?: 'Expense' | 'Income'; vendorName?: string; attachments?: string[];
}

export interface CorrectPayload {
    costEntryId?: string; financeCorrectionId?: string; correctedAmount?: number; reason?: string; duplicateOfCostEntryId?: string;
}

/** A send that will not move again by itself: refused for good, or its tries are spent. */
export const refusedForGood = (row: Pick<MutationQueueItem, 'status' | 'retryCount'>): boolean =>
    row.status === 'REJECTED_USER_REVIEW' || (row.status === 'FAILED' && row.retryCount >= MAX_AUTO_RETRY_COUNT);

/**
 * Review fix B001 / B002 - does a queued correction change a figure yet? One the server applied: yes. His own correction
 * still waiting, never refused: yes (as the finance pages count it). One the server has refused, or that failed: no. A
 * "same purchase" answer: only once the server has applied it - until then both entries stand.
 */
const correctionCounts = (row: MutationQueueItem, p: CorrectPayload): boolean => row.status === 'APPLIED'
    || (!p.duplicateOfCostEntryId && row.retryCount === 0 && (row.status === 'PENDING' || row.status === 'SENDING'));

export async function readMoneySnapshot(): Promise<MoneySnapshot> {
    const db = getDatabase();
    const [costRows, correctionRows, queueRows, logRows, ledgerRows, attachments, marks] = await Promise.all([
        db.costEntries.toArray(),
        db.financeCorrections.toArray(),
        db.mutationQueue.where('mutationType')
            .anyOf([SyncMutationName.AddCostEntry, SyncMutationName.CorrectCostEntry, SyncMutationName.AllocateGlobalExpense])
            .toArray(),
        db.logs.toArray(),
        db.dayLedgers.toArray(),
        db.attachments.toArray(),
        readQuestionMarks(),
    ]);

    const entries = new Map<string, Omit<MoneyFact, 'effectiveAmount' | 'adjustments'>>();
    for (const row of costRows) {
        const payload = row.payload as ServerEntry | undefined;
        if (!payload?.id) continue;
        entries.set(payload.id, { event: mapCostEntryToMoneyEvent(payload), onServer: true });
    }
    for (const row of queueRows) {
        if (row.mutationType !== SyncMutationName.AddCostEntry || row.status === 'REJECTED_DROPPED') continue;
        const p = (row.payload ?? {}) as AddPayload;
        if (!p.costEntryId) continue;
        const held = entries.get(p.costEntryId);
        if (held) {
            entries.set(p.costEntryId, { ...held, queuedAt: row.createdAt });
            continue;
        }
        // Review fix B004 - money the server refused is not on the books (it waits on the "not sent" page).
        if (refusedForGood(row)) continue;
        entries.set(p.costEntryId, {
            event: mapCostEntryToMoneyEvent({
                id: p.costEntryId, farmId: p.farmId, plotId: p.plotId, categoryId: p.categoryId, description: p.description,
                amount: p.amount, entryDate: p.entryDate, direction: p.direction, vendorName: p.vendorName,
                clientAttachmentIds: p.attachments, createdAtUtc: row.createdAt,
            }),
            onServer: row.status === 'APPLIED',
            queuedAt: row.createdAt,
        });
    }

    const corrections = new Map<string, MoneyAdjustment>();
    for (const row of correctionRows) {
        const payload = row.payload as ServerCorrection | undefined;
        if (!payload) continue;
        const correction = mapCorrection(payload);
        corrections.set(correction.id, correction);
    }
    const correctionSends = queueRows.filter(r => r.mutationType === SyncMutationName.CorrectCostEntry);
    for (const row of correctionSends) {
        const p = (row.payload ?? {}) as CorrectPayload;
        if (!p.costEntryId || !p.financeCorrectionId || corrections.has(p.financeCorrectionId) || !correctionCounts(row, p)) continue;
        corrections.set(p.financeCorrectionId, {
            id: p.financeCorrectionId, adjustsMoneyEventId: p.costEntryId,
            ...(p.correctedAmount !== undefined ? { correctedFields: { amount: p.correctedAmount } } : {}),
            reason: p.reason ?? '', correctedByUserId: '', correctedAt: row.createdAt,
        });
    }

    const byEntry = new Map<string, MoneyAdjustment[]>();
    for (const correction of corrections.values()) {
        byEntry.set(correction.adjustsMoneyEventId, [...(byEntry.get(correction.adjustsMoneyEventId) ?? []), correction]);
    }

    const facts: MoneyFact[] = [...entries.values()].map(entry => {
        const own = (byEntry.get(entry.event.id) ?? []).sort((a, b) => Date.parse(a.correctedAt) - Date.parse(b.correctedAt));
        const latest = [...own].reverse().find(c => c.correctedFields?.amount !== undefined)?.correctedFields?.amount;
        return { ...entry, adjustments: own, effectiveAmount: latest ?? entry.event.amount };
    });

    return {
        facts,
        byId: new Map(facts.map(f => [f.event.id, f])),
        logs: logRows.filter(r => r.isDeleted !== 1 && r.log).map(r => r.log),
        ledgers: ledgerRows.map(r => r.payload as DayLedgerDto),
        allocationRows: queueRows.filter(r => r.mutationType === SyncMutationName.AllocateGlobalExpense),
        sameAsRows: correctionSends.filter(r => r.status !== 'REJECTED_DROPPED' && !!(r.payload as CorrectPayload | undefined)?.duplicateOfCostEntryId),
        attachments,
        marks,
    };
}

const DUPLICATE_OF = /^Duplicate of ([0-9a-f-]{36}(?:,[0-9a-f-]{36})*)$/i;

/** D-18 - the entries an expense was counted in, when he said it is the same purchase (it now stands at nothing). */
export function countedElsewhere(fact: MoneyFact): string[] | null {
    if (toPaise(fact.effectiveAmount) !== 0) return null;
    const latest = fact.adjustments[fact.adjustments.length - 1];
    const named = latest ? DUPLICATE_OF.exec(latest.reason) : null;
    return named ? named[1].split(',') : null;
}
