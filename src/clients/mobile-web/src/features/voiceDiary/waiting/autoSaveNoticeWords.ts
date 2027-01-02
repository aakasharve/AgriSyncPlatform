/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.3, founder D-240 = B; approved R18 pictures, groups 2 and 3) — the words of the speaker's notices
 * after a note was saved by itself, or refused. Marathi exactly as drawn; each line has its English twin. One language at a time. His
 * own note is "पक्कं करा" (D-244), never मंजूर. No "AI" wording, no numbers made up.
 */
export interface AutoSaveNoticeWords {
    savedTitle: string;
    justNow: string;
    netBack: string;
    /** `time` is '' when the moment cannot be said; `place` is '' when it is no longer known. */
    savedBody: (time: string, place: string) => string;
    look: string;
    close: string;
    refusedTitle: string;
    spokenAt: (time: string, place: string) => string;
    kindsReason: (kinds: string) => string;
    boundaryReason: (plot: string) => string;
    askOwner: string;
    farmClosedReason: string;
    kept: string;
    afterOwner: string;
    openNotes: string;
    draw: string;
    wholeFarm: string;
}

const join = (...parts: string[]) => parts.filter(p => p.length > 0).join(' · ');

const mr: AutoSaveNoticeWords = {
    savedTitle: 'नोंद समजली आणि जतन झाली', // drawing (group 2)
    justNow: 'आत्ताच', // drawing
    netBack: 'इंटरनेट आलं', // drawing
    savedBody: (time, place) => `तुम्ही ${time ? `${time} ला ` : ''}सांगितलेली नोंद आपोआप समजून जतन झाली${place ? ` — ${place}` : ''}. एकदा बघा आणि पक्कं करा.`, // drawing
    look: 'बघा आणि पक्कं करा', // drawing
    close: 'बंद करा',
    refusedTitle: 'ही नोंद जतन झाली नाही', // drawing (group 3)
    spokenAt: (time, place) => join(time ? `${time} ला सांगितलेली` : '', place), // drawing
    kindsReason: kinds => `कारण: तुम्हाला ${kinds} नोंदवण्याची परवानगी नाही. मालकाला सांगा.`, // drawing
    boundaryReason: plot => `कारण: ${plot} ची हद्द अजून आखलेली नाही. हद्दीशिवाय या प्लॉटवर नोंद होत नाही.`, // drawing
    askOwner: 'मालकाला सांगा.', // plan Decisions (CTO call 31 Dec): a seat that may not draw sees "मालकाला सांगा" instead of "हद्द आखा"
    farmClosedReason: 'कारण: या शेतावर आता तुमची नोंद घेतली जात नाही. मालकाशी बोला.', // REUSED - FarmOutOfScopeError.messageMr
    kept: 'तुमचं बोलणं आवाज नोंदी मध्ये जपून आहे — काही हरवलं नाही.', // drawing
    afterOwner: 'मालकाने परवानगी दिली की तिथूनच जतन करता येईल.', // drawing
    openNotes: 'आवाज नोंदी उघडा', // drawing
    draw: 'हद्द आखा', // drawing
    wholeFarm: 'आत्ता शेतात नाही · संपूर्ण शेतावर जतन करा', // drawing
};

const en: AutoSaveNoticeWords = {
    savedTitle: 'Note understood and saved',
    justNow: 'Just now',
    netBack: 'Internet is back',
    savedBody: (time, place) => `The note you said${time ? ` at ${time}` : ''} was understood and saved by itself${place ? ` — ${place}` : ''}. Look at it once and confirm it.`,
    look: 'Look and confirm',
    close: 'Close',
    refusedTitle: 'This note was not saved',
    spokenAt: (time, place) => join(time ? `Said at ${time}` : '', place),
    kindsReason: kinds => `Reason: you may not record ${kinds}. Tell the owner.`,
    boundaryReason: plot => `Reason: ${plot} has no boundary yet. A note cannot be saved on this plot without it.`,
    askOwner: 'Tell the owner.',
    farmClosedReason: 'Reason: records for this farm are no longer taken from you. Speak to the owner.', // REUSED - FarmOutOfScopeError.messageEn
    kept: 'What you said is kept in Voice notes — nothing is lost.',
    afterOwner: 'Once the owner allows it, you can save it from there.',
    openNotes: 'Open Voice notes',
    draw: 'Draw the boundary',
    wholeFarm: 'Not on the farm now · save on the whole farm',
};

/** English only for 'en'; every other language reads Marathi. */
export const autoSaveNoticeWords = (language: string | null | undefined): AutoSaveNoticeWords => (language === 'en' ? en : mr);
