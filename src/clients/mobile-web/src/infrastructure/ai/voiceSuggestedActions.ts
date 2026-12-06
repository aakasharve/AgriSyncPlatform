/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D13) - the ONE list of what the server may suggest the phone does with a parsed
 * recording. The words are the server's, in `sync-contract/schemas/voice-suggested-actions.json` (the server reads the same
 * file); this constant is a copy that `__tests__/voiceSuggestedActions.test.ts` holds equal to it, the way the crop names and
 * the work kinds are held. The phone used to know three words, one of them (`ask_clarification`) never sent by any server, and
 * not the two (`review_flagged`, `save_as_draft`) the server does send.
 *
 * `undefined` is an answer, not an error: a server that sends no suggestion (an older one) or a word this phone does not know
 * has NO opinion, and the reader says so instead of inventing one. What the phone then does is its caller's rule (today: the
 * recording is saved at once, unconfirmed, as before).
 */

export const VOICE_SUGGESTED_ACTIONS = ['auto_confirm', 'review_flagged', 'manual_review', 'save_as_draft'] as const;

export type VoiceSuggestedAction = (typeof VOICE_SUGGESTED_ACTIONS)[number];

/** The server's suggestion for this answer, or `undefined` when it sent none or one this phone does not know. */
export function readVoiceSuggestedAction(raw: unknown): VoiceSuggestedAction | undefined {
    if (typeof raw !== 'string') return undefined;
    const word = raw.trim().toLowerCase();
    return (VOICE_SUGGESTED_ACTIONS as readonly string[]).includes(word) ? (word as VoiceSuggestedAction) : undefined;
}
