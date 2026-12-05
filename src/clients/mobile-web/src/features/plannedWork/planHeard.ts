/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-approved-spec-2026-11-23 + its approved drawing ("A spoken plan becomes a job card that separates what was heard
 * from what is missing") - the mark on each row of the spoken plan: ऐकलं (heard), सांगा (still to be said) or बदला (filled by hand).
 *
 * A row is HEARD only when his own words really held it. The parse's "when" cue is not proof: it is looked for in the words, as whole
 * words. Anything doubtful is not called heard (the value stays filled and he can change it). Pure.
 */
import type { PlannedWorkLooseWhenName } from '../../infrastructure/storage/plannedWorkRow';

export type PlanRowMark = 'heard' | 'say' | 'change';

/** Heard from his words; else still to be said; else filled, and his to change. */
export const planRowMark = (filled: boolean, heard: boolean): PlanRowMark => (heard ? 'heard' : filled ? 'change' : 'say');

/** What a spoken cue filled under "कधी?". */
export interface FilledDay { plannedDate?: string; looseWhen?: PlannedWorkLooseWhenName }

/** Text as whole words: lower case, plain digits, every punctuation a break. */
export const wordsOf = (text: string): string[] => text
    .toLowerCase()
    .replace(/[०-९]/g, ch => String(ch.charCodeAt(0) - 0x0966))
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

/** The endings a Marathi day word commonly carries ("उद्याच", "आजपासून", "सोमवारी"). A longer word is another word ("आजारी" is not "आज"). */
const ENDINGS: readonly string[] = ['', 'च', 'ला', 'ही', 'पासून', 'पर्यंत', 'चा', 'ची', 'चे', 'च्या', 'सुद्धा', 'ी', 'ीच'];

/** "दर ३ दिवसांनी" / "every 3 days" is a repeat, not one day. */
const REPEAT: readonly string[] = ['दर', 'every'];

/** `phrase` stands in `said` as whole words (the last one may carry an ending), and not as a repeat. */
function holds(said: readonly string[], phrase: readonly string[]): boolean {
    if (phrase.length === 0) return false;
    return said.some((_, at) => !REPEAT.includes(said[at - 1] ?? '') && phrase.every((part, k) => {
        const word = said[at + k];
        if (word === undefined) return false;
        return k < phrase.length - 1 ? word === part : ENDINGS.some(end => word === part + end);
    }));
}

/**
 * The form holds only "THIS week" / "THIS month" for a loose day, so only those words are heard as it: "पुढच्या आठवड्यात" (next week) or
 * "दोन आठवड्यात" (in two weeks) is not what the lit chip says.
 */
const LOOSE: Record<'Week' | 'Month', readonly (readonly string[])[]> = {
    Week: [['या', 'आठवड्यात'], ['ह्या', 'आठवड्यात'], ['चालू', 'आठवड्यात'], ['this', 'week']],
    Month: [['या', 'महिन्यात'], ['ह्या', 'महिन्यात'], ['चालू', 'महिन्यात'], ['this', 'month']],
};

/** A cue about the past ("३ दिवसांपूर्वी", "3 days ago") is not the day ahead that was filled. */
const PAST = /पूर्वी|\bago\b/;

/**
 * Did his words hold the day the cue filled?
 * @param words   only what the parse heard, as words (empty = nothing was heard as words)
 * @param dueHint the parse's "when" cue
 * @param filled  what the form filled from that cue
 */
export function daySaid(words: string, dueHint: string, filled: FilledDay): boolean {
    const said = wordsOf(words);
    if (filled.looseWhen === 'Week' || filled.looseWhen === 'Month') return LOOSE[filled.looseWhen].some(phrase => holds(said, phrase));
    if (!filled.plannedDate || PAST.test(dueHint.toLowerCase())) return false;
    return holds(said, wordsOf(dueHint));
}
