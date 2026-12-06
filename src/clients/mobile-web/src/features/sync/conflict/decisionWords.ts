/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G60, review fix round 3 (F1, F2) - what he is told about a confirm / doubt / bill approval that did not reach
 * the server: on the "not sent" page and on the screen he said it on. One language at a time. PROPOSED (Marathi / English).
 *
 * A confirmation kept back for an earlier change (`decisionRests.ts`) says what to do FIRST, read from the outbox as it
 * stands now - never just "say it again" while saying it again would only keep it back again. The names in quotes are the
 * "not sent" page's own title and buttons, which are Marathi in both languages (`OfflineConflictPage.tsx`).
 */
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { CHANGE_NOT_TAKEN_CODE, beforeANewDecision, keptBackByItsTapAlone } from '../../../infrastructure/sync/decisionRests';
import type { QueueRowWithFacts } from '../../../infrastructure/sync/queueRowFacts';
import { correctionWords } from '../../logs/components/correction/correctionWords';
import { refusalReasonOf } from '../../logs/components/correction/refusedRevision';

type Lang = 'mr' | 'en';

const WORDS = {
    mr: {
        lookAgainEntry: 'या नोंदीतला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून त्यानंतरची तुमची मंजुरी / शंका पाठवली नाही. नोंद पाहून पुन्हा सांगा.',
        lookAgainBill: 'या खर्चातला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून त्यानंतरची तुमची मंजुरी पाठवली नाही. बिल पाहून पुन्हा मंजूर करा.',
        sendOrDiscard: 'या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "पुन्हा प्रयत्न करा" किंवा "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.',
        discardOnly: 'या नोंदीतला आधीचा बदल सर्व्हरवर गेलेला नाही आणि तो फोनवर अजून दिसतो, म्हणून तुमची मंजुरी / शंका पाठवली नाही. आधी "सिंक न झालेल्या नोंदी" मध्ये त्या बदलावर "काढून टाका" दाबा, मग नोंद पाहून पुन्हा सांगा.',
        copyAwaited: 'या नोंदीतला आधीचा बदल सर्व्हरने घेतला नाही, म्हणून तुमची मंजुरी / शंका पाठवली नाही. सर्व्हरची नोंद अजून फोनवर आलेली नाही. इंटरनेटवर सिंक झाल्यावर नोंद पाहून पुन्हा सांगा.',
        notTaken: 'तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. "सिंक न झालेल्या नोंदी" पाहा.',
        // register G71 (A2) - the other half of the same tap did not go: no earlier change is behind it.
        tapNotTaken: 'तुमची मंजुरी / शंका सर्व्हरवर गेली नाही. नोंद पाहून पुन्हा सांगा.',
    },
    en: {
        lookAgainEntry: 'An earlier change of this entry was not taken by the server, so your approval or doubt after it was not sent. Look at the entry and say it again.',
        lookAgainBill: 'An earlier change of this expense was not taken by the server, so your approval after it was not sent. Look at the bill and approve it again.',
        sendOrDiscard: 'An earlier change of this entry has not reached the server and still shows on this phone, so your approval or doubt was not sent. First open "सिंक न झालेल्या नोंदी" and press "पुन्हा प्रयत्न करा" (try again) or "काढून टाका" (remove) on that change, then look at the entry and say it again.',
        discardOnly: 'An earlier change of this entry has not reached the server and still shows on this phone, so your approval or doubt was not sent. First open "सिंक न झालेल्या नोंदी" and press "काढून टाका" (remove) on that change, then look at the entry and say it again.',
        copyAwaited: 'An earlier change of this entry was not taken by the server, so your approval or doubt was not sent. The server\'s copy has not reached this phone yet. After the phone syncs with internet, look at the entry and say it again.',
        notTaken: 'Your approval or doubt did not reach the server. See "सिंक न झालेल्या नोंदी".',
        tapNotTaken: 'Your approval or doubt did not reach the server. Look at the entry and say it again.',
    },
} as const;

const langOf = (language: string | null | undefined): Lang => (language === 'en' ? 'en' : 'mr');

/** The words of a confirmation kept back for an earlier change (`CHANGE_NOT_TAKEN_CODE`), as things stand now. */
export async function keptBackWords(row: QueueRowWithFacts, language: string | null | undefined): Promise<string> {
    const words = WORDS[langOf(language)];
    const bill = row.mutationType === SyncMutationName.ApproveCostEntry;
    const before = await beforeANewDecision(row);
    switch (before.kind) {
        case 'removedStillShown': return removedStillShownWords(language);
        case 'copyAwaited': return words.copyAwaited;
        case 'sendOrDiscard':
            // A change refused by the rule has no "send again" button on that page.
            return before.changes.every(change => ['recordClosed', 'plotClosed'].includes(refusalReasonOf(change.errorCode)))
                ? words.discardOnly : words.sendOrDiscard;
        default:
            if (bill) return words.lookAgainBill;
            return (await keptBackByItsTapAlone(row)) ? words.tapNotTaken : words.lookAgainEntry;
    }
}

/** The words, on the screen he said it on, for a confirmation of his that ended without reaching the server. */
export async function notSentWords(row: QueueRowWithFacts, language: string | null | undefined): Promise<string> {
    return row.errorCode === CHANGE_NOT_TAKEN_CODE ? keptBackWords(row, language) : WORDS[langOf(language)].notTaken;
}

/** The record says so too (F5): its own screens use these very words (`correctionWords`). */
export const removedStillShownWords = (language: string | null | undefined): string => correctionWords(language).refusedReason.removedStillShown;
