/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov; words register P26, ALL PROPOSED, not yet seen by the founder) - the words of the farm's
 * "ask for the product packet photo every time" switch and of the line the product card says beside the photo. One language at a time (the
 * founder's rule): Marathi mode Marathi only, English mode English only. The label and the helper are the register's own words; the refusal line
 * is built from phrases the app already says ("शेताचे मुख्य खातेदार", "बदल जतन झाला नाही").
 */

export interface PacketPhotoWords {
    /** The switch's label. */
    label: string;
    /** Under the switch - and on the product card: the photo is only ever asked for, never required. */
    neverCompulsory: string;
    /** The server refused a change because this seat is not the farm's primary account holder. */
    refusedForbidden: string;
    /**
     * The change did not get saved and it is NOT the server's refusal: either it could not even be queued on this phone, or it was queued and
     * the phone gave up sending it after its retries. Said honestly: not saved, try again (so not "सर्व्हरने ... घेतला नाही").
     */
    notSaved: string;
}

const MR: PacketPhotoWords = {
    label: 'प्रत्येक वेळी पाकिटाचा फोटो विचारा', // PROPOSED (Marathi) - register P26
    neverCompulsory: 'फोटो सक्तीचा नाही. फोटो नसला तरी नोंद जतन होते.', // PROPOSED (Marathi) - register P26
    refusedForbidden: 'हा बदल फक्त शेताचे मुख्य खातेदार करू शकतात. बदल जतन झाला नाही.', // PROPOSED (Marathi)
    notSaved: 'बदल जतन झाला नाही. पुन्हा प्रयत्न करा.', // PROPOSED (Marathi) - "बदल जतन झाला नाही" (farm setup) + "पुन्हा प्रयत्न करा" (the app's failure lines)
};

const EN: PacketPhotoWords = {
    label: 'Ask for the product packet photo every time', // PROPOSED (English) - register P26
    neverCompulsory: 'The photo is never compulsory. The record is saved without it.', // PROPOSED (English) - register P26
    refusedForbidden: "Only the farm's primary account holder can change this. The change was not saved.", // PROPOSED (English)
    notSaved: 'The change was not saved. Please try again.', // PROPOSED (English)
};

export const packetPhotoWords = (language: string | null | undefined): PacketPhotoWords => (language === 'en' ? EN : MR);
