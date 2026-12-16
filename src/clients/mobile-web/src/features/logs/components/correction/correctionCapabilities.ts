/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane OF → lane OF-S) — the two things the बदला screen could not do
 * until the SERVER had a route for them, each behind ONE switch. Lane OF-S added both routes and turned both on:
 *
 *   1. MOVE A SAVED ENTRY to another plot or another day ("प्लॉट बदला" / "दिवस बदला", founder D-61 = 5A + TAP-1):
 *      `move_daily_log`, queued like every other change, so it works with no internet and every phone's pull carries the
 *      new place and day (P10). The server refuses a stale move, a future day, a plot with no season that day and a move
 *      that would leave हजेरी or money behind; the phone then puts the entry back to the server's version and says why.
 *      Its money (fix passes 2 and 4): the SERVER alone decides which money moves, from the entry's create-time details;
 *      the move names none and claims nothing. Its answer lists exactly the money it moved, which the phone then writes
 *      (`movedMoney.ts`). The phone never moves money on its own.
 *   2. A WORKER-COUNT change with no internet: `correct_labour_assignment`, queued instead of POSTed (`UpdateLog` step 4),
 *      through the same server handler as the online route.
 *
 * Turning a switch off again puts the screen back to its honest "not yet" state (P5); nothing else reads them.
 */
import type { CropProfile, DailyLog, FarmContext, FarmerProfile, LogScope, SelectedCropContext } from '../../../../types';
import type { UpdateLogResponse } from '../../../../application/usecases/UpdateLog';
import { MoveDailyLogCommand } from '../../../../application/usecases/sync/MoveDailyLogCommand';
import { assertNotAfterFarmToday } from '../../../../core/domain/services/farmDay';
import { isOpenPlaceLog, placeAnsweredUpdates } from '../../../../domain/logs/openPlace';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';

const SWITCHES = {
    /** OF-S: a queued, offline-safe "move a saved log's plot / date" mutation exists (`move_daily_log`). */
    moveSavedEntry: true,
    /** OF-S: a labour-count correction is queued (sent later) instead of POSTed now (`correct_labour_assignment`). */
    queueLabourCountOffline: true,
} as const;

const FARM_GLOBAL = 'FARM_GLOBAL';

/** Recorded with the move (the phone's audit row; the server ledger keeps it as his reason) — never shown to him. */
export const MOVE_REASON = 'Moved by tap';
/** D-204 — recorded when he says an entry whose place was not decided belongs on the plots it already sits on. */
export const PLACE_ANSWER_REASON = 'Place chosen by tap';
/** spec: r14-test-build-review-repair-plan-2026-12-14 (B9) — recorded when he answers "हो" to the farm job Sathi suggested. */
export const SUGGESTION_ACCEPTED_REASON = 'Suggested job confirmed by tap';
/** spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L3) — recorded when he answers a saved-screen question card (D-226/227/228). */
export const QUESTION_ANSWERED_REASON = 'Saved-screen question answered by tap';

/** Can this phone move a SAVED entry to another plot / day? */
export const canMoveSavedEntry = (): boolean => SWITCHES.moveSavedEntry;

/** Can a worker-count change be made with no internet (queued)? */
export const canQueueLabourCountOffline = (): boolean => SWITCHES.queueLabourCountOffline;

/** Where he chose to move a saved entry (either part may be absent: only the plot, or only the day). */
export interface SavedEntryMove { scope?: LogScope; dateKey?: string }

/** What the move writes through: the ONE edit path (`LogCommandService.updateLog`) and the screen's history. */
export interface SavedEntryMoveDeps {
    crops: readonly CropProfile[];
    updateLog: (logId: string, updates: Partial<DailyLog>, profile: FarmerProfile, reason: string) => Promise<UpdateLogResponse>;
    setHistory: (update: (prev: DailyLog[]) => DailyLog[]) => void;
    profile: FarmerProfile;
}

/**
 * The entry's place as the record names it, from the crop → plot selector's choice: the plots grouped under their crops
 * (the same shape a new entry and the pull build), or the whole farm. `null` when a chosen plot is not on this phone —
 * the move is then refused here rather than written with a place the phone cannot name.
 */
export function contextForPlace(scope: LogScope, crops: readonly CropProfile[]): FarmContext | null {
    if (scope.selectedPlotIds.length === 0) {
        return scope.selectedCropIds.includes(FARM_GLOBAL)
            ? { selection: [{ cropId: FARM_GLOBAL, cropName: 'Farm', selectedPlotIds: [], selectedPlotNames: [] }] }
            : null;
    }
    const selection: SelectedCropContext[] = [];
    for (const plotId of scope.selectedPlotIds) {
        const crop = crops.find(c => c.plots.some(p => p.id === plotId));
        const plot = crop?.plots.find(p => p.id === plotId);
        if (!crop || !plot) return null;
        const entry = selection.find(s => s.cropId === crop.id);
        if (entry) {
            entry.selectedPlotIds.push(plot.id);
            entry.selectedPlotNames.push(plot.name);
        } else {
            selection.push({ cropId: crop.id, cropName: crop.name, selectedPlotIds: [plot.id], selectedPlotNames: [plot.name] });
        }
    }
    return { selection };
}

/** The plots the entry is on now (empty = no plot: the whole farm, or a crop-level entry). */
const plotsOf = (log: DailyLog): string[] => (log.context?.selection ?? []).flatMap(s => s.selectedPlotIds ?? []);

/**
 * Lane OF-S fix 1 (B006) — is this the place the entry ALREADY has? The same plot(s), or the whole farm for an entry
 * that names no plot. Then nothing moves: nothing is queued and no version is counted (the server writes nothing for a
 * move to where the record already is, so a counted version would make every later confirm look stale).
 */
export function isSamePlace(log: DailyLog, scope: LogScope): boolean {
    const now = [...plotsOf(log)].sort();
    const chosen = [...scope.selectedPlotIds].sort();
    if (chosen.length === 0) return now.length === 0 && scope.selectedCropIds.includes(FARM_GLOBAL);
    return now.length === chosen.length && now.every((id, i) => id === chosen[i]);
}

/** The entry as this phone holds it NOW (a change saved a moment ago may have moved its version on). */
async function currentOf(log: DailyLog): Promise<DailyLog> {
    const row = await getDatabase().logs.get(log.id);
    return row?.log ?? log;
}

/**
 * Lane OF-S — queue the move of a SAVED entry and write it on this phone. The move is queued FIRST, so its queue row
 * already guards the entry from a pull that lands in between (`readPendingLogIds`); then the moved place / day is written
 * through the ONE edit path with its audit row, one record version on (the server moves it one version too). A day after
 * the farm's today is refused before anything is written (`farmDay`). Returns the entry as it now stands; throws when
 * nothing could be written (the caller says so — never a silent no-op).
 */
export async function queueSavedEntryMove(log: DailyLog, move: SavedEntryMove, deps: SavedEntryMoveDeps): Promise<DailyLog> {
    let current = await currentOf(log);
    const dateKey = move.dateKey && move.dateKey !== current.date ? move.dateKey : undefined;
    if (dateKey) assertNotAfterFarmToday(dateKey);
    // fix 1 (B006): the place it already has is not a move.
    const scope = move.scope && !isSamePlace(current, move.scope) ? move.scope : undefined;
    const context = scope ? contextForPlace(scope, deps.crops) : undefined;
    if (scope && !context) {
        throw new Error(`move of ${log.id}: a chosen plot is not on this phone`);
    }
    // D-204 — the plots it already sits on, chosen for an entry whose place is not decided, IS the answer.
    if (move.scope && !scope && isOpenPlaceLog(current)) current = await answerPlace(current, deps);
    // D-204 (G57) — so is moving it BACK onto the plots its open lines were saved on, after it was placed elsewhere. That
    // answer goes BEFORE the move: the server judges the record when the move arrives, and unanswered there it reads
    // "not decided" again. It is not sent with the first move away (the server takes an edit even when it refused the
    // move before it, and the entry would then read decided on a plot he did not choose; away, it reads decided anyway).
    if (context && isOpenPlaceLog({ ...current, context })) {
        current = await writeThrough(log.id, placeAnsweredUpdates({ ...current, context }), deps, PLACE_ANSWER_REASON);
    }
    if (!dateKey && !context) return current;

    const baseVersion = current.contentVersion ?? 1;
    const plotIds = scope?.selectedPlotIds ?? [];
    await MoveDailyLogCommand.enqueue({
        dailyLogId: log.id,
        baseVersion,
        ...(context && (plotIds.length > 0 ? { newPlotIds: [...plotIds] } : { wholeFarm: true as const })),
        ...(dateKey && { newLogDate: dateKey }),
        reason: MOVE_REASON,
        revisedAtUtc: new Date().toISOString(),
    });

    // Its money is NOT moved here (fix pass 2, N1): only once the server has moved it, and then exactly the entries the
    // server names (`BackgroundSyncWorker` → `movedMoney.ts`). A refused move therefore leaves the money book untouched.
    return writeThrough(log.id, {
        ...(context && { context }),
        ...(dateKey && { date: dateKey }),
        contentVersion: baseVersion + 1,
    }, deps);
}

/** One write through the edit path, put on the screen's history; throws when the phone did not write it. */
async function writeThrough(logId: string, updates: Partial<DailyLog>, deps: SavedEntryMoveDeps, reason: string = MOVE_REASON): Promise<DailyLog> {
    const result = await deps.updateLog(logId, updates, deps.profile, reason);
    if (!result.success || !result.log) {
        throw new Error(`move of ${logId} was queued but not written on this phone: ${result.error ?? 'unknown'}`);
    }
    const saved = result.log;
    deps.setHistory(prev => [saved, ...prev.filter(l => l.id !== logId)]);
    return saved;
}

/** D-204 — "it was this plot": the open lines are marked answered (a content edit like any other; nothing else changes). */
const answerPlace = (log: DailyLog, deps: SavedEntryMoveDeps): Promise<DailyLog> =>
    writeThrough(log.id, placeAnsweredUpdates(log), deps, PLACE_ANSWER_REASON);
