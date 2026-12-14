/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F5) - what a record said before an edit, in the fields that edit changed. Kept on the
 * queued edit (phone only, `beforeEdit`), so a change he discards can be taken back off the record even when the server's
 * copy states no details to put in its place (`takeBackDiscardedEdit.ts`).
 */
import { labourPartsBefore, mergeHeldLabourParts, putLabourPartsBack } from '../../domain/logs/labourParts';
import { labourMarksBefore, mergeHeldLabourPlaces, putLabourMarksBack } from '../../domain/logs/openPlace';
import type { DailyLog } from '../../domain/types/log.types';
import { stableJson } from './stableJson';

/**
 * The record's details (what a revision carries) and what an edit derives from them. Labour has its own path.
 * `verification` is NOT among them (register G71, A1): an earlier approval is never put back from this phone's copy,
 * also not from a snapshot an older build kept with it.
 */
const EDITED_FIELDS = [
    'cropActivities', 'irrigation', 'inputs', 'observations', 'machinery', 'activityExpenses', 'plannedTasks',
    'disturbance', 'fullTranscript', 'financialSummary', 'manualTotalCost',
] as const satisfies readonly (keyof DailyLog)[];

/**
 * `null` = the record had no such field. `labourPlaces` (register G58 / G65): each labour line's OWN place marks as they stood,
 * for the lines the edit marked differently (never one mark for the record: the lines may differ). `labourParts` (R14 A1b): each
 * labour line's parts as they stood, for the lines whose parts the edit changed.
 */
export type BeforeEdit = Partial<Record<(typeof EDITED_FIELDS)[number] | 'labourPlaces' | 'labourParts', unknown>>;

export function beforeEditOf(before: DailyLog, after: DailyLog): BeforeEdit {
    const kept: BeforeEdit = {};
    for (const key of EDITED_FIELDS) {
        if (stableJson(before[key] ?? null) !== stableJson(after[key] ?? null)) kept[key] = before[key] ?? null;
    }
    const places = labourMarksBefore(before, after);
    if (places.length > 0) kept.labourPlaces = places;
    const parts = labourPartsBefore(before, after);
    if (parts.length > 0) kept.labourParts = parts;
    return kept;
}

/** What stood before two queued edits of one record, the second now carrying the first's: the EARLIER edit's words win. */
export function earlierFirst(later: BeforeEdit | undefined, earlier: BeforeEdit): BeforeEdit {
    const places = mergeHeldLabourPlaces(earlier.labourPlaces, later?.labourPlaces);
    const parts = mergeHeldLabourParts(earlier.labourParts, later?.labourParts);
    return { ...later, ...earlier, ...(places && { labourPlaces: places }), ...(parts && { labourParts: parts }) };
}

/** `log` with the fields of `kept` as they were. */
export function putBack(log: DailyLog, kept: BeforeEdit): DailyLog {
    const restored = { ...log } as unknown as Record<string, unknown>;
    for (const key of EDITED_FIELDS) {
        if (!(key in kept)) continue;
        if (kept[key] === null) delete restored[key];
        else restored[key] = kept[key];
    }
    if (kept.labourPlaces) restored.labour = putLabourMarksBack((restored.labour ?? []) as unknown[], kept.labourPlaces);
    if (kept.labourParts) restored.labour = putLabourPartsBack((restored.labour ?? []) as unknown[], kept.labourParts);
    return restored as unknown as DailyLog;
}
