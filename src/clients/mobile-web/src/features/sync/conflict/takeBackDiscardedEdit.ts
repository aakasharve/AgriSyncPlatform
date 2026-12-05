/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F5) - AN EDIT HE DISCARDS DOES NOT STAY AS THE RECORD. The server's copy is asked for
 * again, but one that states no details cannot replace his (`logsReconciler.ts`, silence keeps the phone's own), so the
 * record is put back here to what it said before the edit (`editSnapshot.ts`) - his own words with it. A later edit of
 * his still to be sent or decided keeps the record as it says, and takes over what stood before the discarded one. Where
 * there is nothing to put back (an edit queued by an older build) the record says it still shows the removed change, and
 * no confirm of it is sent until the server's own copy replaces it.
 */
import { putBack, type BeforeEdit } from '../../../application/usecases/editSnapshot';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import { systemClock } from '../../../core/domain/services/Clock';
import type { DailyLog } from '../../../domain/types/log.types';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { field } from '../../../infrastructure/sync/recordSubjects';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

/** Called after `discarded` (an edit of a record) has been marked dropped. */
export async function takeBackDiscardedEdit(db: AgriLogDatabase, discarded: QueueRowWithFacts, actorId: string): Promise<void> {
    const logId = field(discarded, 'dailyLogId');
    if (!logId) return;
    const noteOnTheEdit = (takenBack: boolean) => db.mutationQueue.where('id').equals(discarded.id as number)
        .modify((row: QueueRowWithFacts) => { row.takenBack = takenBack; });
    const edits: QueueRowWithFacts[] = await db.mutationQueue.where('mutationType').equals(SyncMutationName.ReviseLogContent).toArray();
    const later = edits
        .filter(row => field(row, 'dailyLogId') === logId && (row.id as number) > (discarded.id as number) && row.status !== 'REJECTED_DROPPED')
        .sort((a, b) => (a.id as number) - (b.id as number));
    // A later edit the server took states the whole record: its copy is what comes down.
    if (later.some(row => row.status === 'APPLIED')) { await noteOnTheEdit(true); return; }
    const kept = discarded.beforeEdit as BeforeEdit | undefined;
    if (later.length > 0) {
        await db.mutationQueue.where('id').equals(later[0].id as number).modify((row: QueueRowWithFacts) => {
            if (kept) row.beforeEdit = { ...row.beforeEdit, ...kept };
            else delete row.beforeEdit;
        });
        await noteOnTheEdit(true);
        return;
    }
    const record = await db.logs.get(logId);
    if (!record) { await noteOnTheEdit(true); return; }
    const log = record.log as DailyLog;
    const next: DailyLog = kept ? putBack(log, kept) : { ...log, discardedEditStillShown: true };
    await db.transaction('rw', [db.logs, db.auditEvents], async () => {
        await db.logs.put({ ...record, log: next, verificationStatus: next.verification?.status });
        await db.auditEvents.add({
            id: idGenerator.generate(),
            timestamp: systemClock.nowISO(),
            actorId,
            action: 'UPDATE_LOG',
            resourceId: logId,
            details: kept ? 'A discarded edit was taken back off this record.' : 'A discarded edit could not be taken back off this record.',
        });
    });
    await noteOnTheEdit(!!kept);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('agrisync:sync-reconciled'));
}
