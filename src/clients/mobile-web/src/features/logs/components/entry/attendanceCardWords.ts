/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lane FX-1 (ATT-LOG, register F81) — the words of the log page's हजेरी card, one language at a time (Marathi mode:
 * Marathi only; English mode: English only), read through `attendanceCardWords(language)` like the ONE mic's words.
 *
 * Marathi: the founder's design page `G:\VALIDATION\PRODUCT CHANGES\ATTENDANCE-log` — he ruled its wording correct on
 * 2026-10-31 ("wording is correct", PENDING-DECISIONS → Answered) — marked FOUNDER; the rest REUSED or PROPOSED.
 * English: every line PROPOSED (English), for the English-mode pass (L7b).
 */
import { ATTENDANCE_COPY } from '../../../labour/attendanceCopy';
import { RESULT_STR } from '../voiceResult/resultStrings';
import { HOME_WORDS } from './entryWords';

export interface AttendanceCardWords {
    title: string;
    /** The big sentence: no हजेरी counts until both are told. */
    rule: string;
    workTold: (what: string) => string;
    workMissing: string;
    countTold: (count: string) => string;
    countMissing: string;
    /** The button while nothing is told / while only the work is told. */
    tellWork: string;
    tellCount: string;
    /** Both told. */
    ready: (count: string) => string;
    readyLine: (workAndPlace: string) => string;
    take: string;
    /** D-46: a count nobody has confirmed yet. */
    provisional: string;
    /** The quiet way to the हजेरी place (its वही, आढावा, people), kept from the old door. */
    register: string;
    wholeFarm: string;
    /** D-62: a declared rest day — the card's one sentence (the only link is `register`). */
    restDay: string;
    /**
     * Lane UI-6 follow-up (founder D-150, 2026-11-19): while the big card is not drawn on the Home, a small note says WHEN the हजेरी
     * part works, so the feature is not hidden. `homeRuleWork`: nothing told yet - work first (which crop, which plot).
     * `homeRuleCount`: the work is told, the head count is not.
     */
    homeRuleWork: string;
    homeRuleCount: string;
    /** The Home's हजेरी book (founder, 7 Dec 2026): its name, "today's record", and its small line. */
    bookTitle: string;
    bookToday: string;
    bookSub: string;
}

const mr: AttendanceCardWords = {
    title: HOME_WORDS.attendance, // REUSED — the door's name as shown to the founder (PLR-D9 §6)
    rule: 'आज काय काम झालं आणि किती जण होते हे सांगितल्याशिवाय हजेरी ग्राह्य धरता येत नाही.', // FOUNDER (2026-10-31)
    workTold: what => (what ? `काम सांगितलं — ${what}` : 'काम सांगितलं'), // FOUNDER (design page)
    workMissing: 'काय काम झालं — अजून सांगितलं नाही', // FOUNDER (design page)
    countTold: count => `${count} जण`, // FOUNDER (design page)
    countMissing: 'किती जण होते — अजून सांगितलं नाही', // FOUNDER (design page)
    tellWork: 'आधी आजचं काम सांगा', // FOUNDER (design page)
    tellCount: 'किती जण होते ते सांगा', // FOUNDER (design page)
    ready: count => `इथे हजेरी घ्या — आज ${count} जण`, // FOUNDER (2026-10-31)
    readyLine: workAndPlace => `${workAndPlace ? `काम: ${workAndPlace}. ` : ''}कोण आलं त्यांच्या नावावर दाबा.`, // FOUNDER (design page)
    take: 'हजेरी घ्या', // FOUNDER (design page)
    provisional: ATTENDANCE_COPY.provisionalChip, // REUSED — founder D-46 "खात्री बाकी"
    register: 'हजेरी वही बघा', // PROPOSED (Marathi) — the old door's own line "हजेरी घ्या आणि हजेरी वही बघा", its second half
    restDay: 'आज कामाला सुट्टी नोंदली आहे', // FOUNDER (D-62, verbatim)
    wholeFarm: RESULT_STR.wholeFarm, // REUSED
    // FOUNDER (2026-11-19, his sentence reframed): "झालेलं काम सांगितल्यानंतरच तुम्ही हजेरी घेऊ शकता — कोण आले, कोण नाही, त्यांचा पगार याची खात्री"
    homeRuleWork: 'झालेलं काम सांगितल्यानंतरच तुम्ही हजेरी घेऊ शकता — कोण आले, कोण नाही आणि त्यांचा पगार पक्का करू शकता. आधी कोणत्या पिकावर, कोणत्या प्लॉटवर काम झालं ते सांगा.',
    // PROPOSED (Marathi) — the same sentence for the second step (the head count)
    homeRuleCount: 'किती जण होते ते सांगितल्यानंतर तुम्ही हजेरी घेऊ शकता — कोण आले, कोण नाही आणि त्यांचा पगार पक्का करू शकता.',
    bookTitle: 'हजेरी वही', // FOUNDER (picture, 7 Dec 2026)
    bookToday: 'आजची नोंद', // FOUNDER (picture, 7 Dec 2026)
    bookSub: 'शेतातील मजूर, कामे आणि उपस्थितीची नोंद येथे ठेवा.', // FOUNDER (picture, 7 Dec 2026)
};

const en: AttendanceCardWords = {
    title: "Today's attendance", // PROPOSED (English)
    rule: "Attendance can't be counted until you tell what work was done today and how many people worked.", // PROPOSED (English)
    workTold: what => (what ? `Work told — ${what}` : 'Work told'), // PROPOSED (English)
    workMissing: 'What work was done — not told yet', // PROPOSED (English)
    countTold: count => `${count} people`, // PROPOSED (English)
    countMissing: 'How many people worked — not told yet', // PROPOSED (English)
    tellWork: "First, tell today's work", // PROPOSED (English)
    tellCount: 'Tell how many people worked', // PROPOSED (English)
    ready: count => `Take attendance here — ${count} people today`, // PROPOSED (English)
    readyLine: workAndPlace => `${workAndPlace ? `Work: ${workAndPlace}. ` : ''}Tap the names of those who came.`, // PROPOSED (English)
    take: 'Take attendance', // PROPOSED (English)
    provisional: 'Not confirmed yet', // PROPOSED (English)
    register: 'See the attendance register', // PROPOSED (English)
    restDay: 'Today is recorded as a rest day', // PROPOSED (English)
    wholeFarm: 'Whole farm', // PROPOSED (English) — the ONE mic's own English for it
    homeRuleWork: 'You can take attendance only after you tell the work done — then you can confirm who came, who did not and their pay. First tell which crop and which plot the work was on.', // PROPOSED (English)
    homeRuleCount: 'Once you tell how many people worked, you can take attendance — confirm who came, who did not and their pay.', // PROPOSED (English)
    bookTitle: 'Attendance register', // PROPOSED (English)
    bookToday: "today's record", // PROPOSED (English)
    bookSub: 'Keep the record of workers, work and attendance here.', // PROPOSED (English)
};

export const attendanceCardWords = (language: string | null | undefined): AttendanceCardWords => (language === 'en' ? en : mr);
