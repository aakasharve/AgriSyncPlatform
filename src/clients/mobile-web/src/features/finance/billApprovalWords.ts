/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — lane BILL-1 (founder D-12). The words a bill's मंजूर is said in, one
 * language at a time: Marathi in Marathi mode, the English twin in English mode. Every line here is PROPOSED copy (founder
 * review). A day is shown on the farm's calendar (IST); a name only when the server sent it (MU-3), never a guess.
 */
import { DISPLAY_TIME_ZONE, formatDisplayTime, formatFarmerTime } from '../../shared/utils/displayTime';
import { digitsFor } from '../../shared/utils/marathiDigits';
import type { MoneyApproval } from './finance.types';
import { BILL_PRICE_LOCKED_CODE, BILL_VERSION_CONFLICT_CODE, OWN_BILL_REFUSED_CODE } from './billApproval';

export type BillLang = 'mr' | 'en';

const said = (mr: string, en: string) => ({ mr, en });

const WORDS = {
    approve: said('मंजूर करा', 'Approve'),
    // R18 F8 a (founder's sketch): the server's stamp reads "मंजूर केलं · ‹who› · ‹when›".
    approved: said('मंजूर केलं', 'Approved'),
    today: said('आज', 'today'),
    yesterday: said('काल', 'yesterday'),
    approvedOlder: said('आधीच्या रूपाला मंजूर', 'Approved for an earlier version'),
    // fix round 1 (review L1) — a version also moves with the bill's place or day: the BILL changed, not always its amount.
    olderHint: said('नंतर बिल बदललं — पुन्हा पाहून मंजूर करा', 'The bill changed later — look again and approve'),
    pending: said('मंजुरी पाठवायची आहे', 'Approval waiting to be sent'),
    changed: said('हे बिल बदललं आहे — नवीन रूप पाहून पुन्हा मंजूर करा', 'This bill changed — look at the new version and approve again'),
    changedNotHereYet: said(
        'नवीन रूप अजून या फोनवर आलं नाही — थोड्या वेळाने पुन्हा पाहा',
        'The new version has not reached this phone yet — check again in a while'),
    refused: said(
        'मंजुरी झाली नाही — श्रमसफलच्या नियमानुसार हे बिल तुम्ही मंजूर करू शकत नाही',
        'Not approved — by ShramSafal rules you cannot approve this bill'),
    failed: said('मंजुरी पाठवता आली नाही — पुन्हा प्रयत्न करा', 'Could not send the approval — try again'),
    newAmount: said('आताची रक्कम', 'Amount now'),
    whoApproves: said(
        'श्रमसफलच्या नियमानुसार बिल मालक किंवा त्यांनी परवानगी दिलेली व्यक्ती मंजूर करते.',
        'By ShramSafal rules a bill is approved by the owner or someone they allowed.'),
    withheld: said('—', '—'),
    // spec: plr-d10-founder-answers-2026-11-23 (C3 = C: nobody approves his own bill, the owner may) — PROPOSED words.
    ownBill: said(
        'हे बिल तुम्ही केलं आहे — ते मालक किंवा परवानगी असलेली दुसरी व्यक्ती मंजूर करेल',
        'You made this bill — the owner or another person they allowed will approve it'),
    ownBillRefused: said(
        'मंजुरी झाली नाही — तुम्ही केलेलं बिल मालक किंवा परवानगी असलेली दुसरी व्यक्ती मंजूर करते',
        'Not approved — a bill you made is approved by the owner or another person they allowed'),
    // lane BILL-1b (founder D-105 (b), 2026-11-08) — PROPOSED words. "Only you, the main owner, can change an approved bill's price.
    // The bill then shows 'changed by owner' to everyone, you included."
    changedByOwner: said('मालकाने बदलला', 'Changed by owner'),
    priceLocked: said(
        'बिल मंजूर झाल्यावर त्याची किंमत फक्त मुख्य मालक बदलू शकतात — तुमचा बदल घेतला गेला नाही',
        'Once a bill is approved only the main owner can change its price — your change was not taken'),
} as const;

export type BillWord = keyof typeof WORDS;

export function billWord(key: BillWord, language: BillLang): string {
    return WORDS[key][language];
}

/** The stamp's day on the farm's calendar, in his language's month names and digits; nothing when it cannot be read. */
export function stampDay(atUtc: string, language: BillLang): string {
    const d = new Date(atUtc);
    if (Number.isNaN(d.getTime())) return '';
    const locale = language === 'en' ? 'en-IN' : 'mr-IN-u-nu-latn';
    return digitsFor(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: DISPLAY_TIME_ZONE }).format(d), language);
}

/** The farm-calendar day key (yyyy-mm-dd) of an instant. */
const farmDayOf = (d: Date): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: DISPLAY_TIME_ZONE }).format(d);

/**
 * R18 F8 a - when the stamp was given: "आज सकाळी ११:३२" today, "काल सकाळी ११:३२" yesterday (the farm's calendar), else the day
 * itself. The time is the app's one farmer clock (`formatFarmerTime`: the part of the day, then a 12-hour time; English keeps
 * `11:32 AM`), in his language's digits; nothing when the time cannot be read.
 */
export function stampWhen(atUtc: string, language: BillLang, now: Date = new Date()): string {
    const d = new Date(atUtc);
    if (Number.isNaN(d.getTime())) return '';
    const day = farmDayOf(d);
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const near = day === farmDayOf(now) ? 'today' : day === farmDayOf(yesterday) ? 'yesterday' : null;
    if (!near) return stampDay(atUtc, language);
    const time = language === 'mr' ? formatFarmerTime(d) : formatDisplayTime(d);
    return time ? `${billWord(near, language)} ${digitsFor(time, language)}` : billWord(near, language);
}

/**
 * "मंजूर केलं · ‹नाव› · ‹केव्हा›" — or, for a stamp on an older version, "आधीच्या रूपाला मंजूर · ‹नाव› · ‹केव्हा›". Read from the
 * server's record of the bill (`approval`), never from this phone's queue. A name the server did not send is left out (never
 * "unknown"), and so is a time it could not say.
 */
export function stampLine(approval: MoneyApproval, older: boolean, language: BillLang, now: Date = new Date()): string {
    const head = billWord(older ? 'approvedOlder' : 'approved', language);
    return [head, approval.approvedByName, stampWhen(approval.approvedAtUtc, language, now)].filter(Boolean).join(' · ');
}

/**
 * lane BILL-1b — "मालकाने बदलला · ‹दिवस›": the main owner changed this approved bill's price. The day is left out when the
 * phone cannot read it (never a guess); the mark itself is never left out.
 */
export function ownerChangeLine(atUtc: string, language: BillLang): string {
    return [billWord('changedByOwner', language), stampDay(atUtc, language)].filter(Boolean).join(' · ');
}

/** What a parked refusal is said as, by the server's code — never its English sentence in Marathi mode. */
export function refusalLine(errorCode: string | undefined, language: BillLang): string {
    if (errorCode === BILL_VERSION_CONFLICT_CODE) return billWord('changed', language);
    if (errorCode === BILL_PRICE_LOCKED_CODE) return billWord('priceLocked', language);
    if (errorCode === OWN_BILL_REFUSED_CODE) return billWord('ownBillRefused', language);
    if (errorCode && (errorCode.endsWith('Forbidden') || errorCode.endsWith('NotFound'))) return billWord('refused', language);
    return billWord('failed', language);
}
