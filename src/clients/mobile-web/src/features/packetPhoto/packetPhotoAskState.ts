/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov) - the phone's one-time reads and its one write for the farm's "ask for the product
 * packet photo every time" switch. Pull: the server sends `accessScopes[].askPacketPhoto` ONLY while the switch is on, so an absent field
 * is OFF (never "unknown"). Push: `farm.packet_photo_ask.set { farmId, ask }`, the primary account holder's alone (the server refuses
 * anyone else; the phone also only draws the switch for him, P5).
 *
 * Unlike `OwnBillApprovalSwitch` / `MoneyPrivateSwitch` this does NOT watch the outbox live (finding G44: a live Dexie watch re-renders its
 * screen on every outbox write, whatever the write is). It reads once, again after the farmer's own tap, and - only while a change of his is
 * waiting for the server's copy - again every few seconds (`PacketPhotoAskSwitch`). The outbox read goes through `outboxRowsOfTypes`
 * (`anyOf`), the G44-safe read.
 *
 * What the switch SHOWS (the one rule, in `readPacketPhotoAsk`):
 *   1. a change of his still waiting to go (PENDING / SENDING / FAILED with retries left): its value, and "अजून सर्व्हरवर गेलं नाही";
 *   2. else a change the server APPLIED that the next pull has not yet brought back (the row was applied after the last pull was
 *      received): its value, with no waiting line - the server has it, so the switch must not flick back to the old value for the
 *      seconds before the pull;
 *   3. else the server's own value from the last pull (absent = off).
 * A change the server REFUSED - or a FAILED one that used up its retries (`MAX_AUTO_RETRY_COUNT`; nothing sends it again by itself) - is never
 * shown as done or as waiting: the switch shows the server's value (3), the refusal says why, until he closes it, and nothing polls for it.
 */
import { getDatabase, type AgriLogDatabase, type MutationQueueItem } from '../../infrastructure/storage/DexieDatabase';
import { readAccessScopes } from '../../infrastructure/storage/accessScopeStore';
import { askPacketPhotoOn } from './askPacketPhotoOn';
import { mutationQueue } from '../../infrastructure/sync/MutationQueue';
import { MAX_AUTO_RETRY_COUNT } from '../../infrastructure/sync/retryCap';
import { SyncMutationName } from '../../infrastructure/sync/SyncMutationCatalog';
import { outboxRowsOfTypes } from '../../infrastructure/sync/outboxLiveRead';
import { backgroundSyncWorker } from '../../infrastructure/sync/BackgroundSyncWorker';
import { idGenerator } from '../../core/domain/services/IdGenerator';
import { refusalKindOf, type FarmSetupRefusalKind } from '../profile/farmSetup/refusalKind';

/**
 * A FAILED row that has used up its automatic retries is as finished as a refusal (`MutationQueue` treats it so: `placeForSendingAgain`,
 * `getCapExhaustedFailed`): the worker never sends it again by itself. It is NOT "waiting for the server" - saying so, and looking for the
 * server's copy every few seconds for ever, would be untrue.
 */
const gaveUp = (row: MutationQueueItem): boolean => row.status === 'FAILED' && row.retryCount >= MAX_AUTO_RETRY_COUNT;
const isOpen = (row: MutationQueueItem): boolean => row.status === 'PENDING' || row.status === 'SENDING' || (row.status === 'FAILED' && !gaveUp(row));

/** Why his change is not on the server: the server's refusal kind, or `gaveUp` = the phone stopped sending it after its retries. */
export type PacketPhotoRefusalKind = FarmSetupRefusalKind | 'gaveUp';

/** What the switch needs to draw itself. Plain data, so two reads can be compared and an unchanged one costs no re-render. */
export interface PacketPhotoAskState {
    /** The server's value from the last pull. Absent field = off. */
    serverOn: boolean;
    /** A change of his the phone holds and the pull has not yet confirmed: `waiting` = not on the server yet. */
    held: { value: boolean; waiting: boolean; sending: boolean; clientRequestId: string } | null;
    /** The server's refusal of his latest change (or the phone giving up on it), until he closes it, with its kind. */
    refused: { rowId: number; kind: PacketPhotoRefusalKind } | null;
}

const askOf = (row: MutationQueueItem): boolean | null => {
    const ask = (row.payload as { ask?: unknown } | null)?.ask;
    return typeof ask === 'boolean' ? ask : null;
};

/** One plain read of the switch. Never a live query. */
export async function readPacketPhotoAsk(farmId: string, db: AgriLogDatabase = getDatabase()): Promise<PacketPhotoAskState> {
    const stored = await readAccessScopes(db);
    const serverOn = askPacketPhotoOn(stored, farmId);
    const rows = (await outboxRowsOfTypes(db, [SyncMutationName.FarmPacketPhotoAskSet]))
        .filter(r => (r.payload as { farmId?: unknown } | null)?.farmId === farmId)
        .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));

    const open = rows.filter(isOpen).pop();
    const openAsk = open ? askOf(open) : null;
    if (open && openAsk !== null) {
        return { serverOn, held: { value: openAsk, waiting: true, sending: open.status === 'SENDING', clientRequestId: open.clientRequestId }, refused: null };
    }

    const latest = rows[rows.length - 1];
    const latestAsk = latest ? askOf(latest) : null;
    if (latest?.status === 'APPLIED' && latestAsk !== null && (!stored || latest.updatedAt > stored.receivedAtUtc)) {
        return { serverOn, held: { value: latestAsk, waiting: false, sending: false, clientRequestId: latest.clientRequestId }, refused: null };
    }
    if (latest?.status === 'REJECTED_USER_REVIEW' && latest.id !== undefined) {
        return { serverOn, held: null, refused: { rowId: latest.id, kind: refusalKindOf(latest.errorCode) } };
    }
    if (latest && gaveUp(latest) && latest.id !== undefined) {
        return { serverOn, held: null, refused: { rowId: latest.id, kind: 'gaveUp' } };
    }
    return { serverOn, held: null, refused: null };
}

/** The value the switch shows: what the phone holds until the server's copy arrives, else the server's. */
export const shownValue = (state: PacketPhotoAskState): boolean => (state.held ? state.held.value : state.serverOn);

/** Two reads that would draw the same switch (so the screen is not touched for nothing). */
export function samePacketPhotoState(a: PacketPhotoAskState | null, b: PacketPhotoAskState | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.serverOn === b.serverOn
        && a.held?.value === b.held?.value && a.held?.waiting === b.held?.waiting
        && a.held?.sending === b.held?.sending && a.held?.clientRequestId === b.held?.clientRequestId
        && a.refused?.rowId === b.refused?.rowId && a.refused?.kind === b.refused?.kind;
}

/**
 * The farmer turns the switch. The state is read FRESH here (the screen's copy can be a few seconds old, and a row may have gone to
 * SENDING since): a change of his still waiting is REPLACED (never two rows); one being sent right now is left alone and 'busy' is
 * answered (the farmer is told to wait); otherwise one new request is queued. Answers what happened.
 *
 * His new decision SUPERSEDES every change of this switch (this farm) that the phone gave up on: such a row is not abandoned by the outbox -
 * the sync drawer's "retry all" (`retryAllFailedByUser`, uncapped) would send it again, days later, and the server would flip back to a value he
 * has since changed, with no explanation (and the drawer would count it as failed for ever). So in the SAME outbox transaction as the new
 * request (or the replaced payload) each of them is marked REJECTED_DROPPED - kept for audit, exactly what "ठीक आहे" does to one. If the new
 * request cannot be written, the transaction is undone and the given-up rows are as they were.
 */
export async function setPacketPhotoAsk(farmId: string, ask: boolean): Promise<'queued' | 'replaced' | 'busy'> {
    const payload = { farmId, ask };
    const state = await readPacketPhotoAsk(farmId);
    if (state.held?.sending) return 'busy';
    const db = getDatabase();
    let outcome: 'queued' | 'replaced' = 'queued';
    await db.transaction('rw', db.mutationQueue, async () => {
        await dropGivenUpChanges(farmId, db);
        if (state.held?.waiting) {
            await mutationQueue.replacePayload(state.held.clientRequestId, payload);
            outcome = 'replaced';
        } else {
            const clientRequestId = `${SyncMutationName.FarmPacketPhotoAskSet}:${farmId}:${idGenerator.generate()}`;
            await mutationQueue.enqueue(SyncMutationName.FarmPacketPhotoAskSet, payload, { clientRequestId, clientCommandId: clientRequestId });
        }
    });
    backgroundSyncWorker.triggerNow().catch((err: unknown) => console.error('[packetPhoto] sync run after queueing failed', err));
    return outcome;
}

/**
 * Every packet-photo change of THIS farm that has used up its retries is marked dropped (the outbox's own `markRejectedDropped`): another
 * farm's row, another mutation type's row, and a row that still has retries left (that one is the "waiting" change, replaced not dropped) are
 * left alone. Run inside `setPacketPhotoAsk`'s transaction. Answers how many were dropped.
 */
async function dropGivenUpChanges(farmId: string, db: AgriLogDatabase): Promise<number> {
    const given = (await outboxRowsOfTypes(db, [SyncMutationName.FarmPacketPhotoAskSet]))
        .filter(r => (r.payload as { farmId?: unknown } | null)?.farmId === farmId && gaveUp(r) && r.id !== undefined);
    for (const row of given) await mutationQueue.markRejectedDropped(row.id as number);
    return given.length;
}

/** He closed the refusal ("ठीक आहे"): the refused row is dropped (kept for audit), the switch shows the server's value alone. */
export const closePacketPhotoRefusal = (rowId: number): Promise<void> => mutationQueue.markRejectedDropped(rowId);
