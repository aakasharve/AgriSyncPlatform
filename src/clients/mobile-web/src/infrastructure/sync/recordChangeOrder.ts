/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G57 / G60, review fix rounds 1 to 3 (B001-B003, B005, B006, F4) - ONE RECORD'S CHANGES AND CONFIRMATIONS REACH
 * THE SERVER IN THE ORDER HE MADE THEM.
 *
 * The server judges each mutation when it arrives, and one row's refusal does not stop the rows after it in the batch. So
 * of everything that changes or confirms a record or its expenses (an edit, a worker count, a move, a split, a money-book
 * correction, a confirm / doubt, a bill's मंजूर) ONE IS SENT AT A TIME: each waits while an earlier one of its record or
 * expense is still unsent, and the worker sends it as soon as the server has answered that one, in the same sync. A new
 * record's task lines and first money wait for none of this; the others wait for them (first money: `recordMoneyOrder.ts`).
 * The two rows of one tap (`gesturePair.ts`) count as one here: they wait and go together.
 *
 * "Earlier" is the order the outbox is sent in (the row id); a split sent again, and a move, count, split or "same
 * purchase" answer made again, takes a new place at the back (`MutationQueue`). Nothing waits for ever: a row waits only
 * for rows before it that will still move by themselves (so there is no circle); one refused or out of tries holds nothing.
 *
 * What a confirmation was made on, and whether it may still be sent, is `decisionRests.ts`.
 */
import { getDatabase } from '../storage/DexieDatabase';
import { partnerAmong } from './gesturePair';
import type { QueueRowWithFacts } from './queueRowFacts';
import { ONE_AT_A_TIME, WAITED_FOR, expensesNamed, meet, onItsWay, subjectsOf } from './recordSubjects';

export { onItsWay };

export interface RecordOrder {
    /** Must this row stay on the phone for now: is an earlier one of its record or expense still unsent? */
    holds: (row: QueueRowWithFacts) => boolean;
    /** The other row of this one's tap, while it is still to be sent: neither goes without the other. */
    partnerOf: (row: QueueRowWithFacts) => QueueRowWithFacts | undefined;
    /** Is a split, correction or approval of this expense still unsent? */
    actedOn: (costEntryId: string) => boolean;
}

/** Read from the WHOLE outbox: a row that is backing off is not in the batch, and still holds what comes after it. */
export async function readRecordOrder(): Promise<RecordOrder> {
    const open: QueueRowWithFacts[] = await getDatabase().mutationQueue.where('status').anyOf('PENDING', 'SENDING', 'FAILED').toArray();
    const unsent = open.filter(row => WAITED_FOR.has(row.mutationType) && onItsWay(row));
    const subjects = await subjectsOf(unsent);
    const partnerOf = (row: QueueRowWithFacts) => partnerAmong(row, unsent);
    return {
        holds: row => {
            const partner = partnerOf(row);
            const together = partner ? [row, partner] : [row];
            return together.some(member => {
                if (!ONE_AT_A_TIME.has(member.mutationType)) return false;
                const mine = subjects(member);
                return unsent.some(other => (other.id as number) < (member.id as number)
                    && !together.some(one => one.id === other.id) && meet(subjects(other), mine));
            });
        },
        partnerOf,
        actedOn: costEntryId => unsent.some(row => expensesNamed(row).includes(costEntryId)),
    };
}
