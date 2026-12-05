/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F5) - what a record said before an edit, in the fields that edit changed. Kept on the
 * queued edit (phone only, `beforeEdit`), so a change he discards can be taken back off the record even when the server's
 * copy states no details to put in its place (`takeBackDiscardedEdit.ts`).
 */
import type { DailyLog } from '../../domain/types/log.types';
import { stableJson } from './stableJson';

/** The record's details (what a revision carries) and what an edit derives from them. Labour has its own path. */
const EDITED_FIELDS = [
    'cropActivities', 'irrigation', 'inputs', 'observations', 'machinery', 'activityExpenses', 'plannedTasks',
    'disturbance', 'fullTranscript', 'financialSummary', 'manualTotalCost', 'verification',
] as const satisfies readonly (keyof DailyLog)[];

/** `null` = the record had no such field. */
export type BeforeEdit = Partial<Record<(typeof EDITED_FIELDS)[number], unknown>>;

export function beforeEditOf(before: DailyLog, after: DailyLog): BeforeEdit {
    const kept: BeforeEdit = {};
    for (const key of EDITED_FIELDS) {
        if (stableJson(before[key] ?? null) !== stableJson(after[key] ?? null)) kept[key] = before[key] ?? null;
    }
    return kept;
}

/** `log` with the fields of `kept` as they were. */
export function putBack(log: DailyLog, kept: BeforeEdit): DailyLog {
    const restored = { ...log } as unknown as Record<string, unknown>;
    for (const key of EDITED_FIELDS) {
        if (!(key in kept)) continue;
        if (kept[key] === null) delete restored[key];
        else restored[key] = kept[key];
    }
    return restored as unknown as DailyLog;
}
