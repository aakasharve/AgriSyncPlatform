/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I28, lane L4b; founder D-3 / D-40 / D-45 / D-46) — every word
 * of the ONE approval path, as Marathi / English twins, one language at a time.
 *
 * Provenance of each line:
 *  - FOUNDER (verbatim, D-40): `explanation`, `empty`, the chip words "मंजुरीसाठी N" / "पाठवणे बाकी N".
 *  - EXISTING (already on the review sheet, kept exactly): `title`, `countLine`, `approve`, `dispute`, `undo`,
 *    `listUnknown*`, the help note, the failure toasts.
 *  - register G71 (A3, A4): what the card and the undo bar say BEFORE anything is sent, and what a bulk मंजूर with some
 *    kept back says. PROPOSED.
 *  - register G27: who decided on a record, as the तपासणी card says it. PROPOSED.
 *  - PROPOSED (new in lane L4b, awaiting the founder's wording review): every English twin, and the Marathi of the
 *    bulk, शंका-reason and "this record changed" lines. Marked `// PROPOSED` below.
 * No "AI" anywhere and no emoji (founder rules).
 */
import type { Language } from '../../i18n/language';
import { parseReviewDetailDate, formatReviewDetail } from '../labour/reviewDetailDate';
import { toMarathiDigits } from '../labour/marathiDate';

/**
 * A count in the reader's own digits: Devanagari in Marathi (the founder's D-1 example "२"; the app's existing
 * `toMarathiDigits`), plain in English.
 */
export function numberIn(n: number, language: Language): string {
    return language === 'mr' ? toMarathiDigits(n) : String(n);
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The work date on a card: आज / काल / "५ नोव्हें." in Marathi (the existing helper), Today / Yesterday / "5 Nov". */
export function workDateIn(detail: string, language: Language, now: Date = new Date()): string {
    if (language === 'mr') return formatReviewDetail(detail, now);
    const parsed = parseReviewDetailDate(detail);
    if (!parsed) return detail;
    const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((startOf(now) - startOf(parsed)) / 86_400_000);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return `${parsed.getDate()} ${EN_MONTHS[parsed.getMonth()]}`;
}

export interface ApprovalWords {
    title: string;
    countLine: (n: number) => string;
    /** FOUNDER D-40 §5 — said once, in the sheet. */
    explanation: string;
    /** FOUNDER D-40 §6 — the empty list; never "सर्व कामे पूर्ण". */
    empty: string;
    listUnknown: string;
    listUnknownTitle: string;
    listUnknownHint: string;
    close: string;
    /** D-244: the act on someone else's record ("मंजूर करा"). */
    approve: string;
    /** D-244: the act on his OWN record - he cross-checks it himself, so it is never "मंजूर" ("पक्कं करा"). */
    confirmOwn: string;
    dispute: string;
    undo: string;
    /** register G71 (A3) - the card's overlay and the 3-second undo bar: nothing has been sent yet. */
    approvingMark: string;
    doubtingMark: string;
    approvingMany: (n: number) => string;
    toastApproved: (onPhone: string) => string;
    toastDisputed: (onPhone: string) => string;
    toastApprovedMany: (onPhone: string) => string;
    failedOne: string;
    failedDispute: string;
    failedMany: (n: number) => string;
    /** register G71 (A4) - a bulk मंजूर: how many did not go (each card says why), and the rest. */
    keptBackMany: (n: number) => string;
    restApproved: (n: number, onPhone: string) => string;
    /**
     * register G71 (fix round 1) - the same lines when the server has NOT taken the decision (it is queued on this phone, nothing
     * sent yet): never "approved". PROPOSED.
     */
    toastApprovedQueued: string;
    toastDisputedQueued: string;
    toastApprovedManyQueued: string;
    restQueued: (n: number) => string;
    peopleUnit: string;
    unknownMark: string;
    helpWhat: string;
    helpAct: string;
    helpWhy: string;
    helpLabel: string;
    // ── bulk (D-40 §4) ──
    select: string;
    selected: string;
    approveSelected: (n: number) => string;
    confirmSelected: (n: number) => string;
    confirmYes: string;
    confirmNo: string;
    lookAlone: string;
    // ── शंका needs a reason (D-40 §3) ──
    reasonPrompt: string;
    reasonPlaceholder: string;
    reasonSpeak: string;
    reasonListening: string;
    reasonNoMic: string;
    reasonSend: string;
    cancel: string;
    // ── the record changed (D-46 §3) ──
    changedTitle: string;
    changedReason: string;
    whatChanged: string;
    factPeople: string;
    factWork: string;
    factPlot: string;
    factCost: string;
    // ── the doors ──
    /** FOUNDER D-40 §2 — the approval signal. */
    approvalChip: (n: number) => string;
    /** लक्ष द्या's approvals row, and the farm-work sheet's name (one place for warnings, founder, 7 Dec 2026). */
    approvalTileTitle: string;
    whatHappened: string;
    /** FOUNDER D-40 §2 — this phone's unsent records only. */
    unsentChip: (n: number) => string;
    jobCardPending: string;
    // ── lane L4b fix round 1 ──
    /**
     * H-2 — the list's only records are his own decisions still on this phone: never "nothing left". Fix round 2
     * (L-d): neutral — a row past the retry cap or held for the plan is not "being sent".
     */
    listSending: string;
    /** M-3 (D-40) — a मंजूर held for the farm's subscription (a plain line; fix round 2, N-2). */
    heldApprovals: string;
    // ── lane IT5 (Task 2b; preview DFES-owner-check-scenario): the card's "औषधं" block and आढावा's check button ──
    productsTitle: string;
    productsToCheck: (n: number) => string;
    productsAllChecked: string;
    /** Said under मंजूर: checking is optional, approval never waits for it (P9). */
    approveWithoutChecking: string;
    /** आढावा's button on a recording, only for those who may check. */
    checkProducts: (n: number) => string;
    productsChecked: string;
    // ── register S10 (4 Dec) ──
    /** A work word that cannot be named in this language: said, never dropped and never shown as the stored code. */
    otherWork: string;
    /** The server could not name the person of a record. */
    unknownPerson: string;
    /** D-149 part 5 - who recorded a record, who approved it, who raised a शंका and why. */
    trailApprovedBy: (name: string) => string;
    trailDoubtBy: (name: string) => string;
    trailRecordedBy: (name: string) => string;
    trailReason: (reason: string) => string;
    /** R18 - the same lines when this phone does not hold the name: by the farm's owner, or with no name at all (never "अज्ञात"). */
    trailApprovedByOwner: string;
    trailApproved: string;
    trailDoubtByOwner: string;
    trailDoubt: string;
    trailRecorded: string;
    // ── register G27 - who decided, on the तपासणी card ──
    trailConfirmedBy: (name: string) => string;
    /** The server cannot, or may not, name him to this reader. */
    anotherPerson: string;
    /** The recorder acted on his own record: it must never read as another person's approval. */
    ownConfirm: string;
    ownDoubt: string;
    /** Said under an act that no longer stands (the record is on this list again). */
    decisionSetAside: string;
    // ── R18 W6.2 / W6.3 (approved titles page, part C: the shorter तपासणी) ──
    /** The list's line under the title. */
    listSub: (n: number) => string;
    /** The opened note's line under the title: "<n> पैकी <i>". */
    noteOf: (i: number, n: number) => string;
    /** The small button in front of today's ticking of several notes. */
    bulkOpen: string;
    /** The one status word on a row. */
    rowStatus: { toApprove: string; changed: string; incomplete: string; notSent: string };
    /** The parts he did not mention, named together in one line. */
    notSaid: (parts: string) => string;
    /** The work part of an opened note, and the people part. */
    partWork: string;
    partPeople: string;
    /** R18 W6.3b - the opened note's money line: the cost he STATED (never an estimate). */
    statedCost: (amount: string) => string;
    /** R18 W6.3b - the recorder's labour role beside his name. */
    role: { mukadam: string; worker: string };
    /** R18 W6.3b - the heading over his own words. */
    saidWhat: (who: string) => string;
    /** R18 F3 - under his words: the way down to what was understood from them. */
    scrollToUnderstood: string;
    /** R18 F3 - the heading of what was understood (the saved screen's own section). */
    understoodTitle: string;
    /** R18 F3 - under that heading: only what he said, his words under each part. */
    understoodSub: (who: string) => string;
}

const MR: ApprovalWords = {
    title: 'तपासणी',
    countLine: (n) => `${numberIn(n, 'mr')} नोंदी — मंजूर करा`, // EXISTING words; Devanagari digits (L4b fix round 1, L-6)
    explanation: 'मंजुरी म्हणजे कामाच्या नोंदीची खात्री. पैसे दिल्याची नोंद वेगळी आहे.',
    empty: 'मंजुरीसाठी नोंदी बाकी नाहीत',
    listUnknown: 'यादी आत्ता दिसत नाही',
    listUnknownTitle: 'तपासायची यादी आत्ता आणता आली नाही',
    listUnknownHint: 'नेट आल्यावर पुन्हा उघडा.',
    close: 'बंद करा',
    approve: 'मंजूर करा', // FOUNDER D-244 (31 Dec): मंजूर where someone else approves
    confirmOwn: 'पक्कं करा', // FOUNDER D-244 (31 Dec): पक्कं करा when he cross-verifies his own
    dispute: 'शंका',
    undo: 'मागे घ्या',
    approvingMark: 'मंजूर करत आहे…', // PROPOSED
    doubtingMark: 'शंका नोंदवत आहे…', // PROPOSED
    approvingMany: (n) => `${numberIn(n, 'mr')} नोंदी मंजूर करत आहे…`, // PROPOSED
    toastApproved: (onPhone) => `मंजूर केलं — ${onPhone}`,
    toastDisputed: (onPhone) => `शंका नोंदवली — ${onPhone}`,
    toastApprovedMany: (onPhone) => `निवडलेल्या नोंदी मंजूर केल्या — ${onPhone}`, // PROPOSED
    failedOne: 'मंजूर करता आलं नाही — पुन्हा प्रयत्न करा',
    failedDispute: 'शंका नोंदवता आली नाही — पुन्हा प्रयत्न करा',
    failedMany: (n) => `${numberIn(n, 'mr')} नोंदी मंजूर करता आल्या नाहीत — पुन्हा प्रयत्न करा`,
    keptBackMany: (n) => (n === 1 // PROPOSED
        ? `${numberIn(n, 'mr')} नोंदीची मंजुरी पाठवली नाही — कारण त्या नोंदीवर लिहिलं आहे`
        : `${numberIn(n, 'mr')} नोंदींची मंजुरी पाठवली नाही — कारण त्या नोंदींवर लिहिलं आहे`),
    restApproved: (n, onPhone) => `बाकी ${numberIn(n, 'mr')} मंजूर — ${onPhone}`, // PROPOSED
    toastApprovedQueued: 'मंजुरी फोनवर ठेवली — अजून पाठवलेली नाही', // PROPOSED
    toastDisputedQueued: 'शंका फोनवर ठेवली — अजून पाठवलेली नाही', // PROPOSED
    toastApprovedManyQueued: 'निवडलेल्या नोंदींची मंजुरी फोनवर ठेवली — अजून पाठवलेली नाही', // PROPOSED
    restQueued: (n) => `${numberIn(n, 'mr')} ${n === 1 ? 'नोंदीची' : 'नोंदींची'} मंजुरी फोनवर ठेवली — अजून पाठवलेली नाही`, // PROPOSED
    peopleUnit: 'जण',
    unknownMark: '—',
    helpWhat: 'रोजच्या नोंदी इथे तुम्ही मंजूर करता — स्वतःच्या किंवा तुमच्या माणसांच्या.',
    helpAct: "बरोबर असेल तर 'मंजूर', काही चुकलं असेल तर 'शंका' — नंतर विचारता येतं.",
    helpWhy: 'चुका आधीच पकडल्या जातात व हिशोब बरोबर राहतो.',
    helpLabel: 'तपासणी म्हणजे काय?',
    select: 'निवडा', // PROPOSED
    selected: 'निवडली', // PROPOSED
    approveSelected: (n) => `निवडलेल्या ${numberIn(n, 'mr')} नोंदी मंजूर करा`, // PROPOSED
    confirmSelected: (n) => `${numberIn(n, 'mr')} नोंदी मंजूर करायच्या?`, // PROPOSED
    confirmYes: 'हो, मंजूर करा', // PROPOSED
    confirmNo: 'नाही', // PROPOSED
    lookAlone: 'हिचा तपशील अपूर्ण आहे — एक-एक पाहून मंजूर करा', // PROPOSED
    reasonPrompt: 'शंका कशाबद्दल आहे? बोलून किंवा लिहून सांगा.', // PROPOSED
    reasonPlaceholder: 'उदा. मजूर ५ नव्हते, ४ होते', // PROPOSED
    reasonSpeak: 'बोलून सांगा', // PROPOSED
    reasonListening: 'ऐकत आहे…', // PROPOSED
    reasonNoMic: 'बोलणं ऐकता आलं नाही — लिहून सांगा', // PROPOSED
    reasonSend: 'शंका नोंदवा', // PROPOSED
    cancel: 'रद्द करा', // PROPOSED
    changedTitle: 'ही नोंद बदलली आहे', // PROPOSED
    changedReason: 'तुम्ही पाहिल्यानंतर ही नोंद दुरुस्त झाली, म्हणून तुमची मंजुरी जुन्या नोंदीवर लागली नाही. नवीन नोंद खाली आहे — पाहून मंजूर करा.', // PROPOSED
    whatChanged: 'काय बदललं:', // PROPOSED
    factPeople: 'माणसं', // PROPOSED
    factWork: 'काम', // PROPOSED
    factPlot: 'प्लॉट', // PROPOSED
    factCost: 'खर्च', // PROPOSED
    approvalChip: (n) => `मंजुरीसाठी ${numberIn(n, 'mr')}`,
    approvalTileTitle: 'मंजुरी बाकी',
    whatHappened: 'शेतात काय चाललं',
    unsentChip: (n) => `पाठवणे बाकी ${numberIn(n, 'mr')}`,
    jobCardPending: 'मंजुरी बाकी — पाहा', // PROPOSED
    listSending: 'तुमचे निर्णय या फोनवर आहेत', // PROPOSED
    heldApprovals: 'मंजुरीसाठी सदस्यता सुरू असावी लागते', // PROPOSED
    // The founder-approved preview's own words (DFES-owner-check-scenario, phone 2 and 3).
    productsTitle: 'औषधं',
    productsToCheck: (n) => `${numberIn(n, 'mr')} तपासायची · ऐच्छिक`,
    productsAllChecked: 'सगळी तपासली',
    approveWithoutChecking: 'औषधं न तपासता मंजूर केलं तरी चालेल.',
    checkProducts: (n) => `औषधं तपासा (${numberIn(n, 'mr')})`,
    productsChecked: 'औषधं तपासली',
    otherWork: 'इतर काम', // PROPOSED
    unknownPerson: 'अज्ञात', // the app's existing word (result screen)
    trailApprovedBy: (name) => `मंजूर केलं: ${name}`, // PROPOSED
    trailDoubtBy: (name) => `शंका नोंदवली: ${name}`, // PROPOSED
    trailRecordedBy: (name) => `नोंद केली: ${name}`, // PROPOSED
    trailReason: (reason) => `कारण: ${reason}`, // PROPOSED
    trailApprovedByOwner: 'मालकाने मंजूर केलं', // R18 - the founder's words (31 Dec)
    trailApproved: 'मंजूर केलं', // R18 - the approved line without a name
    trailDoubtByOwner: 'मालकाने शंका नोंदवली', // PROPOSED (Marathi) - R18
    trailDoubt: 'शंका नोंदवली', // PROPOSED (Marathi) - R18
    trailRecorded: 'नोंद केली', // PROPOSED (Marathi) - R18
    trailConfirmedBy: (name) => `पक्कं केलं: ${name}`, // PROPOSED
    anotherPerson: 'दुसरी व्यक्ती', // PROPOSED
    ownConfirm: 'नोंद करणाऱ्याने स्वतः पक्की केली — ही दुसऱ्याची मंजुरी नाही', // PROPOSED
    ownDoubt: 'नोंद करणाऱ्याने स्वतः शंका नोंदवली', // PROPOSED
    decisionSetAside: 'त्यानंतर ही नोंद पुन्हा तपासणीत आली', // PROPOSED
    listSub: (n) => `${numberIn(n, 'mr')} नोंदी मंजूर करायच्या`, // APPROVED R18 titles part C
    noteOf: (i, n) => `${numberIn(n, 'mr')} पैकी ${numberIn(i, 'mr')}`, // APPROVED R18 titles part C
    bulkOpen: 'अनेक एकदम मंजूर करा', // APPROVED R18 titles part C
    rowStatus: { toApprove: 'मंजूर करायची', changed: 'बदलली', incomplete: 'अपूर्ण', notSent: 'पाठवणे बाकी' }, // APPROVED R18 titles part C
    notSaid: (parts) => `सांगितलं नाही: ${parts}`, // APPROVED R18 titles part C
    partWork: 'काम', // REUSED (factWork)
    partPeople: 'मजूर', // APPROVED R18 picture 5 (the part's name)
    statedCost: (amount) => `सांगितलेला खर्च ${amount}`, // R18 W6.3b: the picture's line, said truthfully (the amount is stated, not an estimate)
    role: { mukadam: 'मुकादम', worker: 'कामगार' }, // APPROVED R18 picture 5 (मुकादम); कामगार = the labour section's own word
    saidWhat: (who) => `${who}ने काय सांगितलं`, // APPROVED R18 picture 5
    scrollToUnderstood: 'खाली सरका: यातून काय समजलं ↓', // FOUNDER R18 F3
    understoodTitle: 'यातून काय समजलं', // FOUNDER R18 F3 (the saved screen's heading)
    understoodSub: (who) => `${who}ने जे सांगितलं तेच. त्याचे शब्द प्रत्येक भागाखाली.`, // FOUNDER R18 F3
};

const EN: ApprovalWords = {
    title: 'Review', // PROPOSED
    countLine: (n) => `${n} records — approve`, // PROPOSED
    explanation: 'Approval confirms the work record. A record of payment is separate.', // PROPOSED
    empty: 'No records waiting for approval', // PROPOSED
    listUnknown: 'The list cannot be seen right now', // PROPOSED
    listUnknownTitle: 'Could not fetch the list to review', // PROPOSED
    listUnknownHint: 'Open it again when you have internet.', // PROPOSED
    close: 'Close', // PROPOSED
    approve: 'Approve', // PROPOSED
    confirmOwn: 'Confirm', // PROPOSED (English twin of D-244)
    dispute: 'Doubt', // PROPOSED
    undo: 'Undo', // PROPOSED
    approvingMark: 'Approving…', // PROPOSED
    doubtingMark: 'Noting the doubt…', // PROPOSED
    approvingMany: (n) => `Approving ${n} records…`, // PROPOSED
    toastApproved: (onPhone) => `Approved — ${onPhone}`, // PROPOSED
    toastDisputed: (onPhone) => `Doubt noted — ${onPhone}`, // PROPOSED
    toastApprovedMany: (onPhone) => `Selected records approved — ${onPhone}`, // PROPOSED
    failedOne: 'Could not approve — try again', // PROPOSED
    failedDispute: 'Could not note the doubt — try again', // PROPOSED
    failedMany: (n) => `${n} records could not be approved — try again`, // PROPOSED
    keptBackMany: (n) => (n === 1 // PROPOSED
        ? '1 approval was not sent — the reason is on that record'
        : `${n} approvals were not sent — the reason is on those records`),
    restApproved: (n, onPhone) => `${n} approved — ${onPhone}`, // PROPOSED
    toastApprovedQueued: 'Approval kept on this phone — not sent yet', // PROPOSED
    toastDisputedQueued: 'Doubt kept on this phone — not sent yet', // PROPOSED
    toastApprovedManyQueued: 'Approval of the selected records kept on this phone — not sent yet', // PROPOSED
    restQueued: (n) => `${n} ${n === 1 ? 'approval' : 'approvals'} kept on this phone — not sent yet`, // PROPOSED
    peopleUnit: 'people', // PROPOSED
    unknownMark: '—',
    helpWhat: 'You approve daily records here — your own or your people’s.', // PROPOSED
    helpAct: "If it is right, 'Approve'; if something is wrong, 'Doubt' — it can be asked about later.", // PROPOSED
    helpWhy: 'Mistakes are caught early and the accounts stay right.', // PROPOSED
    helpLabel: 'What is review?', // PROPOSED
    select: 'Select', // PROPOSED
    selected: 'Selected', // PROPOSED
    approveSelected: (n) => `Approve ${n} selected records`, // PROPOSED
    confirmSelected: (n) => `Approve ${n} records?`, // PROPOSED
    confirmYes: 'Yes, approve', // PROPOSED
    confirmNo: 'No', // PROPOSED
    lookAlone: 'Details are incomplete — look at this one on its own', // PROPOSED
    reasonPrompt: 'What is the doubt about? Say it or write it.', // PROPOSED
    reasonPlaceholder: 'e.g. there were 4 workers, not 5', // PROPOSED
    reasonSpeak: 'Speak', // PROPOSED
    reasonListening: 'Listening…', // PROPOSED
    reasonNoMic: 'Could not hear it — please write it', // PROPOSED
    reasonSend: 'Note the doubt', // PROPOSED
    cancel: 'Cancel', // PROPOSED
    changedTitle: 'This record has changed', // PROPOSED
    changedReason: 'It was corrected after you saw it, so your approval was not applied to the old version. The new version is below — look and approve.', // PROPOSED
    whatChanged: 'What changed:', // PROPOSED
    factPeople: 'People', // PROPOSED
    factWork: 'Work', // PROPOSED
    factPlot: 'Plot', // PROPOSED
    factCost: 'Cost', // PROPOSED
    approvalChip: (n) => `For approval ${n}`, // PROPOSED
    approvalTileTitle: 'To approve', // PROPOSED
    whatHappened: 'On the farm', // PROPOSED
    unsentChip: (n) => `Not sent yet ${n}`, // PROPOSED
    jobCardPending: 'Approval pending — look', // PROPOSED
    listSending: 'Your decisions are on this phone', // PROPOSED
    heldApprovals: 'Approvals need an active subscription', // PROPOSED
    productsTitle: 'Products', // PROPOSED
    productsToCheck: (n) => `${n} to check · optional`, // PROPOSED
    productsAllChecked: 'All checked', // PROPOSED
    approveWithoutChecking: 'You can approve without checking the products.', // PROPOSED
    checkProducts: (n) => `Check products (${n})`, // PROPOSED
    productsChecked: 'Products checked', // PROPOSED
    otherWork: 'Other work', // PROPOSED
    unknownPerson: 'Unknown', // the app's existing word (result screen)
    trailApprovedBy: (name) => `Approved by: ${name}`, // PROPOSED
    trailDoubtBy: (name) => `Doubt raised by: ${name}`, // PROPOSED
    trailRecordedBy: (name) => `Recorded by: ${name}`, // PROPOSED
    trailReason: (reason) => `Reason: ${reason}`, // PROPOSED
    trailApprovedByOwner: 'Approved by the owner', // PROPOSED (English) - R18
    trailApproved: 'Approved', // PROPOSED (English) - R18
    trailDoubtByOwner: 'Doubt raised by the owner', // PROPOSED (English) - R18
    trailDoubt: 'Doubt raised', // PROPOSED (English) - R18
    trailRecorded: 'Recorded', // PROPOSED (English) - R18
    trailConfirmedBy: (name) => `Confirmed by: ${name}`, // PROPOSED
    anotherPerson: 'another person', // PROPOSED
    ownConfirm: 'Confirmed by the person who recorded it — this is not another person’s approval', // PROPOSED
    ownDoubt: 'The person who recorded it raised a doubt', // PROPOSED
    decisionSetAside: 'The record came back for review after this', // PROPOSED
    listSub: (n) => `${numberIn(n, 'en')} records to approve`, // PROPOSED
    noteOf: (i, n) => `${numberIn(i, 'en')} of ${numberIn(n, 'en')}`, // PROPOSED
    bulkOpen: 'Approve several at once', // PROPOSED
    rowStatus: { toApprove: 'To approve', changed: 'Changed', incomplete: 'Incomplete', notSent: 'Not sent yet' }, // PROPOSED
    notSaid: (parts) => `Not said: ${parts}`, // PROPOSED
    partWork: 'Work', // PROPOSED
    partPeople: 'Workers', // PROPOSED
    statedCost: (amount) => `Stated cost ${amount}`, // PROPOSED
    role: { mukadam: 'Mukadam', worker: 'Worker' }, // PROPOSED
    saidWhat: (who) => `What ${who} said`, // PROPOSED
    scrollToUnderstood: 'Scroll down: what was understood ↓', // PROPOSED (English)
    understoodTitle: 'What was understood', // PROPOSED (English)
    understoodSub: (who) => `Only what ${who} said. His words under each part.`, // PROPOSED (English)
};

export function approvalWords(language: Language | null | undefined): ApprovalWords {
    return language === 'en' ? EN : MR;
}

/**
 * spec: r18-build-plan-2026-12-31 (founder D-244, 31 Dec): "keep मंजूर where it's approved by someone else and keep the word पक्कं करा when
 * it's being cross verified by himself". The short words of the act (the card's mark, the undo bar, the toast) on HIS OWN records say
 * पक्कं; someone else's keep मंजूर. Which records are his is `useOwnEntries` (features/approval/ownEntry.ts). Words only: what is sent
 * (the same VerifyLog states) never changes with them.
 */
const MR_OWN: Partial<ApprovalWords> = {
    approvingMark: 'पक्कं करत आहे…', // PROPOSED (D-244)
    approvingMany: (n) => `${numberIn(n, 'mr')} नोंदी पक्क्या करत आहे…`, // PROPOSED (D-244)
    toastApproved: (onPhone) => `पक्कं केलं — ${onPhone}`, // PROPOSED (D-244)
    toastApprovedMany: (onPhone) => `निवडलेल्या नोंदी पक्क्या केल्या — ${onPhone}`, // PROPOSED (D-244)
    failedOne: 'पक्कं करता आलं नाही — पुन्हा प्रयत्न करा', // PROPOSED (D-244)
    failedMany: (n) => `${numberIn(n, 'mr')} नोंदी पक्क्या करता आल्या नाहीत — पुन्हा प्रयत्न करा`, // PROPOSED (D-244)
    restApproved: (n, onPhone) => `बाकी ${numberIn(n, 'mr')} पक्क्या — ${onPhone}`, // PROPOSED (D-244)
    toastApprovedQueued: 'पक्कं केलेलं फोनवर ठेवलं — अजून पाठवलेलं नाही', // PROPOSED (D-244)
    toastApprovedManyQueued: 'पक्क्या केलेल्या नोंदी फोनवर ठेवल्या — अजून पाठवलेल्या नाहीत', // PROPOSED (D-244)
};
const EN_OWN: Partial<ApprovalWords> = {
    approvingMark: 'Confirming…', // PROPOSED (D-244)
    approvingMany: (n) => `Confirming ${n} records…`, // PROPOSED (D-244)
    toastApproved: (onPhone) => `Confirmed — ${onPhone}`, // PROPOSED (D-244)
    toastApprovedMany: (onPhone) => `Selected records confirmed — ${onPhone}`, // PROPOSED (D-244)
    failedOne: 'Could not confirm — try again', // PROPOSED (D-244)
    failedMany: (n) => `${n} records could not be confirmed — try again`, // PROPOSED (D-244)
    restApproved: (n, onPhone) => `${n} confirmed — ${onPhone}`, // PROPOSED (D-244)
    toastApprovedQueued: 'Confirmation kept on this phone — not sent yet', // PROPOSED (D-244)
    toastApprovedManyQueued: 'Confirmations kept on this phone — not sent yet', // PROPOSED (D-244)
};
const MR_OWN_WORDS: ApprovalWords = { ...MR, ...MR_OWN };
const EN_OWN_WORDS: ApprovalWords = { ...EN, ...EN_OWN };

/** The words of the act for records that are all HIS OWN (`own` true): पक्कं; otherwise the same words as `approvalWords` (मंजूर). */
export function approvalActWords(language: Language | null | undefined, own: boolean): ApprovalWords {
    if (!own) return approvalWords(language);
    return language === 'en' ? EN_OWN_WORDS : MR_OWN_WORDS;
}
