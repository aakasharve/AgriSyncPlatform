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
 * Such an item stays in the log's document with its words (P8) and is never a reminder, a to-do or a plan-list item - on the server
 * and here. Only the literal `true` counts: an item with neither key, or with `false`, behaves exactly as before (P11).
 */
export const SAID_AS_DONE_KEY = 'saidAsDone';
export const TASK_WORDS_MISSING_KEY = 'taskWordsMissing';

/** The tags as a planned item may carry them, on the AI answer and on the saved log alike. */
export interface PlannedTaskTags {
    saidAsDone?: boolean;
    taskWordsMissing?: boolean;
    sourceText?: string;
    provenanceVerified?: boolean;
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
    const said = row[SAID_AS_DONE_KEY] === true;
    return {
        ...(said ? { saidAsDone: true } : {}),
        ...(row[TASK_WORDS_MISSING_KEY] === true ? { taskWordsMissing: true } : {}),
        // Round 2: work he said was done keeps HIS words for it (and whether they were verified), so that - when the answer filed
        // the work nowhere else - it can be shown as work done with its quote (`doneOnlyAsTask`). Never on any other item.
        ...(said && typeof row.sourceText === 'string' && row.sourceText.trim().length > 0 ? { sourceText: row.sourceText } : {}),
        ...(said && typeof row.provenanceVerified === 'boolean' ? { provenanceVerified: row.provenanceVerified } : {}),
    };
}

/** The buckets whose rows are work DONE. */
const DONE_BUCKETS = ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery'] as const;
/** Every bucket whose rows can stand for words he said (a planned item is never one of them). */
const WORD_BUCKETS = [...DONE_BUCKETS, 'activityExpenses', 'observations'] as const;

const phrase = (value: unknown): string => (typeof value === 'string' ? value.split(/[ \t\r\n]+/).join(' ').trim() : '');
const rowsOf = (log: object, buckets: readonly string[]): unknown[] =>
    buckets.flatMap(bucket => { const rows = (log as Record<string, unknown>)[bucket]; return Array.isArray(rows) ? rows : []; });

/** Do two phrases stand for the same words: one holds the other, or they overlap where they sit in what he said? */
function sameWords(a: string, b: string, transcript: string): boolean {
    if (a.includes(b) || b.includes(a)) return true;
    const at = transcript.indexOf(a);
    const bt = transcript.indexOf(b);
    return at >= 0 && bt >= 0 && at < bt + b.length && bt < at + a.length;
}

/**
 * Round 2 (CTO ruling, 29 Nov) - the `saidAsDone` items of `log` that NO other row stands for: work he said he did that the answer
 * filed only as a planned item ("नेहमीप्रमाणे पाणी दिलं" -> only the task "पाणी देणे"). Hiding such an item would show nothing for a
 * sentence he said, so the screens show it as work DONE (its title, its quote) - never as planned work.
 *
 * "Stands for it" is decided on his words, never guessed from the title:
 *   - the item has its quote: another row (of `among`, the logs of the same recording / day; default this log alone) whose quote
 *     holds it, is held by it, or overlaps it in the transcript stands for it;
 *   - the item has no quote: any done row at all stands for it (so a row is never shown twice; the item is then simply hidden).
 * A cancelled item is not work.
 */
export function doneOnlyAsTask<T>(
    log: { plannedTasks?: readonly T[] | null; fullTranscript?: string | null },
    among?: readonly object[],
): T[] {
    const tagged = (log.plannedTasks ?? []).filter(item => typeof item === 'object' && item !== null
        && (item as Record<string, unknown>)[SAID_AS_DONE_KEY] === true && (item as Record<string, unknown>).status !== 'cancelled');
    if (tagged.length === 0) return [];
    const logs = among && among.length > 0 ? among : [log];
    const transcript = phrase(log.fullTranscript);
    const quotes = logs.flatMap(l => rowsOf(l, WORD_BUCKETS)).map(row => phrase((row as Record<string, unknown> | null)?.sourceText)).filter(Boolean);
    const anyDone = logs.some(l => rowsOf(l, DONE_BUCKETS).length > 0);
    return tagged.filter(item => {
        const words = phrase((item as Record<string, unknown>).sourceText);
        return words ? !quotes.some(quote => sameWords(words, quote, transcript)) : !anyDone;
    });
}
