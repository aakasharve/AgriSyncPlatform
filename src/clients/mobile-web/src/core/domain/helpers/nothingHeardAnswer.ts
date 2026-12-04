/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — which parse answer means "nothing could be heard in
 * this recording". The server answers it as a SUCCESSFUL parse: the irrelevant-input outcome, no words and nothing in any
 * part of the record. Such an answer is never "understood": there is no quote, no record and nothing to save. Irrelevant
 * talk that DOES carry words is not this answer. Pure.
 */

/** What the recorder holds as its error for that answer; the recorder faces draw the nothing-heard card for it. */
export const NOTHING_HEARD_ANSWER = 'voice.nothing_heard_answer';

const PARTS = ['cropActivities', 'irrigation', 'labour', 'inputs', 'machinery', 'activityExpenses', 'observations', 'plannedTasks'] as const;

const hasWords = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
const hasNothing = (part: unknown): boolean => part === undefined || part === null || (Array.isArray(part) && part.length === 0);

/**
 * `answer` is the parsed log (as stored, or as normalised); `typedWords` are the words he TYPED, when that is what was
 * sent (typed words were never "unheard").
 */
export function isNothingHeardAnswer(answer: unknown, typedWords?: string | null): boolean {
    if (typeof answer !== 'object' || answer === null) return false;
    const log = answer as Record<string, unknown>;
    if (log.dayOutcome !== 'IRRELEVANT_INPUT' || hasWords(log.fullTranscript) || hasWords(typedWords) || log.disturbance) return false;
    return PARTS.every(part => hasNothing(log[part]));
}
