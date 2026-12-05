/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G44 - the outbox reads a live screen watch may make.
 *
 * Dexie (4.3.0) keeps a live copy of a table for a PLAIN read made inside `liveQuery` (`toArray()`, `equals()`,
 * `first()`). One refused add - the same request queued twice - then breaks that copy of the outbox for as long as the
 * app runs: the watch stops being told, and every later outbox write throws an uncaught error. An `anyOf` read walks a
 * cursor and keeps no copy (the money screens' fix, `financeService.ownCorrectionQuery`). An outbox read inside a
 * `liveQuery` therefore goes through here, or uses `anyOf` itself. `outboxLiveWatches.g44.test.tsx` proves each watch.
 */
import type { AgriLogDatabase } from '../storage/DexieDatabase';
import type { MutationQueueItem } from '../storage/DexieDatabase.types';

/** Every outbox row of these mutation types. */
export const outboxRowsOfTypes = (db: AgriLogDatabase, types: readonly string[]): Promise<MutationQueueItem[]> =>
    db.mutationQueue.where('mutationType').anyOf([...types]).toArray();

/** This phone's outbox row for one request, when it holds one. */
export const outboxRowOfRequest = (db: AgriLogDatabase, deviceId: string, clientRequestId: string): Promise<MutationQueueItem | undefined> =>
    db.mutationQueue.where('[deviceId+clientRequestId]').anyOf([[deviceId, clientRequestId]]).first();
