/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (findings C1, C7, D1) - the two tags the server's AI edge puts on a planned item of its answer, and the ONE
 * phone reading of them. The server's twin is `PlannedWorkProjection.SaidAsDoneKey` / `TaskWordsMissingKey`.
 *
 *   - `saidAsDone: true`        - his own words say the work is already DONE ("पाणी दिलं" came back as the task "पाणी देणे").
 *   - `taskWordsMissing: true`  - the item does not quote him: the AI wrote a task he never said ("सुतळी खरेदी करणे").
 *
 * Such an item stays in the log's document with its title and the tag (P8; his own words are kept in the log's full transcript, not on the
 * item) and is never a reminder, a to-do or a plan-list item - on the server
 * and here. It is hidden on every screen and counted nowhere, and no row of any kind is drawn for it (round 3, CTO ruling: the
 * server writes the done-work row for work he said was done; the phone never makes one up from a planned item). Only the literal `true` counts: an item with neither key, or with `false`, behaves exactly as before (P11).
 */
export const SAID_AS_DONE_KEY = 'saidAsDone';
export const TASK_WORDS_MISSING_KEY = 'taskWordsMissing';

/** The tags as a planned item may carry them, on the AI answer and on the saved log alike. */
export interface PlannedTaskTags {
    saidAsDone?: boolean;
    taskWordsMissing?: boolean;
}

/** Is this planned item tagged as NOT being a reminder (said as done, or not in his words)? */
export function isNotAReminder(item: unknown): boolean {
    if (typeof item !== 'object' || item === null) return false;
    const row = item as Record<string, unknown>;
    return row[SAID_AS_DONE_KEY] === true || row[TASK_WORDS_MISSING_KEY] === true;
}

/** The planned items that may become a reminder: every item that is not tagged. */
export function reminderTasksOf<T>(items: readonly T[] | null | undefined): T[] {
    return (items ?? []).filter(item => !isNotAReminder(item));
}

/**
 * The tags of an AI answer's item, to carry onto the saved log's item - so the document the phone sends still says them, and the
 * server's own reminder projection (which reads that document) skips the same items. Nothing is added to an untagged item.
 */
export function plannedTaskTagsOf(item: unknown): PlannedTaskTags {
    if (typeof item !== 'object' || item === null) return {};
    const row = item as Record<string, unknown>;
    return {
        ...(row[SAID_AS_DONE_KEY] === true ? { saidAsDone: true } : {}),
        ...(row[TASK_WORDS_MISSING_KEY] === true ? { taskWordsMissing: true } : {}),
    };
}
