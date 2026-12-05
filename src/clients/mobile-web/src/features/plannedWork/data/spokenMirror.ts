/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-4; founder D-78 = 1, D-29, D-31, P10) - a spoken reminder shows on THIS phone
 * the moment he saves the log, under the id the server will give it, until the pull brings the server's row.
 *
 * The server makes one task per planned item of the log's content, in the same save as the log (`SpokenReminders`). This phone makes the
 * SAME one from the SAME document (`logContentFor`, then `projectSpokenReminders`, the shared rule) and keeps it in the `plannedWork`
 * store marked `mirror`: the store the plan list, करायची कामे and लक्ष द्या all read, so it is one list and he sees it at once. The pull's
 * row (same id) REPLACES it: never doubled (the reconciler keeps a mirror only while its log is still on the phone). Anything already
 * there under that id - the server's row, an earlier mirror, a task he cancelled - is left exactly as it is.
 *
 * Words only (D-31): the title and a day from a clear cue. No transcript, no source text, no interpretation, no place he did not say.
 *
 * spec: plr-d10-s4p-5dec (G11, D-30): a reminder out of ONE record over several plots stands on those plots (or on the
 * one the item itself names), as the server will make it - never on the whole farm.
 */
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { PlannedWorkPlotRow, PlannedWorkRow } from '../../../infrastructure/storage/plannedWorkRow';
import type { DailyLog } from '../../../types';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { recordPlotIds } from '../../../domain/logs/sharedRecord';
import { logContentFor } from '../../logs/services/logContentPayload';
import { resolveLogFarmId } from '../../logs/services/logSyncMutationService';
import { projectSpokenReminders } from './spokenReminders';
import { getDateKey } from '../../../core/domain/services/DateKeyService';

/** Fired after a mirror was written, so the lists that read the store read it again. */
export const PLANNED_WORK_CHANGED_EVENT = 'agrisync:planned-work-changed';

type ReminderPlace = Pick<PlannedWorkRow, 'scope' | 'plots' | 'sourcePlotId'>;

const pendingOn = (plotId: string): PlannedWorkPlotRow => ({ plotId, status: 'Pending', doneAtUtc: null, doneByUserId: null, linkedDailyLogIds: [] });

/**
 * Where the reminder made from one item stands until the server's row arrives (the server's `SpokenReminders`): a log of
 * one plot keeps it as its `source_plot_id`; a log over several plots puts it on the one the item names, else on all of
 * them; an item naming a plot outside the log claims none.
 */
function placeOfReminder(log: DailyLog, namedPlotId: string | null): ReminderPlace {
    const none: ReminderPlace = { scope: 'Unspecified', plots: [], sourcePlotId: null };
    if (isOpenPlaceLog(log)) return none; // D-204: its place is not decided; this phone's copy claims none.
    const plots = recordPlotIds(log);
    if (plots.length < 2) return { ...none, sourcePlotId: plots[0] ?? null };
    if (namedPlotId === null) return { scope: 'MultiPlot', plots: plots.map(pendingOn), sourcePlotId: null };
    const named = plots.find(id => id.toLowerCase() === namedPlotId);
    return named ? { scope: 'Plot', plots: [pendingOn(named)], sourcePlotId: null } : none;
}

/** Whether the log is something he SAID (the server's rule): a voice parse, a recording, his whole words, or an item the parse extracted. */
function wasSpoken(log: DailyLog, itemSourceType: string | null): boolean {
    return itemSourceType === 'ai_extracted'
        || !!log.meta?.provenance?.sourceAiJobId
        || !!log.voiceClipId
        || (typeof log.fullTranscript === 'string' && log.fullTranscript.trim().length > 0);
}

/**
 * In-app test 30 Nov (item 2): after a spoken correction, the reminder a planned item ALREADY has on this phone takes the item's new day
 * (never a second row). Only a row the server will re-date the same way: made from this log, still open, and either this phone's own
 * copy (`mirror`) or the speaker's own reminder; and only when his words give a clear day. Anything else is left as the server sent it.
 */
function redated(row: PlannedWorkRow, logId: string, dueDate: string | null, userId: string | null, today: string): PlannedWorkRow | null {
    // Review round 2 (M3): a day earlier than today is never applied - the reminder keeps the day it has.
    if (dueDate === null || dueDate < today || row.plannedDate === dueDate || row.status !== 'Open') return null;
    if ((row.sourceDailyLogId ?? '').toLowerCase() !== logId.toLowerCase()) return null;
    const own = row.mirror === true || (userId !== null && (row.createdByUserId ?? '').toLowerCase() === userId.toLowerCase());
    return own ? { ...row, plannedDate: dueDate, looseWhen: null } : null;
}

/**
 * Writes the mirror rows for the planned items of `logs`; returns how many were written. Never throws (an optional extra, P9).
 * `redate` (a correction of a saved log): a reminder already here for an item is moved to the item's new day, in place.
 */
export async function mirrorSpokenReminders(
    logs: readonly DailyLog[], userId: string | null, nowISO: string = new Date().toISOString(), options: { redate?: boolean } = {},
): Promise<number> {
    let written = 0;
    try {
        const db = getDatabase();
        for (const log of logs) {
            const outcome = logContentFor(log, { evenIfEmpty: false });
            if (outcome.kind !== 'content') continue;
            const plan = projectSpokenReminders(log.id, log.date, outcome.content);
            if (plan.length === 0) continue;
            const farmId = await resolveLogFarmId(log);
            if (!farmId) continue;
            const today = getDateKey(new Date(nowISO));
            for (const item of plan) {
                const held = await db.plannedWork.get(item.id);
                if (held) {
                    const moved = options.redate ? redated(held, log.id, item.dueDate, userId, today) : null;
                    if (moved) { await db.plannedWork.put(moved); written++; }
                    continue;
                }
                const spoken = wasSpoken(log, item.itemSourceType);
                const row: PlannedWorkRow = {
                    id: item.id,
                    farmId,
                    title: item.title,
                    ...placeOfReminder(log, item.namedPlotId),
                    // Review round 3 (N2): a NEW reminder is never dated before today either - a cue that resolves (against the log's
                    // day) to a day already past leaves it undated, exactly like a cue with no clear day.
                    plannedDate: item.dueDate !== null && item.dueDate < today ? null : item.dueDate,
                    looseWhen: null,
                    plannedTime: null,
                    assigneeUserId: null,
                    crewText: null,
                    expectedHeadcount: null,
                    quantityText: null,
                    payMode: null,
                    note: null,
                    status: 'Open',
                    source: spoken ? 'VoiceLog' : 'Planning',
                    sourceKind: spoken ? 'Spoken' : 'Typed',
                    sourceDailyLogId: log.id,
                    sourceLogTaskId: null,
                    recordedOn: log.date,
                    linkedDailyLogIds: [],
                    createdByUserId: userId ?? '',
                    createdAtUtc: nowISO,
                    modifiedAtUtc: nowISO,
                    seenAtUtc: null,
                    acceptedAtUtc: null,
                    doneAtUtc: null,
                    doneByUserId: null,
                    cancelledAtUtc: null,
                    cancelledByUserId: null,
                    cancelReason: null,
                    mirror: true,
                };
                await db.plannedWork.put(row);
                written++;
            }
        }
    } catch (error) {
        console.warn(JSON.stringify({ component: 'spokenMirror', action: 'mirror_failed', message: error instanceof Error ? error.message : String(error) }));
    }
    if (written > 0 && typeof window !== 'undefined') window.dispatchEvent(new Event(PLANNED_WORK_CHANGED_EVENT));
    return written;
}
