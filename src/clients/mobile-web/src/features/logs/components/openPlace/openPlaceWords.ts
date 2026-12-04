/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3; founder decision D-204) - the words of "which
 * crop was this?". Every word here is PROPOSED: the founder has not seen this card yet. `choose` is written only on the
 * button that opens the plot picker; where there is no picker the card states `undecided` and asks nothing.
 */
export interface OpenPlaceWords {
    title: string;
    titleAll: string;
    undecided: string;
    youSaid: string;
    choose: string;
    kept: string;
    failed: string;
}

const mr: OpenPlaceWords = {
    title: 'हे कोणत्या पिकाचं काम?', // PROPOSED (Marathi)
    titleAll: '“सगळे” म्हणजे कोणते प्लॉट?', // PROPOSED (Marathi)
    undecided: 'प्लॉट ठरलेला नाही', // PROPOSED (Marathi)
    youSaid: 'तुम्ही म्हणालात', // PROPOSED (Marathi)
    choose: 'नक्की कुठलं ते सांगा', // PROPOSED (Marathi)
    kept: 'नाही सांगितलं तरी तुमचे शब्द जतन आहेत.', // PROPOSED (Marathi)
    failed: 'बदल झाला नाही. पुन्हा करून बघा.', // PROPOSED (Marathi)
};

const en: OpenPlaceWords = {
    title: 'Which crop was this?', // PROPOSED (English)
    titleAll: 'Which plots did you mean by “all”?', // PROPOSED (English)
    undecided: 'Plot not decided', // PROPOSED (English)
    youSaid: 'You said', // PROPOSED (English)
    choose: 'Tell us which one', // PROPOSED (English)
    kept: 'Your words are saved even if you do not answer.', // PROPOSED (English)
    failed: 'Not changed. Please try again.', // PROPOSED (English)
};

/** English only for 'en'; every other language reads Marathi. */
export const openPlaceWords = (language: string | null | undefined): OpenPlaceWords => (language === 'en' ? en : mr);
