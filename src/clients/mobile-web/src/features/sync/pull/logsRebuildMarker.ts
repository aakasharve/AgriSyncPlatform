/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1, review N9) — ONE truthful rebuild of every pulled log.
 *
 * Logs this phone pulled BEFORE this version still hold what the old rebuild invented from their task lines
 * ('Drip', 'Field', 'Preventive', five zero totals...). The pull is a delta, and the reconciler skips a log whose
 * server version it already holds, so those logs would never be rebuilt on their own. So, once — on the first pull
 * after this version is installed — the phone asks for EVERYTHING again (cursor '0') and lets the reconciler rebuild
 * each log it did not make itself, from the server's stored details or, failing those, from what its task lines
 * truly say. A log with unsent edits is never touched (the reconciler's pending guard holds as always), and a log
 * this phone made keeps its own details.
 *
 * The marker is written in the SAME transaction as the rebuilt logs, and only when the logs were actually
 * reconciled; a pull that fails, or that skips the logs, leaves it unwritten and the next pull tries again.
 */
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

/** `appMeta` key. Bump the suffix only if a later version needs one more full rebuild. */
export const LOGS_REBUILD_MARKER_KEY = 'f1.logsRebuiltFromServer.v1';

/**
 * Is the one full rebuild still due? An unreadable `appMeta` answers "no": a full re-pull is a cost, never a
 * correctness requirement of the pull itself, so it is not forced on a phone that cannot even say whether it ran.
 */
export async function isLogsRebuildDue(db: AgriLogDatabase): Promise<boolean> {
    try {
        return (await db.appMeta.get(LOGS_REBUILD_MARKER_KEY)) === undefined;
    } catch (error) {
        console.warn(JSON.stringify({
            component: 'logsRebuildMarker',
            action: 'marker_unreadable',
            reason: error instanceof Error ? error.message : String(error),
        }));
        return false;
    }
}

/** Records that the rebuild ran. Called inside the reconcile transaction (it includes `appMeta`). */
export async function markLogsRebuilt(db: AgriLogDatabase, atIso: string): Promise<void> {
    await db.appMeta.put({ key: LOGS_REBUILD_MARKER_KEY, value: { rebuiltAtUtc: atIso }, updatedAt: atIso });
}

/**
 * spec: plr-d10 (lane OF-S) — the queued changes whose REFUSAL means "the server's version stands" (a move of a saved
 * entry's plot / day, a worker-count correction), and the request that brings that version back.
 *
 * The server REFUSED a queued move / worker-count change of an entry, so the entry must show
 * the server's version again. lane PRV fix pass 2 — a refused choice of who sees a record (`set_record_audience`) too:
 * the phone showed his choice at once, so a refusal puts the record's audience back as the server has it (the lock chip
 * never shows a choice the server refused). The pull is a delta and this phone's cursor has already gone past that version (its pull
 * was held off the entry while the change waited), so the ONE full rebuild above is asked for once more: the next pull
 * (in the same sync cycle) starts from the beginning and re-merges every entry that holds no unsent change. Rare by
 * nature (a refusal), and the marker is written again by that pull.
 *
 * register G60, review fix round 2 (B005) — a refused confirm / doubt too: it says nothing about the record's content,
 * so it holds nothing back, and the record's standing is read again from the server.
 */
export const REFUSAL_RESTORES_SERVER_VERSION: ReadonlySet<string> = new Set([
    SyncMutationName.MoveDailyLog,
    SyncMutationName.CorrectLabourAssignment,
    SyncMutationName.SetRecordAudience,
    SyncMutationName.VerifyLog,
    SyncMutationName.VerifyLogV2,
]);

/** `appMeta` key: the records a re-read is still owed to (register G60, review fix round 2, B008). */
export const LOGS_RE_READ_OWED_KEY = 'f1.logsReReadOwed.v1';

/** The records asked to be read again that no full pull has merged yet. Unreadable answers none (a re-read is a cost). */
export async function readOwedReReads(db: AgriLogDatabase): Promise<string[]> {
    try {
        const ids = ((await db.appMeta.get(LOGS_RE_READ_OWED_KEY))?.value as { logIds?: unknown } | undefined)?.logIds;
        return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
    } catch (error) {
        console.warn('logsRebuildMarker: the records owed a re-read could not be read', error);
        return [];
    }
}

async function writeOwedReReads(db: AgriLogDatabase, logIds: readonly string[], atIso: string): Promise<void> {
    if (logIds.length === 0) {
        await db.appMeta.delete(LOGS_RE_READ_OWED_KEY);
        return;
    }
    await db.appMeta.put({ key: LOGS_RE_READ_OWED_KEY, value: { logIds: [...new Set(logIds)] }, updatedAt: atIso });
}

/**
 * Called inside the full pull's reconcile transaction: a record a change of his still guards was not merged, so its
 * re-read stays owed; every other one has had the server's whole answer.
 */
export async function keepOwedReReads(db: AgriLogDatabase, guarded: ReadonlySet<string>, atIso: string): Promise<void> {
    const owed = await readOwedReReads(db);
    if (owed.length > 0) await writeOwedReReads(db, owed.filter(id => guarded.has(id)), atIso);
}

/** Ask for the server's records again; `logIds` name the ones that must be merged before the request counts as met. */
export async function requestLogsRebuild(db: AgriLogDatabase, logIds: readonly string[] = []): Promise<void> {
    if (logIds.length > 0) await writeOwedReReads(db, [...await readOwedReReads(db), ...logIds], new Date().toISOString());
    await db.appMeta.delete(LOGS_REBUILD_MARKER_KEY);
}

/** The record a queued change is about, as a list for `requestLogsRebuild`; empty when it names none. */
export function recordIdsOf(payload: unknown): string[] {
    const named = payload as { dailyLogId?: unknown; logId?: unknown } | null | undefined;
    return [named?.dailyLogId, named?.logId].filter((id): id is string => typeof id === 'string' && id.length > 0);
}
