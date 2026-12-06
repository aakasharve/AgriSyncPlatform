/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix rounds 2 and 3 (B005, F1, F3, F5, F6) - A CONFIRMATION OF SOMETHING THE SERVER DID NOT TAKE IS
 * NOT SENT. When he confirms, doubts or approves, the queue row keeps (on this phone only, `restsOn`) the changes of that
 * record or expense his screen showed and the server did not have yet. If one of them ends refused, discarded or out of
 * tries - and no later change that covers all it changed was taken - the confirmation is parked unsent: he looks again
 * and says it again.
 *
 * A NEW decision rests on an ended change only while the phone still shows it in what he is deciding on (F1); once the
 * phone shows the server's version, a new decision goes. Where it is still shown, the new decision is kept back at once.
 */
import { readOwedReReads, REFUSAL_RESTORES_SERVER_VERSION } from '../../features/sync/pull/logsRebuildMarker';
import { getDatabase } from '../storage/DexieDatabase';
import { partnerOf } from './gesturePair';
import type { QueueRowWithFacts } from './queueRowFacts';
import { DECISIONS, OF_AN_EXPENSE, SHOWN_CHANGES, field, meet, onItsWay, recordNamed, subjectsOf, type Said } from './recordSubjects';
import { SyncMutationName } from './SyncMutationCatalog';

/** The code a confirmation is parked with when a change it was made on never reached the server. */
export const CHANGE_NOT_TAKEN_CODE = 'DEPENDENCY_CHANGE_NOT_TAKEN';
export const CHANGE_NOT_TAKEN_REASON = `${CHANGE_NOT_TAKEN_CODE}: a change this was said about did not reach the server, so it was not sent.`;

/** A `restsOn` entry that never arrives: the record still shows a change he removed (`discardedEditStillShown`, F5). */
const REMOVED_EDIT = 'removed-edit:';

/** One kind of change of one thing. */
const sameThing = (left: QueueRowWithFacts, right: QueueRowWithFacts): boolean => left.mutationType === right.mutationType
    && recordNamed(left) === recordNamed(right)
    && ['costEntryId', 'labourAssignmentId', 'logTaskId'].every(name => field(left, name) === field(right, name));

/** What a change changed. A later one covers an earlier one only when it changed all of this too (F6). */
function partsOf(row: QueueRowWithFacts): string[] {
    const p = (row.payload ?? {}) as Record<string, unknown>;
    const parts = (named: ReadonlyArray<[boolean, string]>) => named.filter(([said]) => said).map(([, part]) => part);
    switch (row.mutationType) {
        case SyncMutationName.MoveDailyLog:
            return parts([[p.newPlotIds !== undefined || p.wholeFarm === true, 'place'], [p.newLogDate !== undefined, 'day']]);
        case SyncMutationName.CorrectLabourAssignment:
            return parts([[p.quantity !== undefined, 'headcount'], [p.durationHours !== undefined, 'hours']]);
        case SyncMutationName.ReviseLogContent:
            return parts([[true, 'details'], [p.amountsWithheld !== true, 'amounts'], [p.wordsWithheld !== true, 'words']]);
        case SyncMutationName.CorrectCostEntry:
            return parts([[true, 'amount'], [typeof p.duplicateOfCostEntryId === 'string', `same:${String(p.duplicateOfCostEntryId)}`]]);
        default:
            return ['all'];
    }
}

const covers = (later: QueueRowWithFacts, earlier: QueueRowWithFacts): boolean =>
    sameThing(later, earlier) && partsOf(earlier).every(part => partsOf(later).includes(part));

/** Is this change missing on the server, with no later one (queued before `before`) taken that covers it? */
const missing = (change: QueueRowWithFacts, rows: readonly QueueRowWithFacts[], before: number): boolean =>
    change.status !== 'APPLIED' && !rows.some(later => later.status === 'APPLIED'
        && (later.id as number) > (change.id as number) && (later.id as number) < before && covers(later, change));

/** Does the phone, as it stands now, show this change in the record or the money? */
function shownOnPhone(change: QueueRowWithFacts, owed: ReadonlySet<string>): boolean {
    // A correction the server has once refused is already left out of the phone's figures (`ownCorrections`).
    if (onItsWay(change)) return !(change.mutationType === SyncMutationName.CorrectCostEntry && change.retryCount > 0);
    switch (change.mutationType) {
        // Ended: the money pages show the server's split and amount again.
        case SyncMutationName.AllocateGlobalExpense:
        case SyncMutationName.CorrectCostEntry:
            return false;
        // Refused or discarded: the server's version is asked for, and shown once it has come down.
        case SyncMutationName.MoveDailyLog:
        case SyncMutationName.CorrectLabourAssignment:
            return change.status === 'FAILED' || owed.has(recordNamed(change));
        // An edit of the record stays on the phone until he discards it, and then until the server's copy has come down.
        default:
            return change.status !== 'REJECTED_DROPPED' || owed.has(recordNamed(change));
    }
}

/** A bill shows the server's money: an edit or a move of the record it came from changes none of it here. */
const partOfWhatHeDecides = (decision: Said, change: QueueRowWithFacts): boolean =>
    decision.mutationType !== SyncMutationName.ApproveCostEntry || OF_AN_EXPENSE.has(change.mutationType);

async function outboxChanges(): Promise<QueueRowWithFacts[]> {
    return getDatabase().mutationQueue.where('mutationType').anyOf([...SHOWN_CHANGES]).toArray();
}

/** Does this phone's copy of the record still show a change he removed? */
async function showsRemovedEdit(logId: string): Promise<boolean> {
    if (!logId) return false;
    try {
        return (await getDatabase().logs.get(logId))?.log.discardedEditStillShown === true;
    } catch (error) {
        console.warn(`decisionRests: the record ${logId} could not be read`, error);
        return false;
    }
}

/** The changes of what `decision` is about that the server does not have and this phone still shows. */
async function shownAndMissing(decision: Said): Promise<QueueRowWithFacts[]> {
    const changes = await outboxChanges();
    const open = changes.filter(change => missing(change, changes, Number.POSITIVE_INFINITY) && partOfWhatHeDecides(decision, change));
    if (open.length === 0) return [];
    const subjects = await subjectsOf([...open, decision]);
    const mine = subjects(decision);
    const owed = new Set(await readOwedReReads(getDatabase()));
    return open.filter(change => meet(subjects(change), mine) && shownOnPhone(change, owed));
}

export interface ShownToHim {
    /** Request ids of what the confirmation rests on. */
    restsOn: string[];
    /** One of them has already ended without reaching the server: this confirmation cannot be sent. */
    lost: boolean;
}

/** For a confirmation being queued (`undefined` for every other row). */
export async function changesShownTo(decision: Said): Promise<ShownToHim | undefined> {
    if (!DECISIONS.has(decision.mutationType)) return undefined;
    const shown = await shownAndMissing(decision);
    const removed = await showsRemovedEdit(recordNamed(decision));
    return {
        restsOn: [...shown.map(change => change.clientRequestId), ...(removed ? [`${REMOVED_EDIT}${recordNamed(decision)}`] : [])],
        lost: removed || shown.some(change => !onItsWay(change)),
    };
}

/** The rows a queued confirmation rests on that the server has not taken; `undefined` stands for one that cannot arrive. */
async function notYetTaken(row: QueueRowWithFacts): Promise<Array<QueueRowWithFacts | undefined>> {
    if (!DECISIONS.has(row.mutationType)) return [];
    // F3 - queued by the build before this one: it rests on every earlier change of that record or expense in the outbox.
    if (row.restsOn === undefined) {
        const changes = await outboxChanges();
        const earlier = changes.filter(change => (change.id as number) < (row.id as number) && missing(change, changes, row.id as number));
        if (earlier.length === 0) return [];
        const subjects = await subjectsOf([...earlier, row]);
        const mine = subjects(row);
        return earlier.filter(change => meet(subjects(change), mine));
    }
    const table = getDatabase().mutationQueue;
    const left: Array<QueueRowWithFacts | undefined> = [];
    for (const clientRequestId of row.restsOn) {
        const change: QueueRowWithFacts | undefined = await table
            .where('[deviceId+clientRequestId]').anyOf([[row.deviceId, clientRequestId]]).first();
        if (!change) left.push(undefined);
        else if (missing(change, await table.where('mutationType').anyOf([change.mutationType]).toArray(), row.id as number)) left.push(change);
    }
    return left;
}

/**
 * For a confirmation about to be sent: did a change it was made on never reach the server? (One still on its way and
 * queued before it holds it first, `recordChangeOrder.ts`; one made again since, behind it, counts as not reached.) Its
 * partner of the same tap (`gesturePair.ts`) never goes without it, nor it without the partner.
 */
export async function changeNotTaken(row: QueueRowWithFacts): Promise<boolean> {
    if ((await notYetTaken(row)).length > 0) return true;
    const partner = await partnerOf(row);
    if (!partner || partner.status === 'APPLIED') return false;
    return !onItsWay(partner) || (await notYetTaken(partner)).length > 0;
}

/** register G71 (A2) - kept back only because the other row of its tap did not go: nothing it was said about is missing. */
export async function keptBackByItsTapAlone(row: QueueRowWithFacts): Promise<boolean> {
    const partner = await partnerOf(row);
    if (!partner || partner.status === 'APPLIED') return false;
    return (await notYetTaken(row)).length === 0 && (await notYetTaken(partner)).length === 0;
}

/** Would "send again" on this kept-back confirmation only keep it back again? */
export async function wouldBeKeptBackAgain(row: QueueRowWithFacts): Promise<boolean> {
    const partner = await partnerOf(row);
    for (const part of [row, ...(partner && partner.status !== 'APPLIED' ? [partner] : [])]) {
        const left = await notYetTaken(part);
        if (left.some(change => !change || !onItsWay(change) || (change.id as number) > (part.id as number))) return true;
    }
    return false;
}

/** What stands, now, in the way of a NEW decision about the same thing as this kept-back one. */
export type BeforeANewDecision =
    | { kind: 'clear' | 'copyAwaited' | 'removedStillShown' }
    /** Changes still shown that wait on the "not sent" page for him to send or discard. */
    | { kind: 'sendOrDiscard'; changes: QueueRowWithFacts[] };

export async function beforeANewDecision(row: QueueRowWithFacts): Promise<BeforeANewDecision> {
    if (await showsRemovedEdit(recordNamed(row))) return { kind: 'removedStillShown' };
    const ended = (await shownAndMissing(row)).filter(change => !onItsWay(change));
    const onThePage = ended.filter(change => change.status === 'FAILED'
        || (change.status === 'REJECTED_USER_REVIEW' && !REFUSAL_RESTORES_SERVER_VERSION.has(change.mutationType)));
    if (onThePage.length > 0) return { kind: 'sendOrDiscard', changes: onThePage };
    return { kind: ended.length > 0 ? 'copyAwaited' : 'clear' };
}
