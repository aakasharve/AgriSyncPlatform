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
 *
 * register G71 (A1) - AN APPROVAL IS NEVER PUT BACK. While the refused edit waited, the server's copy was held off the
 * record, and a later change of his (a worker count, a move) or another person's re-opens it there: this phone cannot
 * know whether the earlier approval still stands. So after a discard nothing shows as approved until the server's own copy,
 * asked for again, says so.
 *
 * register G71 (A6), fix round 2 - REMOVING NEVER FAILS ON ITS OWN WORDS. What is to be done to the record is worked out first, in
 * code that writes nothing (`decide`). If that code throws, the same thing every time for this row, the change would stay on the "not
 * sent" page for good. So the throw is logged, nothing is guessed, and the record says it may still show the removed change (never as
 * approved). Only the database writes stay in the one transaction, and a failed write still undoes the whole removal.
 */
import { earlierFirst, putBack, type BeforeEdit } from '../../../application/usecases/editSnapshot';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import { systemClock } from '../../../core/domain/services/Clock';
import { LogVerificationStatus, type DailyLog } from '../../../domain/types/log.types';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { field } from '../../../infrastructure/sync/recordSubjects';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

const APPROVED_LOOKING: ReadonlySet<LogVerificationStatus> = new Set([
    LogVerificationStatus.APPROVED, LogVerificationStatus.AUTO_APPROVED, LogVerificationStatus.VERIFIED, LogVerificationStatus.CONFIRMED,
]);

/** `log` as it may be shown when the phone cannot know whether an approval still stands: not approved, by nobody. */
function notShownAsApproved(log: DailyLog): DailyLog {
    const status = log.verification?.status;
    if (!status || !APPROVED_LOOKING.has(status)) return log;
    return { ...log, verification: { status: LogVerificationStatus.DRAFT, required: true } };
}

/** What is to be done, worked out before anything is written. */
interface TakeBack {
    /** A later edit still to be sent or decided takes over what stood before the discarded one: its row, and its new snapshot (none = no snapshot). */
    carryOn?: { rowId: number; beforeEdit: BeforeEdit | undefined };
    takenBack: boolean;
    said: string;
    next: DailyLog | undefined;
}

const NOT_SHOWN_AS_APPROVED = 'An edit of this record was discarded; it is not shown as approved until the server states it.';
const COULD_NOT_TAKE_BACK = 'A discarded edit could not be taken back off this record.';

/** Writes nothing, so it may throw without leaving anything half done. */
function decide(edits: readonly QueueRowWithFacts[], discarded: QueueRowWithFacts, logId: string, log: DailyLog | undefined): TakeBack {
    const later = edits
        .filter(row => field(row, 'dailyLogId') === logId && (row.id as number) > (discarded.id as number) && row.status !== 'REJECTED_DROPPED')
        .sort((a, b) => (a.id as number) - (b.id as number));
    const kept = discarded.beforeEdit as BeforeEdit | undefined;

    let next = log;
    let takenBack = true;
    let said = NOT_SHOWN_AS_APPROVED;
    let carryOn: TakeBack['carryOn'];
    if (later.some(row => row.status === 'APPLIED')) {
        // A later edit the server took states the whole record: its copy is what comes down.
    } else if (later.length > 0) {
        carryOn = { rowId: later[0].id as number, beforeEdit: kept ? earlierFirst(later[0].beforeEdit as BeforeEdit | undefined, kept) : undefined };
    } else if (log) {
        takenBack = !!kept;
        next = kept ? putBack(log, kept) : { ...log, discardedEditStillShown: true };
        said = kept ? 'A discarded edit was taken back off this record.' : COULD_NOT_TAKE_BACK;
    }
    return { carryOn, takenBack, said, next: next && notShownAsApproved(next) };
}

/** {@link decide}; when it throws, the throw is logged and nothing is guessed: the record says it may still show the removed change. */
function decideSafely(edits: readonly QueueRowWithFacts[], discarded: QueueRowWithFacts, logId: string, log: DailyLog | undefined): TakeBack {
    try {
        return decide(edits, discarded, logId, log);
    } catch (error) {
        console.warn(JSON.stringify({
            component: 'takeBackDiscardedEdit', action: 'taking_back_not_worked_out', logId,
            reason: error instanceof Error ? error.message : String(error),
        }));
        return { takenBack: false, said: COULD_NOT_TAKE_BACK, next: log && notShownAsApproved({ ...log, discardedEditStillShown: true }) };
    }
}

/**
 * Called after `discarded` (an edit of a record) has been marked dropped, inside the same write (register G71, A6).
 * Answers whether the record on this phone was changed.
 */
export async function takeBackDiscardedEdit(db: AgriLogDatabase, discarded: QueueRowWithFacts, actorId: string): Promise<boolean> {
    const logId = field(discarded, 'dailyLogId');
    if (!logId) return false;
    return db.transaction('rw', [db.mutationQueue, db.logs, db.auditEvents], async () => {
        const edits: QueueRowWithFacts[] = await db.mutationQueue.where('mutationType').equals(SyncMutationName.ReviseLogContent).toArray();
        const record = await db.logs.get(logId);
        const log = record?.log as DailyLog | undefined;
        const { carryOn, takenBack, said, next } = decideSafely(edits, discarded, logId, log);

        if (carryOn) {
            await db.mutationQueue.where('id').equals(carryOn.rowId).modify((row: QueueRowWithFacts) => {
                if (carryOn.beforeEdit) row.beforeEdit = carryOn.beforeEdit;
                else delete row.beforeEdit;
            });
        }
        await db.mutationQueue.where('id').equals(discarded.id as number).modify((row: QueueRowWithFacts) => { row.takenBack = takenBack; });
        if (!record || !next || next === log) return false;
        await db.logs.put({ ...record, log: next, verificationStatus: next.verification?.status });
        await db.auditEvents.add({
            id: idGenerator.generate(),
            timestamp: systemClock.nowISO(),
            actorId,
            action: 'UPDATE_LOG',
            resourceId: logId,
            details: said,
        });
        return true;
    });
}
