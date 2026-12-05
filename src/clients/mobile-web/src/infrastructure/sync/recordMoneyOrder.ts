/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane OF-M fix pass 1, call C) — a record's FIRST money never lands
 * at an old amount. Decided on this phone just before a batch goes, with no change to a released type:
 *
 *   1. First money (`add_cost_entry` made from a record line, `moneySource` on its queue row) is sent at the line's
 *      CURRENT amount (`recordMoneyNow.ts`) — so a retry, or a held row released after he changed the price, carries the
 *      new price (before it reaches the server it is this phone's own draft). Fix pass 2 (orchestrator call): a line he
 *      REMOVED still sends its money at the ORIGINAL saved amount — never dropped, so the record's first money is all on
 *      the server (rule B holds, the record stays movable) and the queued edit, which waits for it, then corrects it to
 *      ₹0 (or, for a seat that may not change money, leaves it flagged for review): the trail is the server's.
 *      Review fix round 2 (B006): while a split, a correction or an approval of that money is still unsent, the amount is
 *      left as it was - what he divided or corrected must be what the server holds when it arrives; the edit after it
 *      brings the money to the new price.
 *   2. A queued edit of a record (`revise_log_content`) waits — uncharged, still PENDING — while any of that record's first
 *      money is still on its way from this phone (waiting, sending, failed below the cap, or held). Then the server finds
 *      the money when the edit arrives, and the edit corrects it with its trail.
 *
 * A record's money rows are found by their `moneySource` (every line ever priced, removed ones too) and, for rows made
 * before that field existed, by the lines of this phone's copy of the record (`moneyRowsOfRecord`).
 *
 * The order of everything that changes or confirms one record is kept here too (`recordChangeOrder.ts`).
 */
import { getDatabase, type MutationQueueItem } from '../storage/DexieDatabase';
import type { QueueRowWithFacts } from './queueRowFacts';
import { SyncMutationName } from './SyncMutationCatalog';
import { moneyRowsOfRecord } from './MutationDependency';
import { onItsWay, readRecordOrder } from './recordChangeOrder';
import { lineAmountNow } from '../../features/finance/recordMoneyNow';

/** One push carries at most this many rows. */
const BATCH_ROWS = 50;

export interface PreparedBatch {
    /** The rows to send, in their order. */
    rows: MutationQueueItem[];
    /** How many were kept back only because an earlier one of their record must be answered first. */
    heldInOrder: number;
}

/**
 * Prepare a batch from every due row: first money takes its line's current amount (a removed line's keeps its saved
 * amount); a queued edit whose record's first money is still on its way is held back this time, and so is a change or
 * confirmation behind an unsent one of its record. The batch is filled from the rows that may go, so rows waiting their
 * turn never keep another record's back (register G60, B005).
 */
export async function prepareRecordMoney(rows: readonly MutationQueueItem[]): Promise<PreparedBatch> {
    const db = getDatabase();
    const toSend: MutationQueueItem[] = [];
    const order = await readRecordOrder();
    let heldInOrder = 0;

    for (const row of rows as readonly QueueRowWithFacts[]) {
        if (toSend.length === BATCH_ROWS) break;
        if (row.mutationType === SyncMutationName.AddCostEntry && row.moneySource && row.id !== undefined) {
            const payload = (row.payload ?? {}) as { costEntryId?: string; amount?: number };
            const now = order.actedOn(payload.costEntryId ?? '') ? undefined : await lineAmountNow(row.moneySource);
            if (now?.state === 'priced' && now.amount !== payload.amount) {
                const current = { ...payload, amount: now.amount };
                await db.mutationQueue.update(row.id, { payload: current });
                toSend.push({ ...row, payload: current });
                continue;
            }
        }

        if (row.mutationType === SyncMutationName.ReviseLogContent) {
            const dailyLogId = String((row.payload as { dailyLogId?: unknown } | null)?.dailyLogId ?? '');
            if (dailyLogId && await firstMoneyOnItsWay(dailyLogId)) {
                // Uncharged and untouched: it is offered again next time, after the money.
                continue;
            }
        }

        // Uncharged and untouched, as above.
        if (order.holds(row)) {
            heldInOrder += 1;
            continue;
        }

        toSend.push(row);
    }

    // The two rows of one tap go in one push or not at all (a full batch, or one of them not due yet).
    const going = new Set(toSend.map(row => row.id));
    const together = (toSend as readonly QueueRowWithFacts[]).filter(row => {
        const partner = order.partnerOf(row);
        return !partner || going.has(partner.id);
    });

    return { rows: together, heldInOrder };
}

/** Is any of this record's first money still on its way from this phone? */
async function firstMoneyOnItsWay(dailyLogId: string): Promise<boolean> {
    const db = getDatabase();
    const moneyRows: QueueRowWithFacts[] = await db.mutationQueue.where('mutationType').equals(SyncMutationName.AddCostEntry).toArray();
    const legacyKeys = new Set((await moneyRowsOfRecord(dailyLogId)).map(r => r.clientRequestId));
    return moneyRows.some(row =>
        onItsWay(row) && (row.moneySource?.startsWith(`${dailyLogId}:`) || legacyKeys.has(row.clientRequestId)));
}
