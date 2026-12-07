/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: owner-oversight-loop
 *
 * WaitingDrawer — Task 5 (design doc §3, "THE WAITING DRAWER").
 *
 * "शेतात काय चाललं": information only, in this fixed order —
 *
 *   1. Since you last looked — the briefing card (`OversightBriefingCard.tsx`,
 *      split out to keep both files under the 800-line cap).
 *   2. The Seen control, after all content, "so the thumb travels over the
 *      material" (spec §3).
 *
 * One place for warnings (founder, 7 Dec 2026; plr-d10-schedule-mechanism-pilot-2026-11-22): the "तुम्ही ठरवायचं आहे"
 * decision rows that used to sit on top are gone. What they named is a row on लक्ष द्या now (approvals; records that
 * need him), so nothing is said twice; "काल दिवस पूर्ण झाला नाही" went with them, being worked out from the same
 * unfinished tasks and records.
 *
 * Presentational only — props in, markup out. No Dexie, no storage reads,
 * no `infrastructure/` imports. Every farmer-facing string comes from
 * `oversightTranslations.ts` via `resolveOversightString()` (spec §6).
 *
 * THE TWO RULES THIS COMPONENT EXISTS TO ENFORCE
 * ------------------------------------------------
 * RULE 1 — Seeing is never approving (spec §P-A). `onAcknowledge` is the
 * ONLY thing the Seen button calls; this drawer holds no decision and no way
 * to approve one.
 * Pinned by `acknowledging_only_writes_the_checkpoint`.
 *
 * RULE 2 — The Seen control is never emerald (spec §P-G). `bg-emerald-600`
 * already means Approve elsewhere in this app (`ReviewInbox.tsx:97`,
 * `AttentionCard.tsx:121`). White background, `2px` neutral (`stone-400`)
 * border — never green, so colour never says "approved" regardless of the
 * words on the button.
 * Pinned by `the_seen_control_is_not_emerald`.
 *
 * FAILED ACKNOWLEDGEMENT (spec §P-D): when `status === 'failed'`
 * (`useOversightAcknowledgement`'s hook state after a rejected write), a
 * visible retry affordance renders beside the Seen button. Reuses
 * `retryAffordance` — the SAME key `oversightTranslations.ts` already
 * declares for the failed-sends decision row's retry (see that file's
 * "TASK 5 ADDITIONS" header note on why this is a deliberate second use of
 * one generic "Retry" key, not a new near-duplicate one).
 */
import React from 'react';
import { Eye, RefreshCw } from 'lucide-react';

import type { Language } from '../../../i18n/language';
import { resolveOversightString } from '../../../i18n/oversightTranslations';
import type { OversightAcknowledgementStatus } from '../useOversightAcknowledgement';
import type { OversightModel, OversightPerson } from '../oversightSelectors';
import OversightBriefingCard from './OversightBriefingCard';

const DEVANAGARI_PATTERN = /[ऀ-ॿ]/;
const MARATHI_BODY_FONT = { fontFamily: "'Noto Sans Devanagari', sans-serif" } as const;
const ENGLISH_FONT = { fontFamily: "'DM Sans', sans-serif" } as const;

function fontStyleFor(text: string): React.CSSProperties {
    return DEVANAGARI_PATTERN.test(text) ? MARATHI_BODY_FONT : ENGLISH_FONT;
}

export interface WaitingDrawerProps {
    /** Drives every string in this component via `resolveOversightString`. */
    language: Language;
    /** Read-only — every row and every count is derived from this model,
     * never a literal (spec §P-F). */
    model: OversightModel;
    /** `useOversightAcknowledgement`'s `status` (spec §P-D). */
    status: OversightAcknowledgementStatus;
    /** Writes ONLY the awareness checkpoint (spec §P-A). Never approves,
     * never touches `verification.status`. */
    onAcknowledge: () => void;
    /** Tapping a person (or the unattributed) row opens the existing
     * filtered detail view (spec §3). Omit to render non-navigating rows. */
    onOpenPerson?: (person: OversightPerson) => void;
}

const WaitingDrawer: React.FC<WaitingDrawerProps> = ({
    language,
    model,
    status,
    onAcknowledge,
    onOpenPerson,
}) => {
    const seenControlText = resolveOversightString(language, 'seenControl');
    const seenControlHintText = resolveOversightString(language, 'seenControlHint');
    const retryAffordanceText = resolveOversightString(language, 'retryAffordance');

    const isSaving = status === 'saving';
    const isFailed = status === 'failed';

    return (
        <div data-testid="waiting-drawer" className="flex flex-col gap-3 p-3.5">
            <OversightBriefingCard language={language} model={model} onOpenPerson={onOpenPerson} />

            {/* THE SEEN CONTROL — spec §3: "at the bottom, after all
                content, so the thumb travels over the material." Spec §P-G:
                white background, 2px stone-400 border — NEVER emerald. */}
            <div className="mt-1">
                <button
                    type="button"
                    data-testid="waiting-drawer-seen-button"
                    onClick={onAcknowledge}
                    disabled={isSaving}
                    aria-busy={isSaving}
                    className={`flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-stone-400 bg-white text-[14.5px] font-bold text-stone-700 transition-opacity ${
                        isSaving ? 'cursor-not-allowed opacity-60' : ''
                    }`}
                    style={fontStyleFor(seenControlText)}
                >
                    <Eye size={18} strokeWidth={2.25} />
                    <span>{seenControlText}</span>
                </button>

                {isFailed && (
                    <div
                        data-testid="waiting-drawer-seen-retry"
                        role="alert"
                        className="mt-2 flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] font-semibold text-rose-700"
                    >
                        <RefreshCw size={14} strokeWidth={2.25} />
                        <button
                            type="button"
                            data-testid="waiting-drawer-seen-retry-button"
                            onClick={onAcknowledge}
                            className="underline underline-offset-2"
                            style={fontStyleFor(retryAffordanceText)}
                        >
                            {retryAffordanceText}
                        </button>
                    </div>
                )}

                <p
                    className="mt-2 text-center text-[10.5px] leading-relaxed text-stone-400"
                    style={fontStyleFor(seenControlHintText)}
                >
                    {seenControlHintText}
                </p>
            </div>
        </div>
    );
};

export default WaitingDrawer;
