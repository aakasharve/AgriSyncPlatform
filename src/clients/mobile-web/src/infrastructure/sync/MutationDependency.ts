/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * §P0.7 — DEPENDENCY-PENDING: the THIRD failure class.
 *
 * WHAT WAS BROKEN
 * ---------------
 * A child mutation — `add_log_task`, `verify_log`, `jobcard.complete`, an
 * attachment linked to a log — is refused by the server with
 * `ShramSafal.DailyLogNotFound` whenever its parent `create_daily_log` has not
 * landed. `categorizeRejection` has never had a case for it: the code
 * normalises to `DAILYLOGNOTFOUND`, which is not in `PERMANENT_REJECTION_CODES`
 * (`NOT_FOUND` is a different string, and the message "Daily log was not found."
 * contains no permanent code either), so the row classifies RETRYABLE and is
 * CHARGED. Five cycles later it is cap-exhausted `FAILED` — a status the
 * conflict screen did not read (see box 2d) — and the farmer's record is
 * stranded with no remedy and no explanation.
 *
 * The distinction this module draws is not "may this succeed later?" but
 * "WHOSE fault is it?". A child refused for its parent's sake was never judged
 * on its own merits, so charging it the cap is the same defect
 * `MutationFailureKind.TRANSPORT` was introduced to fix, one layer up.
 *
 * WHY THE OBVIOUS RULE LOOPS FOREVER — READ THIS BEFORE EDITING
 * ------------------------------------------------------------
 * The tempting rule is "if the parent is still open, keep retrying the child".
 * "Still open" is satisfied by a parent parked in `REJECTED_USER_REVIEW` —
 * neither applied nor discarded — and by a cap-exhausted `FAILED` parent.
 * Neither will EVER move without a tap. So the child stays retryable and
 * UNCHARGED and re-pushes every 15 seconds for the life of the install, never
 * escalating to anything the farmer can see. That is strictly worse than the
 * bug: an invisible defect becomes an invisible defect that also burns battery
 * and mobile data.
 *
 * So the two sets are ENUMERATED, not described. `PARENT_STATUS_CLASS` below is
 * a `Record<MutationQueueStatus, ...>`, which makes it exhaustive at COMPILE
 * time: a seventh mutation status cannot be added without deciding which side
 * of this line it falls on. Do not replace it with a predicate.
 *
 * WHY THE LOOKUP IS KEYED AND NOT SCANNED (box 2b)
 * ------------------------------------------------
 * The naive form of "find the parent" matches on payload CONTENT in ANY status.
 * `mutationQueue` indexes only `&[deviceId+clientRequestId]`, `status`,
 * `mutationType`, `createdAt` and `[status+createdAt]` — nothing reaches inside
 * `payload` — and `APPLIED` rows are deliberately never pruned (the crash
 * reconciler needs them). So the naive form is an unindexed scan over a
 * monotonically growing table, per child, every cycle.
 *
 * It is KEYED instead. `CreateDailyLogCommand.enqueue` mints
 * `create_daily_log:${dailyLogId}` as the parent's `clientRequestId`
 * (`CreateDailyLogCommand.ts:129`), so the parent's key is DERIVABLE from the
 * child's payload and the lookup is a single equality hit on the existing
 * UNIQUE compound index. One B-tree descent, status-independent, no new index,
 * and therefore NO DEXIE VERSION BUMP.
 *
 * Keying is not merely cheaper here, it is the only option that avoids a bump:
 * the parent id lives under a DIFFERENT payload key per mutation type
 * (`dailyLogId` / `logId` / `linkedEntityId`), so no single Dexie keyPath could
 * have indexed it anyway.
 */
import { getDatabase, type MutationQueueStatus } from '../storage/DexieDatabase';
import { MAX_AUTO_RETRY_COUNT } from './retryCap';
import { SyncMutationName } from './SyncMutationCatalog';
import { moneyEntryIdFor } from '../../features/finance/moneyEntryIdentity';
import { recordMoneyLineKeys, recordMoneySourceKey } from '../../features/finance/recordMoneyLines';

/**
 * Where the parent daily-log id lives inside each child mutation's payload.
 *
 * Every entry is grounded in a schema that is checked in, not guessed:
 * `add_log_task.zod.ts:9`, `verify_log.zod.ts:10`, `verify_log_v2.zod.ts:5`,
 * `jobcard_complete.zod.ts:8`. A mutation type absent from this table is not a
 * daily-log child as far as this client is concerned, and the dependency rule
 * simply does not fire for it — the existing classification stands.
 */
const DAILY_LOG_PARENT_FIELD: Readonly<Record<string, string>> = {
    [SyncMutationName.AddLogTask]: 'dailyLogId',
    // lane F1 — `revise_log_content.zod.ts`: an edit to what Sathi understood waits for its log.
    [SyncMutationName.ReviseLogContent]: 'dailyLogId',
    // lane OF-S fix 1 (B004) — `move_daily_log.zod.ts`, `correct_labour_assignment.zod.ts`: a move of a saved entry and
    // a queued worker count wait for their log's create like every other change to it (never parked as a refusal).
    [SyncMutationName.MoveDailyLog]: 'dailyLogId',
    [SyncMutationName.CorrectLabourAssignment]: 'dailyLogId',
    // spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT4 fix 1, F2) - `assert_input_identity.zod.ts`: his हो / नाही / फोटो
    // answer waits for its record's create like every other change to it (the server answers `DailyLogNotFound` before that).
    [SyncMutationName.AssertInputIdentity]: 'dailyLogId',
    // spec: plr-d10 lane CMP-D3 (founder D-68 round 2) - `logreason_set.zod.ts`: a reason kept on an item of a saved record ("का केलं") waits for its
    // record's create like every other change to it (the server answers `DailyLogNotFound` before that).
    [SyncMutationName.LogreasonSet]: 'dailyLogId',
    [SyncMutationName.VerifyLog]: 'dailyLogId',
    [SyncMutationName.VerifyLogV2]: 'logId',
    [SyncMutationName.JobcardComplete]: 'dailyLogId',
};

/**
 * spec: plr-d10 lane L8c-3 (founder D-24d) - a mutation that carries an ARRAY of parent daily logs: `plannedwork.complete`'s
 * `dailyLogIds` (`plannedwork_complete.zod.ts`). It waits for EVERY parent log's create, and parks when ANY of them is
 * unrecoverable (a log the server will never have makes the "done" it shows impossible). The single-field table above is
 * unchanged.
 */
const DAILY_LOG_PARENT_ARRAY_FIELD: Readonly<Record<string, string>> = {
    [SyncMutationName.PlannedworkComplete]: 'dailyLogIds',
};

/**
 * `create_attachment` is the one child whose parent is CONDITIONAL: the same
 * payload can link to a farm, a cost entry or a daily log, and only the last of
 * those can produce `DailyLogNotFound`.
 *
 * The literal is the server's, read from `CreateAttachmentHandler.cs:109`
 * (`linkedEntityType.Equals("dailylog", OrdinalIgnoreCase)`), not invented here.
 * No surface in this client currently emits it — `CaptureAttachment.ts:156`
 * defaults to `Farm`, and the two call sites pass `Farm` and `TestInstance` —
 * so this branch is dormant today and is written to be correct on the day one
 * does, rather than to be exercised now.
 */
const ATTACHMENT_DAILY_LOG_ENTITY_TYPE = 'dailylog';

/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P2) - an observation photo: `create_attachment` linked to `ExperimentObservation` waits for its
 * observation's `experiment.observation.add`. That mutation's clientRequestId IS the observationId (FIS_REQUEST_ID_KEY in `_fis.zod.ts`), so the
 * parent's key is the linked id itself: one equality hit on the unique index, as for the daily log.
 */
const ATTACHMENT_EXPERIMENT_OBSERVATION_ENTITY_TYPE = 'experimentobservation';

/**
 * How a parent's queue status bears on its children.
 *
 * `Record<MutationQueueStatus, ...>` on purpose — see the header. The failure
 * mode of an unclassified status must never be "keep the child retrying".
 */
type ParentStatusClass =
    /** the parent is still moving by itself; the child should wait */
    | 'IN_PROGRESS'
    /** nothing will move the parent without a tap; the child must escalate */
    | 'UNRECOVERABLE'
    /** depends on the auto-retry cap — resolved by `classifyParentStatus` */
    | 'CAP_DEPENDENT'
    /** the server already has this log; a refusal is about something else */
    | 'SATISFIED';

const PARENT_STATUS_CLASS: Record<MutationQueueStatus, ParentStatusClass> = {
    PENDING: 'IN_PROGRESS',
    SENDING: 'IN_PROGRESS',
    FAILED: 'CAP_DEPENDENT',
    REJECTED_USER_REVIEW: 'UNRECOVERABLE',
    REJECTED_DROPPED: 'UNRECOVERABLE',
    APPLIED: 'SATISFIED',
};

export type DependencyDisposition =
    /** parent PENDING / SENDING / FAILED below the cap -> retryable, uncharged, backed off */
    | 'PARENT_IN_PROGRESS'
    /**
     * parent REJECTED_USER_REVIEW / REJECTED_DROPPED / FAILED cap-exhausted /
     * ABSENT -> reject the child durably, NAMING the parent.
     */
    | 'PARENT_UNRECOVERABLE'
    /**
     * Either this mutation has no daily-log parent, or the parent is `APPLIED`.
     *
     * `APPLIED` is deliberately in NEITHER of the two enumerated sets. The
     * server has acknowledged this log, so a `DailyLogNotFound` about it is not
     * a dependency problem at all — it is the server saying something this
     * module has no business reinterpreting (a tenant/RLS scope, a deletion, a
     * different account). The caller falls through to the ordinary
     * classification, which is exactly what happens today. Inventing a verdict
     * here would be a guess dressed as a diagnosis.
     */
    | 'NOT_A_DEPENDENCY';

export interface DependencyVerdict {
    disposition: DependencyDisposition;
    /** What the parent is — absent means a daily log, the original and commonest case. */
    parentKind?: 'plot' | 'crop cycle' | 'money entry' | 'schedule' | 'experiment observation';
    /** The parent plot / crop-cycle id, when `parentKind` is set. */
    parentId?: string;
    /** The parent daily-log id, when one could be read off the payload. */
    parentDailyLogId?: string;
    /** The key the lookup used — `create_daily_log:{id}`. */
    parentClientRequestId?: string;
    /** The parent's queue status, or `undefined` when there is no parent row. */
    parentStatus?: MutationQueueStatus;
    /** spec: plr-d10 lane SCH-OWN-b fix round 1 (P003) - the server's code that parked a schedule parent, so its dependent edit is parked with the same words. */
    parentErrorCode?: string;
}

function readStringField(payload: unknown, field: string): string | null {
    if (typeof payload !== 'object' || payload === null) {
        return null;
    }

    const value = (payload as Record<string, unknown>)[field];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * The daily-log id this mutation depends on, or `null` if it depends on none.
 *
 * PURE — no Dexie, so the mapping table is unit-testable on its own.
 */
export function parentDailyLogIdOf(mutationType: string, payload: unknown): string | null {
    const field = DAILY_LOG_PARENT_FIELD[mutationType];
    if (field) {
        return readStringField(payload, field);
    }

    if (mutationType === SyncMutationName.CreateAttachment) {
        const entityType = readStringField(payload, 'linkedEntityType');
        if (entityType?.toLowerCase() !== ATTACHMENT_DAILY_LOG_ENTITY_TYPE) {
            return null;
        }
        return readStringField(payload, 'linkedEntityId');
    }

    return null;
}

/** spec: farmer-experiments-fis-2026-11-30 (Task P2) - the observation an observation photo waits for, or null. PURE. */
export function parentExperimentObservationIdOf(mutationType: string, payload: unknown): string | null {
    if (mutationType !== SyncMutationName.CreateAttachment) return null;
    if (readStringField(payload, 'linkedEntityType')?.toLowerCase() !== ATTACHMENT_EXPERIMENT_OBSERVATION_ENTITY_TYPE) return null;
    return readStringField(payload, 'linkedEntityId');
}

/**
 * Every daily-log id this mutation depends on (lane L8c-3): the one of a single-field child, or all of an array child's
 * (`plannedwork.complete`). Each once; empty when it depends on none. PURE.
 */
export function parentDailyLogIdsOf(mutationType: string, payload: unknown): string[] {
    const arrayField = DAILY_LOG_PARENT_ARRAY_FIELD[mutationType];
    if (arrayField) {
        const value = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[arrayField] : undefined;
        if (!Array.isArray(value)) return [];
        return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim()))];
    }
    const single = parentDailyLogIdOf(mutationType, payload);
    return single ? [single] : [];
}

/**
 * The parent's `clientRequestId`, derived — never looked up.
 *
 * This is the whole of box 2b. It works ONLY because
 * `CreateDailyLogCommand.enqueue` derives the same string from the same log id;
 * if that key ever becomes randomly minted, this lookup silently starts
 * answering "absent" for every child and every one of them gets rejected.
 * `__tests__/MutationDependency.test.ts` pins the two together.
 */
export function parentClientRequestIdForDailyLog(dailyLogId: string): string {
    return `${SyncMutationName.CreateDailyLog}:${dailyLogId}`;
}

function classifyParentStatus(
    status: MutationQueueStatus,
    retryCount: number,
): 'PARENT_IN_PROGRESS' | 'PARENT_UNRECOVERABLE' | 'NOT_A_DEPENDENCY' {
    switch (PARENT_STATUS_CLASS[status]) {
        case 'IN_PROGRESS':
            return 'PARENT_IN_PROGRESS';
        case 'UNRECOVERABLE':
            return 'PARENT_UNRECOVERABLE';
        case 'CAP_DEPENDENT':
            // At or over the cap `markFailedAsPending` stops flipping the parent
            // back to PENDING (`MutationQueue.flipFailedToPending`), so nothing
            // in the app will move it again without a tap. Same number, same
            // rule as `stuckMutations.needsFarmerAction` and the chip's
            // `NEEDS_FIX` branch — one constant, three readers, no literals.
            return retryCount >= MAX_AUTO_RETRY_COUNT
                ? 'PARENT_UNRECOVERABLE'
                : 'PARENT_IN_PROGRESS';
        case 'SATISFIED':
            return 'NOT_A_DEPENDENCY';
    }
}

/**
 * Resolve what a child's parent daily log is doing right now.
 *
 * ONE indexed equality lookup on `&[deviceId+clientRequestId]`. No table scan,
 * no payload matching, no status filter — the parent counts in ANY status,
 * which is the requirement, and the unique index gives that for free.
 */
export async function resolveDailyLogDependency(
    deviceId: string,
    mutationType: string,
    payload: unknown,
): Promise<DependencyVerdict> {
    const observationId = parentExperimentObservationIdOf(mutationType, payload);
    if (observationId) {
        const parent = await findQueuedRow(deviceId, observationId);
        return {
            disposition: parent ? classifyParentStatus(parent.status, parent.retryCount) : 'PARENT_UNRECOVERABLE',
            parentKind: 'experiment observation',
            parentId: observationId,
            parentClientRequestId: observationId,
            ...(parent ? { parentStatus: parent.status } : {}),
        };
    }
    const parents = parentDailyLogIdsOf(mutationType, payload);
    if (parents.length === 0) {
        return { disposition: 'NOT_A_DEPENDENCY' };
    }

    // One parent (every mutation before lane L8c-3): exactly the old answer. Several: a parent that will not move again without
    // a tap wins (the child is parked, naming it); otherwise any parent still on its way makes the child wait, uncharged.
    const verdicts: DependencyVerdict[] = [];
    for (const parentDailyLogId of parents) {
        verdicts.push(await resolveOneDailyLogParent(deviceId, parentDailyLogId));
    }
    return verdicts.find(v => v.disposition === 'PARENT_UNRECOVERABLE')
        ?? verdicts.find(v => v.disposition === 'PARENT_IN_PROGRESS')
        ?? verdicts[0];
}

async function resolveOneDailyLogParent(deviceId: string, parentDailyLogId: string): Promise<DependencyVerdict> {
    const parentClientRequestId = parentClientRequestIdForDailyLog(parentDailyLogId);
    const parent = await getDatabase().mutationQueue
        .where('[deviceId+clientRequestId]')
        .equals([deviceId, parentClientRequestId])
        .first();

    if (!parent) {
        // ABSENT. Nothing on this device will ever create that log on the
        // server, so no amount of waiting helps the child. Escalate now rather
        // than after five charged retries into a status nothing reads.
        return {
            disposition: 'PARENT_UNRECOVERABLE',
            parentDailyLogId,
            parentClientRequestId,
        };
    }

    return {
        disposition: classifyParentStatus(parent.status, parent.retryCount),
        parentDailyLogId,
        parentClientRequestId,
        parentStatus: parent.status,
    };
}

// ---------------------------------------------------------------------------
// spec: plr-d10-redesign-real-integration-2026-10-25 (I9 — X3) — the PLOT parent.
// ---------------------------------------------------------------------------

/**
 * A log on a plot made on THIS phone depends on two rows queued ahead of it,
 * keyed the same derivable way as the daily-log parent:
 * `create_plot:{plotId}` (`CreatePlotCommand`) and
 * `create_crop_cycle:{cropCycleId}` (`CreateCropCycleCommand`). When either is
 * refused, the server answers the log with `PlotNotFound` / `CropCycleNotFound`
 * (`CreateDailyLogHandler.cs`), which is a verdict about the parent, not the log.
 *
 * ABSENT IS NOT A DEPENDENCY HERE — the one deliberate difference from the
 * daily-log rule. Most plots were made on the server or on another phone and
 * have no row on this device at all; a `PlotNotFound` about one of those is the
 * server saying something this module cannot interpret (a deleted plot, another
 * farm), so the ordinary classification stands.
 */
interface QueuedParent {
    kind: 'plot' | 'crop cycle' | 'money entry' | 'schedule';
    id: string;
    clientRequestId: string;
}

export function plotParentClientRequestId(plotId: string): string {
    return `${SyncMutationName.CreatePlot}:${plotId}`;
}

export function cropCycleParentClientRequestId(cropCycleId: string): string {
    return `${SyncMutationName.CreateCropCycle}:${cropCycleId}`;
}

/**
 * PURE — the plot and crop-cycle rows a `create_daily_log` payload names, or the plot row
 * a `create_crop_cycle` names (the cycle is refused `PlotNotFound` when its plot was; its
 * own `cropCycleId` is itself, never its parent).
 */
export function plotParentsOf(mutationType: string, payload: unknown): QueuedParent[] {
    // spec: repair D-9 - a plot's water (`farmsetup.plot_water.set`) is queued right after the plot it is about (add plot, step 3): refused
    // `PlotNotFound` while that plot is still on its way, it WAITS for it, uncharged, like a crop cycle does.
    // spec: plr-d10 (plot boundary measured in the field) - the same for the boundary of a plot added a moment ago.
    if (mutationType === SyncMutationName.CreateCropCycle || mutationType === SyncMutationName.FarmsetupPlotWaterSet
        || mutationType === SyncMutationName.SetPlotBoundary) {
        const plotId = readStringField(payload, 'plotId');
        return plotId ? [{ kind: 'plot', id: plotId, clientRequestId: plotParentClientRequestId(plotId) }] : [];
    }
    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - day 1 of a season added a moment ago: refused `CropCycleNotFound` while
    // that season is still on its way, it WAITS for it, uncharged.
    if (mutationType === SyncMutationName.CropcycleDayOneSet) {
        const cropCycleId = readStringField(payload, 'cropCycleId');
        return cropCycleId ? [{ kind: 'crop cycle', id: cropCycleId, clientRequestId: cropCycleParentClientRequestId(cropCycleId) }] : [];
    }
    if (mutationType !== SyncMutationName.CreateDailyLog) {
        return [];
    }

    const plotIds = new Set<string>();
    const single = readStringField(payload, 'plotId');
    if (single) {
        plotIds.add(single);
    }
    const many = typeof payload === 'object' && payload !== null
        ? (payload as Record<string, unknown>).plotIds
        : undefined;
    if (Array.isArray(many)) {
        for (const id of many) {
            if (typeof id === 'string' && id.trim().length > 0) {
                plotIds.add(id.trim());
            }
        }
    }

    const parents: QueuedParent[] = [...plotIds].map(id => ({
        kind: 'plot', id, clientRequestId: plotParentClientRequestId(id),
    }));
    const cropCycleId = readStringField(payload, 'cropCycleId');
    if (cropCycleId) {
        parents.push({ kind: 'crop cycle', id: cropCycleId, clientRequestId: cropCycleParentClientRequestId(cropCycleId) });
    }
    return parents;
}

async function findQueuedRow(deviceId: string, clientRequestId: string) {
    return getDatabase().mutationQueue
        .where('[deviceId+clientRequestId]')
        .equals([deviceId, clientRequestId])
        .first();
}

/**
 * Resolve what the phone-made plot (and its crop cycle) a refused log names is
 * doing right now. Any parent that will not move again without a tap wins —
 * the log is refused naming it; otherwise any parent still moving makes the log
 * wait, uncharged; parents with no row here are not dependencies (see above).
 */
export async function resolvePlotDependency(
    deviceId: string,
    mutationType: string,
    payload: unknown,
): Promise<DependencyVerdict> {
    let waiting: DependencyVerdict | null = null;

    for (const parent of plotParentsOf(mutationType, payload)) {
        const row = await findQueuedRow(deviceId, parent.clientRequestId);
        if (!row) {
            continue;
        }

        const disposition = classifyParentStatus(row.status, row.retryCount);
        const verdict: DependencyVerdict = {
            disposition,
            parentKind: parent.kind,
            parentId: parent.id,
            parentClientRequestId: parent.clientRequestId,
            parentStatus: row.status,
        };
        if (disposition === 'PARENT_UNRECOVERABLE') {
            return verdict;
        }
        if (disposition === 'PARENT_IN_PROGRESS' && !waiting) {
            waiting = verdict;
        }
    }

    return waiting ?? { disposition: 'NOT_A_DEPENDENCY' };
}

// ---------------------------------------------------------------------------
// spec: plr-d10 (lane OF-S fix passes 2 and 4, N4) — the MONEY a move of a saved record needs on the server first.
// ---------------------------------------------------------------------------

/** One money row a record's line can have made: its derived id and its derivable outbox key. */
export interface RecordMoneyRow { id: string; clientRequestId: string }

/**
 * The money rows a record's lines can have made, read from THIS phone's own copy of the record (the move names none,
 * fix pass 4): one per line, priced or not, keyed the derivable way `AddCostEntryCommand` keys them
 * (`add_cost_entry:{costEntryId}`, the id derived from the line's source key exactly as the save derived it). A record
 * this phone does not hold has none here. A failed read is said, never silent, and counts as none.
 */
export async function moneyRowsOfRecord(dailyLogId: string): Promise<RecordMoneyRow[]> {
    let record;
    try {
        record = (await getDatabase().logs.get(dailyLogId))?.log;
    } catch (error) {
        console.warn(`MutationDependency: the record ${dailyLogId} could not be read for its money rows`, error);
        return [];
    }
    if (!record) {
        return [];
    }
    return recordMoneyLineKeys(record).map(line => {
        const id = moneyEntryIdFor(recordMoneySourceKey(dailyLogId, line.kind, line.lineId));
        return { id, clientRequestId: `${SyncMutationName.AddCostEntry}:${id}` };
    });
}

/**
 * spec: plr-d10 (lane OF-M, R4-1) — the money a money-not-found refusal NAMES: the server ends the refusal's own message
 * (the existing refusal shape, same code) with `[money:<id>,<id>]`. `[]` when it names none (a server before this lane).
 */
export function missingMoneyIdsIn(message: string | null | undefined): string[] {
    const named = /\[money:([0-9a-fA-F,-]+)\]/.exec(message ?? '');
    return named ? named[1].split(',').map(id => id.trim().toLowerCase()).filter(id => id.length > 0) : [];
}

/**
 * The money rows the refusal named (lane OF-M, R4-1), each found in the outbox by its own id — `add_cost_entry:<id>` —
 * whether or not its line is still on this phone's copy of the record (fix pass 1, review 10: a line since removed or
 * re-said still names its money). When the refusal names none (an older server), every money row of the record.
 */
export async function namedMoneyRowsOfRecord(dailyLogId: string, missingIds: readonly string[] = []): Promise<RecordMoneyRow[]> {
    if (missingIds.length === 0) return moneyRowsOfRecord(dailyLogId);
    return [...new Set(missingIds.map(id => id.toLowerCase()))]
        .map(id => ({ id, clientRequestId: `${SyncMutationName.AddCostEntry}:${id}` }));
}

/**
 * A move the server refused because a line's money is not there: if that money row (the one the refusal names — lane
 * OF-M R4-1; any of the record's when it names none) is still on its way from THIS phone (waiting, sending, or failed
 * below the cap), the move waits for it — uncharged, never parked. Any other state (no row here: saved the old way or kept
 * on the phone; a row refused or out of retries) is not a wait: the refusal stands, with its own plain reason
 * (`refusedRevision.refusalReasonForRow`), and the farmer is told.
 */
export async function resolveMoneyDependency(
    deviceId: string,
    mutationType: string,
    payload: unknown,
    missingIds: readonly string[] = [],
): Promise<DependencyVerdict> {
    const dailyLogId = mutationType === SyncMutationName.MoveDailyLog ? readStringField(payload, 'dailyLogId') : null;
    if (!dailyLogId) {
        return { disposition: 'NOT_A_DEPENDENCY' };
    }
    for (const parent of await namedMoneyRowsOfRecord(dailyLogId, missingIds)) {
        const row = await findQueuedRow(deviceId, parent.clientRequestId);
        if (row && classifyParentStatus(row.status, row.retryCount) === 'PARENT_IN_PROGRESS') {
            return {
                disposition: 'PARENT_IN_PROGRESS',
                parentKind: 'money entry',
                parentId: parent.id,
                parentClientRequestId: parent.clientRequestId,
                parentStatus: row.status,
            };
        }
    }
    return { disposition: 'NOT_A_DEPENDENCY' };
}

/**
 * spec: plr-d10 lane G-MONEY review fix B006, second review (finding 11) — the expenses a split
 * (`allocate_global_expense`), a correction (`correct_cost_entry`, also the entry it says it repeats) or a bill approval
 * (`approve_cost_entry`) speaks of. Each must be on the server first.
 */
function expensesSpokenOf(mutationType: string, payload: unknown): string[] {
    const own = readStringField(payload, 'costEntryId');
    if (!own) return [];
    if (mutationType === SyncMutationName.AllocateGlobalExpense || mutationType === SyncMutationName.ApproveCostEntry) return [own];
    if (mutationType !== SyncMutationName.CorrectCostEntry) return [];
    const repeated = readStringField(payload, 'duplicateOfCostEntryId');
    return repeated ? [own, repeated] : [own];
}

/**
 * Is one of those expenses still on its way from THIS phone, or never going? Keyed by the derivable
 * `add_cost_entry:{costEntryId}`. No row here, or an applied one: not a wait.
 */
export async function resolveExpenseDependency(
    deviceId: string,
    mutationType: string,
    payload: unknown,
): Promise<DependencyVerdict> {
    let waiting: DependencyVerdict | null = null;
    for (const id of expensesSpokenOf(mutationType, payload)) {
        const clientRequestId = `${SyncMutationName.AddCostEntry}:${id}`;
        const row = await findQueuedRow(deviceId, clientRequestId);
        if (!row) continue;
        const disposition = classifyParentStatus(row.status, row.retryCount);
        const verdict: DependencyVerdict = {
            disposition, parentKind: 'money entry', parentId: id, parentClientRequestId: clientRequestId, parentStatus: row.status,
        };
        if (disposition === 'PARENT_UNRECOVERABLE') return verdict;
        if (disposition === 'PARENT_IN_PROGRESS') waiting ??= verdict;
    }
    return waiting ?? { disposition: 'NOT_A_DEPENDENCY' };
}

/**
 * May a log be queued against this phone-made plot right now? Only while BOTH
 * rows queued for it are on this device and can still reach the server.
 *
 * A row that is ABSENT here means the plot was recorded but its rows never made
 * it into the queue (the app stopped in between) — a log queued now would go
 * out with no plot ahead of it. A row that will not move again without a tap
 * (refused, discarded, out of retries) means every log queued on it would be
 * refused in turn. Either way the log stays on the phone, reported as unsent,
 * until the plot's own rows are live again.
 */
export async function isPhoneMadePlotSendable(
    deviceId: string,
    plotId: string,
    cropCycleId: string,
): Promise<boolean> {
    for (const key of [plotParentClientRequestId(plotId), cropCycleParentClientRequestId(cropCycleId)]) {
        const row = await findQueuedRow(deviceId, key);
        if (!row || classifyParentStatus(row.status, row.retryCount) === 'PARENT_UNRECOVERABLE') {
            return false;
        }
    }
    return true;
}

/**
 * The machine-stable token carried in `lastError` for a dependency rejection.
 *
 * `ConflictResolutionService.hintFor` matches on it to render the Marathi
 * remedy, the same way it matches the server's own codes. Kept as one exported
 * constant so the producer and the matcher cannot drift.
 */
export const DEPENDENCY_PARENT_UNRESOLVED_CODE = 'DEPENDENCY_PARENT_UNRESOLVED';

/** The same, when the parent is a phone-made plot or its crop cycle — the remedy differs. */
export const DEPENDENCY_PLOT_UNRESOLVED_CODE = 'DEPENDENCY_PLOT_UNRESOLVED';

/** spec: plr-d10 lane SCH-OWN-b fix round 1 (P003) - the same, when the parent is the create / copy a `schedule.edit` was queued behind. */
export const DEPENDENCY_SCHEDULE_UNRESOLVED_CODE = 'DEPENDENCY_SCHEDULE_UNRESOLVED';

// ---------------------------------------------------------------------------
// spec: plr-d10 lane SCH-OWN-b fix round 1 (P003) - the SCHEDULE parent.
// ---------------------------------------------------------------------------

/**
 * A `schedule.edit` writes the stages of a schedule the phone queued just before it: `schedule.create:<id>`, `schedule.clone:<id>`, or an earlier
 * `schedule.edit:<id>` (`ownScheduleCommands.ts` mints those keys). The parent's key is DERIVABLE from the edit's `scheduleTemplateId`, so the lookup is one
 * equality hit on the existing unique index each: no scan, no new field, no Dexie bump.
 *
 * ABSENT IS NOT A DEPENDENCY (as with plots): an edit of a version that came from the pull has no row here, and a `ScheduleTemplateNotFound` about it is the
 * server saying something this module cannot interpret. APPLIED is satisfied: the same.
 */
export function scheduleParentKeysOf(mutationType: string, payload: unknown): { id: string; keys: string[] } | null {
    if (mutationType !== SyncMutationName.ScheduleEdit) return null;
    const id = readStringField(payload, 'scheduleTemplateId');
    if (!id) return null;
    return { id, keys: [SyncMutationName.ScheduleCreate, SyncMutationName.ScheduleClone, SyncMutationName.ScheduleEdit].map(type => `${type}:${id}`) };
}

export async function resolveScheduleDependency(
    deviceId: string,
    mutationType: string,
    payload: unknown,
): Promise<DependencyVerdict> {
    const parent = scheduleParentKeysOf(mutationType, payload);
    if (!parent) return { disposition: 'NOT_A_DEPENDENCY' };
    for (const key of parent.keys) {
        const row = await findQueuedRow(deviceId, key);
        if (!row) continue;
        return {
            disposition: classifyParentStatus(row.status, row.retryCount),
            parentKind: 'schedule',
            parentId: parent.id,
            parentClientRequestId: key,
            parentStatus: row.status,
            ...(row.errorCode ? { parentErrorCode: row.errorCode } : {}),
        };
    }
    return { disposition: 'NOT_A_DEPENDENCY' };
}

function parentNamed(verdict: DependencyVerdict): string {
    return verdict.parentKind
        ? `${verdict.parentKind} ${verdict.parentId ?? '(unknown)'}`
        : `daily log ${verdict.parentDailyLogId ?? '(unknown)'}`;
}

/**
 * The `lastError` written while the child is WAITING on a live parent.
 *
 * This row is `FAILED` and uncharged, so nothing escalates it — which means
 * this string is the only place the reason is recorded. It says which log is
 * being waited on and that the attempt was free, so a support read of the queue
 * does not mistake a patient child for a burning one.
 */
export function describeDependencyWait(verdict: DependencyVerdict): string {
    return `Waiting for ${parentNamed(verdict)} to reach the server `
        + `(${verdict.parentStatus ?? 'UNKNOWN'}). This attempt was not counted against the retry limit.`;
}

/**
 * The rejection text, NAMING THE PARENT.
 *
 * Naming it is load-bearing, not decorative: a rejection the farmer cannot
 * trace to a cause is not resolvable, and the whole point of promoting this row
 * to the conflict screen is that it becomes resolvable. The parent's id and its
 * current state are the two facts that say what to go and fix.
 *
 * States only what is known. When there is no parent row the text says the
 * record is missing — it does not speculate about why.
 */
export function describeDependencyRejection(verdict: DependencyVerdict): string {
    const parentState = verdict.parentStatus
        ? `its state here is ${verdict.parentStatus}`
        : 'it is not in this device\'s queue at all';

    const code = verdict.parentKind === 'schedule' ? DEPENDENCY_SCHEDULE_UNRESOLVED_CODE
        : verdict.parentKind === 'plot' || verdict.parentKind === 'crop cycle' ? DEPENDENCY_PLOT_UNRESOLVED_CODE : DEPENDENCY_PARENT_UNRESOLVED_CODE;
    return `${code}: the server has no ${parentNamed(verdict)}, and ${parentState}. `
        + `This record cannot be sent until that ${verdict.parentKind ?? 'log'} reaches the server.`;
}
