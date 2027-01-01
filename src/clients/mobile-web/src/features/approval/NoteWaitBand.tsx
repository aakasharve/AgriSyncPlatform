/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F5, founder: "Make something different bigger Symbolic representation that it is pending for
 * confirmation from the owner") - THE ONE mark of a note nobody has checked, on every card that shows a note (आजचा आढावा, his own
 * notes, the result and saved screens, तपासणी's rows): a full-width amber band at the card's foot - a 40 px amber circle with an
 * hourglass drawn here (inline SVG, no icon font, no emoji), then "अजून पक्कं केलेलं नाही" and, under it, who it waits for
 * (`noteWait.ts`). It replaces the small grey "पक्कं नाही"; a card never carries both. The words wrap (360 px), never clip.
 *
 * `useNoteWait` reads who is looking once per card: the seat's role and authorities (`/me/context`, fail closed: no farm = nobody may
 * approve), the signed-in person, and - only on a seat that is not owner-tier, where the speaker's green chip needs it - the pulled
 * farm row's owner.
 */
import React from 'react';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { AUTHORITY, holdsAuthority } from '../../core/session/farmAuthorities';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { getSessionUserId } from '../../infrastructure/storage/AuthTokenStore';
import type { DailyLog } from '../../types';
import { useFarmOwnerUserId } from '../recordAudience/recordHolder';
import { checkedWordsFor, noteWaitViewerOf, noteWaitWords, type NoteWaitViewer } from './noteWait';

/** The hourglass, drawn: two glass bulbs in one outline, the sand in the lower one. */
const Hourglass: React.FC = () => (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" aria-hidden="true" focusable="false">
        <path d="M6 3h12M6 21h12" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" />
        <path d="M7.5 3c0 4.2 3 5.6 3.9 9-.9 3.4-3.9 4.8-3.9 9M16.5 3c0 4.2-3 5.6-3.9 9 .9 3.4 3.9 4.8 3.9 9"
            stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9.2 19.6c.8-1.7 1.8-2.6 2.8-3.1 1 .5 2 1.4 2.8 3.1z" fill="currentColor" />
    </svg>
);

export const NoteWaitBand: React.FC<{
    viewer: NoteWaitViewer;
    testId: string;
    /** Overrides the app language (tests, previews). */
    language?: string | null;
    className?: string;
}> = ({ viewer, testId, language: languageOverride, className = '' }) => {
    const appLanguage = useOptionalLanguage()?.language;
    const words = noteWaitWords(languageOverride ?? appLanguage);
    return (
        <div data-testid={testId} data-viewer={viewer} role="status"
            className={`flex w-full items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 ${className}`}>
            <span data-testid={`${testId}-hourglass`} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-500 text-white">
                <Hourglass />
            </span>
            <span data-testid={`${testId}-words`} className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <b data-testid={`${testId}-title`} className="block text-[15.5px] font-extrabold leading-snug text-amber-950">{words.title}</b>
                <span data-testid={`${testId}-second`} className="block text-[14px] font-bold leading-snug text-amber-900">{words.second[viewer]}</span>
            </span>
        </div>
    );
};

const isOwnerTierRole = (role: string | null | undefined): boolean => role === 'PrimaryOwner' || role === 'SecondaryOwner';

export interface NoteWait {
    /** Who is looking at a note that is (`true`) or is not his own. */
    viewerOf: (own: boolean) => NoteWaitViewer;
    /** The speaker's checked-note words (`checkedWordsFor`), or null where today's "पक्कं केलं" stays. */
    checkedWords: (own: boolean, verifiedBy: string | null | undefined) => string | null;
    /** The signed-in person spoke one of these logs (the server's rule: he is its operator). */
    ownOf: (logs: readonly (DailyLog | null | undefined)[]) => boolean;
}

export function useNoteWait(): NoteWait {
    const farmContext = useOptionalFarmContext();
    const farm = farmContext?.currentFarm ?? null;
    const ownerTier = isOwnerTierRole(farm?.role);
    const mayApprove = ownerTier || holdsAuthority(farm, AUTHORITY.confirmRecords);
    const language = useOptionalLanguage()?.language;
    // Only the speaker's green chip needs the owner's id: an owner-tier seat reads nothing.
    const farmOwnerId = useFarmOwnerUserId(ownerTier ? null : (farmContext?.currentFarmId ?? null));
    const userId = getSessionUserId();
    const viewerOf = (own: boolean) => noteWaitViewerOf({ own, ownerTier, mayApprove });
    return {
        viewerOf,
        // He confirmed it himself (his own id on the check): that is पक्कं, today's words (D-244), not someone's मंजूर.
        checkedWords: (own, verifiedBy) => (own && !!userId && (verifiedBy ?? '').trim().toLowerCase() === userId.toLowerCase()
            ? null
            : checkedWordsFor(viewerOf(own), verifiedBy, farmOwnerId, language)),
        ownOf: logs => !!userId && logs.some(l => !!l?.meta?.createdByOperatorId && l.meta.createdByOperatorId === userId),
    };
}

export default NoteWaitBand;
