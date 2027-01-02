/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F5, founder: "Make something different bigger Symbolic representation that it is pending for
 * confirmation from the owner") - the words of the ONE mark a note nobody has checked carries, and of the green chip a checked note
 * keeps on the speaker's phone. Pure: who is looking is decided here from three facts the caller reads (`useNoteWait`).
 *
 *   - bold: "अजून पक्कं केलेलं नाही";
 *   - under it, by who is looking: the speaker himself (a worker or a मुकादम) "मालकाच्या मंजुरीची वाट"; someone who may approve it (an
 *     owner-tier seat, or a seat holding "नोंदी पक्क्या करणे") "तुमच्या मंजुरीची वाट"; the owner's own note "तुम्ही पक्कं करायचं बाकी";
 *     anyone else "मंजुरीची वाट".
 *   - a checked note on the speaker's phone: "मालकाने मंजूर केलं" when the farm's owner approved it, else "मंजूर केलं" - never a name this
 *     phone does not hold and never "अज्ञात". Every other viewer keeps today's "पक्कं केलं".
 * D-244: मंजूर when a person approves SOMEONE ELSE's note; पक्कं when he confirms his own.
 */

/** Who is looking at a note that waits: it decides the band's second line. */
export type NoteWaitViewer = 'speaker' | 'approver' | 'ownerOwn' | 'other';

/**
 * His own note: the owner's (an owner-tier seat) or a speaker's waiting for the owner. Someone else's: his to approve when he may, else
 * he only sees it wait. An own note of a seat that may approve, but is not owner-tier, still waits for the owner (the speaker's line).
 */
export function noteWaitViewerOf(facts: { own: boolean; ownerTier: boolean; mayApprove: boolean }): NoteWaitViewer {
    if (facts.own) return facts.ownerTier ? 'ownerOwn' : 'speaker';
    return facts.ownerTier || facts.mayApprove ? 'approver' : 'other';
}

export interface NoteWaitWords {
    title: string;
    second: Readonly<Record<NoteWaitViewer, string>>;
    /** The speaker's checked note, approved by the farm's owner. */
    checkedByOwner: string;
    /** The speaker's checked note, approved by someone else (no name said). */
    checked: string;
}

const mr: NoteWaitWords = {
    title: 'अजून पक्कं केलेलं नाही', // the founder's sketch (F5)
    second: {
        speaker: 'मालकाच्या मंजुरीची वाट',
        approver: 'तुमच्या मंजुरीची वाट',
        ownerOwn: 'तुम्ही पक्कं करायचं बाकी',
        other: 'मंजुरीची वाट',
    },
    checkedByOwner: 'मालकाने मंजूर केलं', // REUSED - approvalWords' owner line (R18)
    checked: 'मंजूर केलं',
};

const en: NoteWaitWords = {
    title: 'Not confirmed yet', // PROPOSED (English)
    second: {
        speaker: "Waiting for the owner's approval",
        approver: 'Waiting for your approval',
        ownerOwn: 'Yours to confirm',
        other: 'Waiting for approval',
    },
    checkedByOwner: 'Approved by the owner',
    checked: 'Approved',
};

export const noteWaitWords = (language: string | null | undefined): NoteWaitWords => (language === 'en' ? en : mr);

/**
 * The words of a checked note's green chip on the speaker's phone, or null where today's chip stays (every other viewer). `verifiedBy`
 * is the server's mark of who checked it; `farmOwnerId` the pulled farm row's owner. Unknown either way = "मंजूर केलं", never a guess.
 */
export function checkedWordsFor(
    viewer: NoteWaitViewer,
    verifiedBy: string | null | undefined,
    farmOwnerId: string | null | undefined,
    language: string | null | undefined,
): string | null {
    if (viewer !== 'speaker') return null;
    const words = noteWaitWords(language);
    const by = (verifiedBy ?? '').trim().toLowerCase();
    const owner = (farmOwnerId ?? '').trim().toLowerCase();
    return by && owner && by === owner ? words.checkedByOwner : words.checked;
}
