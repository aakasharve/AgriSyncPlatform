import { v5 as uuidv5 } from 'uuid';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase.types';
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { MAX_AUTO_RETRY_COUNT } from '../../../infrastructure/sync/retryCap';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

export interface AllocationDetailPayload {
     plotId: string;
     amount: number;
}

export interface AllocateGlobalExpensePayload {
     dayLedgerId?: string;
     costEntryId: string;
     allocationBasis: 'equal' | 'by_acreage' | 'custom';
     allocations: AllocationDetailPayload[];
}

/** Request keys of a split made AGAIN (an earlier one was left behind by a correction): derived from its parts. */
const AGAIN_NAMESPACE = '3f6a0c1e-9d2b-4f57-8a41-5b9c2e7d6a10';

async function rowUnder(clientRequestId: string): Promise<MutationQueueItem | undefined> {
     return getDatabase().mutationQueue
          .where('[deviceId+clientRequestId]')
          .equals([mutationQueue.getDeviceId(), clientRequestId])
          .first();
}

const partsKey = (parts: readonly AllocationDetailPayload[]): string =>
     JSON.stringify(parts.map(p => `${p.plotId}:${Math.round(p.amount * 100)}`).sort());

/** A request still on its way with OTHER parts: queueing under its key would keep those and drop these. */
function holdsOtherParts(row: MutationQueueItem | undefined, parts: readonly AllocationDetailPayload[]): boolean {
     if (!row || row.status === 'APPLIED' || row.status === 'REJECTED_USER_REVIEW' || row.status === 'REJECTED_DROPPED') return false;
     if (row.status === 'FAILED' && row.retryCount >= MAX_AUTO_RETRY_COUNT) return false;
     return partsKey((row.payload as AllocateGlobalExpensePayload | undefined)?.allocations ?? []) !== partsKey(parts);
}

export class AllocateGlobalExpenseCommand {
     /**
      * spec: plr-d10 lane G-MONEY (D-39) - one split per expense: the key is derived from the expense, so a second tap
      * queues nothing more, and a split the server refused can be sent again (`enqueueRepeatable`).
      *
      * Review fix B006 - a request key the server has APPLIED is spent: it answers a repeat as "already done" and takes
      * nothing. A different split therefore goes under its own key. `again` says an earlier split was left behind; the
      * plain key is then not used, because this phone may no longer hold the request that spent it. Second review
      * (finding 9): nor is a key still waiting with other parts - a split is never silently dropped.
      */
     static async enqueue(payload: AllocateGlobalExpensePayload, options: { again?: boolean } = {}): Promise<string> {
          const base = `${SyncMutationName.AllocateGlobalExpense}:${payload.costEntryId}`;
          const own = `${base}:${uuidv5(JSON.stringify(payload.allocations), AGAIN_NAMESPACE)}`;
          let key = options.again ? own : base;
          if (holdsOtherParts(await rowUnder(key), payload.allocations)) key = own;
          let clientRequestId = key;
          for (let n = 2; (await rowUnder(clientRequestId))?.status === 'APPLIED'; n += 1) clientRequestId = `${key}:${n}`;
          return mutationQueue.enqueueRepeatable(SyncMutationName.AllocateGlobalExpense, payload, {
               clientRequestId,
               clientCommandId: clientRequestId
          });
     }
}
