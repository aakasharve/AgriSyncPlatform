/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F4) - TWO ROWS OF ONE TAP TRAVEL TOGETHER. शंका (or a मंजूर with no evidence) on a
 * record not yet confirmed is two queued rows, "confirm" then the answer (`reviewSend.ts`). The server must never be left
 * holding "Confirmed" for a record he doubted because the second did not leave: the two are written together, sent in one
 * push, held, kept back, sent again and discarded together. The pairing is a phone-only fact on each row (`pairedWith`).
 */
import { getDatabase } from '../storage/DexieDatabase';
import { readDeviceId } from '../storage/DeviceIdStore';
import type { QueueRowWithFacts } from './queueRowFacts';
import { field, recordNamed } from './recordSubjects';
import { SyncMutationName } from './SyncMutationCatalog';

/** A pair queued by the build before this one carries no facts: "confirmed" with the answer in the very next row. */
function oldPair(first: QueueRowWithFacts | undefined, second: QueueRowWithFacts | undefined): boolean {
    if (!first || !second) return false;
    return [first, second].every(row => row.mutationType === SyncMutationName.VerifyLog && row.restsOn === undefined)
        && (second.id as number) === (first.id as number) + 1
        && recordNamed(first) === recordNamed(second)
        && field(first, 'status') === 'confirmed' && field(second, 'status') !== 'confirmed';
}

/** The other row of this one's tap, among `rows`. */
export function partnerAmong(row: QueueRowWithFacts, rows: readonly QueueRowWithFacts[]): QueueRowWithFacts | undefined {
    if (row.pairedWith) return rows.find(other => other.deviceId === row.deviceId && other.clientRequestId === row.pairedWith);
    return rows.find(other => oldPair(row, other) || oldPair(other, row));
}

/** The same, read from the outbox. */
export async function partnerOf(row: QueueRowWithFacts): Promise<QueueRowWithFacts | undefined> {
    const table = getDatabase().mutationQueue;
    if (row.pairedWith) {
        return table.where('[deviceId+clientRequestId]').equals([row.deviceId, row.pairedWith]).first();
    }
    if (row.mutationType !== SyncMutationName.VerifyLog || row.restsOn !== undefined || row.id === undefined) return undefined;
    const neighbours = await table.bulkGet([row.id - 1, row.id + 1]);
    return partnerAmong(row, neighbours.filter((other): other is NonNullable<typeof other> => other !== undefined));
}

/**
 * Queues the rows of one tap as one write and pairs them. `queue` answers their request ids, in the order they are to be
 * sent. If one of them was kept back at once (`decisionRests.ts`), so is the other.
 */
export async function asOneGesture(queue: () => Promise<string[]>): Promise<string[]> {
    const writeAndPair = async () => {
        const requestIds = await queue();
        await pair(requestIds);
        return requestIds;
    };
    // No store at all (a unit test of the caller with the queue mocked): nothing to pair.
    if (typeof indexedDB === 'undefined') return queue();
    const db = getDatabase();
    return db.transaction('rw', db.tables, writeAndPair);
}

async function pair(requestIds: readonly string[]): Promise<void> {
    if (requestIds.length !== 2) return;
    const table = getDatabase().mutationQueue;
    const deviceId = readDeviceId() ?? '';
    const rows: QueueRowWithFacts[] = await table.where('[deviceId+clientRequestId]').anyOf(requestIds.map(id => [deviceId, id])).toArray();
    const [first, second] = requestIds.map(id => rows.find(row => row.clientRequestId === id));
    if (!first || !second) return;
    const kept = [first, second].find(row => row.status === 'REJECTED_USER_REVIEW');
    const together = kept ? { status: kept.status, lastError: kept.lastError, errorCode: kept.errorCode } : {};
    await table.where('id').equals(first.id as number).modify((row: QueueRowWithFacts) => { Object.assign(row, together, { pairedWith: second.clientRequestId }); });
    await table.where('id').equals(second.id as number).modify((row: QueueRowWithFacts) => { Object.assign(row, together, { pairedWith: first.clientRequestId }); });
}
