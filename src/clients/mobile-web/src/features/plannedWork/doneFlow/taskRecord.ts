/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9 / G65, the phone half; founder 27 Nov "kinds of work he
 * may record"; D-24; CTO ruling, fix round 1; doctrine P1, P4, P9, P10) - when a record saved for a task ("काम झालं") SAYS so
 * (`completesPlannedTaskId`, sent on the create beside its content, ahead of `plannedwork.complete`) and keeps work this person may
 * otherwise not record.
 *
 * NEVER WORSE THAN WITHOUT A TASK. The server opens a kind only when EVERY line of that kind is the task's work
 * (`AssignedTaskKinds.cs`, `AssignedTaskWork.cs`) and otherwise refuses the WHOLE record. This phone does not judge that. So a task
 * changes a save only when the record carries NOTHING he may record anyway: every part of it is water, a spray / fertiliser or crop
 * work, each closed to him, with no money, and its details will really be sent (the pointer rides with them). Without the task such a save writes nothing at all, so the server's "no" can hold nothing
 * back (it parks the record with its words: nothing is shown as sent). In every other case the save is exactly as without a task: the
 * closed parts are taken out and named, the rest is sent, and no record names the task. It is decided for the SAVE as a whole, because
 * the task's "done" waits for every record it names.
 */
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import { readAllowedWorkKinds, type WorkKind } from '../../../core/session/workKinds';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import type { InputEvent } from '../../../domain/types/log.types';
import { getSessionUserId } from '../../../infrastructure/storage/AuthTokenStore';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { PlannedWorkRow } from '../../../infrastructure/storage/plannedWorkRow';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { DailyLog } from '../../../types';
import { statedInputAmount } from '../../finance/recordMoneyLines';
import { contentForCreate } from '../../logs/services/logContentPayload';
import { resolveLogFarmId } from '../../logs/services/logSyncMutationService';
import { onlyClosedKinds } from '../../workKinds/closedKinds';
import { logPlotIds, type CompletingTask } from './completingTask';

/** The kinds a task can ever open (`AssignedTaskKinds.cs`): water, a spray or fertiliser, named crop work. */
const OPENED: ReadonlySet<WorkKind> = new Set<WorkKind>(['cropActivities', 'irrigation', 'inputs']);
const WHOLE_FARM = '*';

const placesOf = (plotIds: readonly string[]): readonly string[] => (plotIds.length > 0 ? plotIds : [WHOLE_FARM]);

type AnyRecord = Partial<Record<string, unknown>>;

/** Does the record state money of its own? (A crew, a machine and an expense are never among the task's kinds.) */
function statesMoney(record: AnyRecord): boolean {
    const { inputs, manualTotalCost, financialSummary } = record as {
        inputs?: InputEvent[]; manualTotalCost?: number; financialSummary?: { grandTotal?: number };
    };
    return (inputs ?? []).some(input => !!statedInputAmount(input)) || !!manualTotalCost || !!financialSummary?.grandTotal;
}

/**
 * Is there NOTHING in this record (a log, or what was understood before one) that he may record without a task? True only when it
 * holds something, every part of it is one of the task's kinds, each closed to him, and no money. An unknown limit (`null`) closes
 * nothing, so it is never true.
 */
export function onlyClosedTaskWork(record: AnyRecord, allowed: ReadonlySet<WorkKind> | null): boolean {
    const closed = onlyClosedKinds(record, allowed);
    return closed !== null && closed.every(kind => OPENED.has(kind)) && !statesMoney(record);
}

/** The task as this phone holds it, when it is open work that stands on him and ANOTHER person made it. Else null. */
async function handedToHim(task: CompletingTask): Promise<PlannedWorkRow | null> {
    const row = await getDatabase().plannedWork.get(task.plannedWorkId);
    const me = getSessionUserId();
    if (!row || !me || row.farmId !== task.farmId) return null;
    if (row.status !== 'Assigned' && row.status !== 'Seen' && row.status !== 'Accepted') return null;
    return row.assigneeUserId === me && row.createdByUserId !== me ? row : null;
}

/** The places this phone has already queued a record of this task on (a create refused or removed holds none). */
async function placesAlreadyRecorded(taskId: string, exceptLogId: string): Promise<string[]> {
    const creates = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CreateDailyLog).toArray();
    return creates
        .filter(row => row.status !== 'REJECTED_USER_REVIEW' && row.status !== 'REJECTED_DROPPED')
        .map(row => row.payload as { completesPlannedTaskId?: string; dailyLogId?: string; plotId?: string; plotIds?: string[] })
        .filter(payload => payload.completesPlannedTaskId === taskId && payload.dailyLogId !== exceptLogId)
        .flatMap(payload => placesOf(payload.plotIds ?? (payload.plotId ? [payload.plotId] : [])));
}

/**
 * May a record on these plots and this day stand as the task's done-record, as far as the phone's copy of the task says?
 * Not dated before the task was made; every plot one of the task's, still waiting, with no record on it yet. A whole-farm task
 * takes one record; a task whose place was not said covers nothing.
 */
function stillWaitingOn(row: PlannedWorkRow, plotIds: readonly string[], dateKey: string, ownLogId: string, taken: ReadonlySet<string>): boolean {
    if (dateKey < getDateKey(row.createdAtUtc)) return false;
    if (row.scope === 'Farm') return taken.size === 0 && row.linkedDailyLogIds.every(id => id === ownLogId);
    if (row.scope !== 'Plot' && row.scope !== 'MultiPlot') return false;
    return plotIds.length > 0 && !taken.has(WHOLE_FARM) && plotIds.every(plotId => !taken.has(plotId)
        && row.plots.some(p => p.plotId === plotId && p.status === 'Pending' && p.linkedDailyLogIds.every(id => id === ownLogId)));
}

/** Is this record on the task's own place? Never the हजेरी door, never lines whose place is still not decided. */
async function onTaskPlace(log: DailyLog, task: CompletingTask): Promise<boolean> {
    if (log.captureScope === 'labour' || isOpenPlaceLog(log)) return false;
    const plots = logPlotIds(log);
    if (task.plotIds.length > 0 && !(plots.length > 0 && plots.every(id => task.plotIds.includes(id)))) return false;
    return ((await resolveLogFarmId(log)) ?? log.meta?.farmId) === task.farmId;
}

/**
 * At the ONE save, before the closed kinds are taken out. Any task id a record carries is taken off. The task in force is written
 * on the records, and they keep its kinds, only when EVERY record of the save is nothing but closed task work on the task's own
 * place, one record for each place that still waits. Else nothing is opened and no record names the task: the save is as without one.
 */
export async function markTaskRecords(logs: readonly DailyLog[], task: CompletingTask | null): Promise<ReadonlyMap<DailyLog, ReadonlySet<WorkKind>>> {
    const opened = new Map<DailyLog, ReadonlySet<WorkKind>>();
    for (const log of logs) delete log.completesPlannedTaskId;
    if (!task) return opened;
    const allowed = await readAllowedWorkKinds(task.farmId);
    const row = allowed ? await handedToHim(task) : null;
    if (!row) return opened;
    const takenNow: string[] = [];
    for (const log of logs) {
        if (!onlyClosedTaskWork(log as unknown as AnyRecord, allowed) || !(await onTaskPlace(log, task))) return opened;
        // The task's pointer rides ONLY with the record's details (`content`). When the sender would withhold them (his words over the
        // size cap, details over 64 KB, an item with no id or a repeated id) the closed parts would travel as plain task lines the
        // server refuses, and the task's "done" would be accepted over nothing. The sender's own check decides, so nothing is opened.
        if (contentForCreate(log).kind !== 'content') return opened;
        const taken = new Set([...await placesAlreadyRecorded(task.plannedWorkId, log.id), ...takenNow]);
        if (!stillWaitingOn(row, logPlotIds(log), log.date, log.id, taken)) return opened;
        takenNow.push(...placesOf(logPlotIds(log)));
    }
    for (const log of logs) {
        log.completesPlannedTaskId = task.plannedWorkId;
        opened.set(log, OPENED);
    }
    return opened;
}

/** For the voice hand-over, before anything is written: does the task in force, handed to him on this farm, still wait for a record of that day? */
export async function taskWaitsForARecord(task: CompletingTask | null, farmId: string | null | undefined, dateKey: string): Promise<boolean> {
    if (!task || task.farmId !== farmId) return false;
    const row = await handedToHim(task);
    if (!row) return false;
    const taken = new Set(await placesAlreadyRecorded(task.plannedWorkId, ''));
    return row.scope === 'Farm'
        ? stillWaitingOn(row, [], dateKey, '', taken)
        : task.plotIds.some(plotId => stillWaitingOn(row, [plotId], dateKey, '', taken));
}
