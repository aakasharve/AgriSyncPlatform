/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D13) — what the server's suggestion does to the voice auto-save. Pure.
 *
 *   - `manual_review`, `save_as_draft` on a parse that holds DONE WORK: not saved as a finished record; held for his check
 *     on "तपासा आणि जतन करा" (kept on the phone meanwhile), saved on his "जतन करा";
 *   - `review_flagged` (CTO ruling, fix round 1): the server's "some doubt" bucket, carried by most real answers (6 of the 8
 *     kept live answers). Holding it would turn auto-save into check-then-save for most recordings, reversing founder rule
 *     I13 — so it saves at once, exactly as today;
 *   - `auto_confirm`, absent or a word this phone does not know: exactly today's behaviour (saved at once, unconfirmed). A
 *     missing or unknown suggestion never blocks a save;
 *   - a parse with NO done-work row ("no work today", only an observation, only a plan, a stoppage) or one whose stated
 *     outcome is no work / unrelated: the server says `manual_review` when it counts zero rows, which is not doubt about
 *     anything he did. Handled exactly as before this lane: nothing understood goes to the existing "unclear" case
 *     (`isAutoSavableVoiceDraft`, checked first), anything else is saved at once. No surprise check on a normal no-work day.
 */
import type { AgriLogResponse } from '../../types';
import { readVoiceSuggestedAction } from '../../infrastructure/ai/voiceSuggestedActions';

/** The six parts that say work was DONE (the same six `scoreVlog` counts as work). */
const hasDoneWork = (d: AgriLogResponse): boolean =>
    [d.cropActivities, d.irrigation, d.labour, d.inputs, d.machinery, d.activityExpenses].some(part => (part?.length ?? 0) > 0);

/** Does the server's suggestion (the word as sent) hold this parse for his check instead of saving it at once? */
export function holdsForCheck(sentWord: unknown, draft: AgriLogResponse): boolean {
    const action = readVoiceSuggestedAction(sentWord);
    if (action !== 'manual_review' && action !== 'save_as_draft') return false;
    if (draft.dayOutcome === 'NO_WORK_PLANNED' || draft.dayOutcome === 'IRRELEVANT_INPUT') return false;
    return hasDoneWork(draft);
}
