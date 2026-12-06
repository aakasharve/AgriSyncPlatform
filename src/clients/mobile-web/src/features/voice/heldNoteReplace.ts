/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D13, review fix M1) — "पुन्हा सांगा" / typing again on a HELD parse: his new words REPLACE it. The
 * old held note (आवाज नोंदी) must not stay next to what the new words became, or it would be saved a second time later:
 *   - the new words are SAVED: the check screen's own `onLanded` puts the old note down (as आवाज नोंदी's say-again does);
 *   - the new words are HELD again: the voice auto-save, on keeping the new note, puts the old one down (`takeHeldToReplace`),
 *     so exactly one held note remains — the new one;
 *   - anything else (he went back, nothing was understood, the phone could not write): the old note stays — it is the only
 *     copy of what he said — and the replacement is forgotten.
 * Tied to the ONE speak request his new words answer: a request that never lands (replaced by another) can never make a
 * later, unrelated hold put down this note. One at a time.
 */

let waiting: { jobId: number; requestId: string } | null = null;

/** The held note the words of THIS speak request replace. */
export function replaceHeldOnNextWords(jobId: number, requestId: string): void {
    waiting = { jobId, requestId };
}

/**
 * The held note waiting to be replaced by the words of `requestId` (the request now open), taken once; null when none, or
 * when what waits belongs to another request (then it is forgotten).
 */
export function takeHeldToReplace(requestId: string | undefined): number | null {
    const found = waiting;
    waiting = null;
    return found && requestId !== undefined && found.requestId === requestId ? found.jobId : null;
}
