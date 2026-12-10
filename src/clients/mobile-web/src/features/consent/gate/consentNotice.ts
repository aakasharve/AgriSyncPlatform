// spec: dfes-companion-2026-07-11 (wave-4.1)
//
// THE NOTICE. Everything the farmer is shown on the first-open consent gate lives in
// this one module, in both languages, as data.
//
// Why one module and not `translations.ts`: wave-4.2 has to store a cryptographic hash
// of the EXACT notice that was displayed, so that years later a stored consent can be
// tied to the words that earned it. A hash is only worth something if the thing hashed
// is the thing rendered — which means the notice must be a single addressable document
// with a single canonical serialisation (`canonicalNoticeText` below), not a scattering
// of translation keys that a later edit can drift away from. `translations.ts` carries
// the screen CHROME only (the language switcher, the failure notice); nothing in the
// chrome makes a legal statement.
//
// ── COMPRESSION PASS, founder direction 2026-08-17 ──────────────────────────────────
// The founder read the previous notice and said: "very little text that meant all of
// this... no one reads it but it's our duty to display all this and make it clear."
// So this revision cuts LENGTH, never DISCLOSURES. Every purpose category, every
// "we will not do" line and every right survives; each is now one line instead of a
// paragraph, and the five purpose cards no longer hide half their content behind an
// expander — a disclosure that needs a tap to appear is a disclosure a farmer can miss.
// `data` and `purpose` stay two fields on purpose: the DPDP Rules ask for an ITEMISED
// description of the personal data alongside the purpose of each use, so the itemisation
// has to remain its own addressable, hashable thing even though it renders on one line.
//
// ── PLAIN-DOCUMENT PASS, founder direction 2026-08-17 (second) ──────────────────────
// "remove office details and other details such as CIN Number and all — that's not
// needed for public facing app". So the REGISTERED OFFICE and the CIN come off the
// gate. They are not deleted — they stay on `DATA_FIDUCIARY` below, unrendered, and
// they are OWED to the full privacy notice the gate links to.
//
// Because they are no longer on screen they are also no longer in
// `canonicalNoticeText`. That is not an oversight: the hash is only worth something if
// it covers exactly what the farmer was shown, so a fact that left the screen must
// leave the serialisation in the same commit, and the version must move with it.
//
// What did NOT come off, and may not: the company's LEGAL NAME and a CONTACT. A notice
// that will not say who is processing the data, or how to reach them, is not a consent
// notice — it is a splash screen. Every purpose category, every "we will not do" line,
// every right and the withdrawal consequence also stay in full.
//
// ── THE THREE NAMES ─────────────────────────────────────────────────────────────────
// `brandLine` is the one sentence that untangles them, because nothing else on the
// screen does: श्रम सफल / Shram Safal is the product the farmer holds, AgriSync is the
// platform it runs on, and Agriryot Value Enterprises Private Limited is the company
// behind both. The company name is carried in Latin script in BOTH languages — it is a
// registered legal name, and transliterating a registered name is inventing one.
// Tailwind's `font-sans` stack resolves a mixed line per glyph (Latin → DM Sans,
// Devanagari → Noto Sans Devanagari), so that line reads correctly in Marathi.
//
// ── COPY REVIEW STATUS ──────────────────────────────────────────────────────────────
// This copy is derived from the founder's own words
// (docs/superpowers/specs/2026-08-16-consent-gate-founder-copy.md) and has NOT been
// reviewed by counsel. That status is tracked in the private review records; it is
// deliberately not stamped into the shipped text, because a notice that is hard to read
// is a worse consent notice, not a safer one. Nothing in this file is a claim of legal
// validity or compliance.
//
// 🛑 WHAT IS STILL UNKNOWN IS OMITTED, NOT PLACEHELD. The data fiduciary's legal name
// and contact are real and appear on screen verbatim. Omission is honest; a visible
// "[not yet filled in]" is a screen telling him his consent is provisional. No wording
// here or anywhere else may claim DPDP compliance.
//
// Three of the five things this note used to call unsettled were settled on 2026-08-17
// and now live in `public/legal/privacy_{mr,en}.md`: the RETENTION PERIODS (§6, sourced
// from `domain/privacy/RetentionPolicy.ts`), the PROCESSOR LIST with the leg outside
// India (§4, §5), and the UNDER-18 RULE (Terms §2). They are deliberately NOT repeated on
// this screen — the founder's compression pass asked for the shortest notice that still
// discloses everything, and a farmer who wants the detail has a document to open. Two
// remain genuinely unsettled and stay omitted: a grievance phone number and a named DPO.
//
// ── THE TICK, founder decision 2026-10-25 (second) ─────────────────────────────────
// "put the link and only tick mark while logging in." The full-screen gate is gone. The
// farmer now meets ONE tick on the screen where he types his phone number; `tick.link` is
// the tappable part of its label and opens this whole notice in an in-app sheet
// (`ConsentNoticeSheet.tsx`), with the Terms and the Privacy Notice one tap further in
// (`features/legal/LegalDocumentView.tsx`, reading the bundled `/legal/{doc}_{lang}.md`).
// That viewer is the debt this note used to carry: the gate's old hrefs pointed at
// `/legal/terms` and `/legal/privacy`, which did not exist, and a hard `<a href>` would
// have unloaded the page mid-consent. Nothing here navigates any more.
//
// Founder decision 13 scopes the word for "record" (n-o-n-d) to Sathi's own surface. ONE
// exception, and it is the founder's own: his D-36 sentence (2026-10-27, given verbatim for
// this notice) says "...आवाजाच्या नोंदी..." and is used exactly as he wrote it. The later,
// specific ruling is followed; the overlap is parked for him in the L5 report. The only other use
// is the CTO-approved AI-service sentence (`AI_SERVICE_MR`, 28 Nov: "...व नोंद तयार करते."), used
// exactly as approved and parked for the founder beside D-36. Nothing else in the copy uses the word.

import {
    CORE_DATA_CATEGORY_CODES,
    CORE_PURPOSE_CODES,
    type CoreDataCategoryCode,
    type CorePurposeCode,
} from '../../../domain/consent/CoreConsentScope';
import { OFF_CONSEQUENCE_EN, OFF_CONSEQUENCE_MR, PROOF_KEPT_EN, PROOF_KEPT_MR } from '../../../i18n/voiceSwitchWords';

/**
 * Versions carried onto BOTH legal records. Bump the notice version on any change to
 * the text below; bump the policy/terms versions when those documents change. They are
 * separate on purpose — the notice can be reworded without the Terms changing, and a
 * record has to be able to say which of the three moved.
 *
 * `notice-2026-08-17.2` — the plain-document pass. The CIN and the registered office
 * left both the screen and the canonical text, so the words a farmer accepts are
 * materially different from `notice-2026-08-17.1`; anyone who accepted that text must
 * NOT be recorded as having accepted this one.
 *
 * `notice-2026-08-17.3` — the DECLINE pass. The screen now states, in the farmer's own
 * language, what happens if he does not agree. That is a material statement about the
 * consequence of refusing consent, so it is displayed, serialised and versioned like
 * every other statement here. A notice whose only affordance was "yes" was describing a
 * choice it did not offer.
 *
 * `notice-2026-08-17.4` — the BOARD-COMPLAINT pass. DPDP Act 2023 §5(1) requires the
 * notice to inform the Data Principal of three things; this notice carried two. It
 * described the personal data and the purposes, and it described how to exercise his
 * rights — but not §5(1)(c), THE MANNER OF MAKING A COMPLAINT TO THE DATA PROTECTION
 * BOARD OF INDIA. `rights.boardComplaint` adds it.
 *
 * The bump is not optional book-keeping. The words a farmer accepts are now materially
 * different, and a farmer who accepted `.3` was never told he could go to the Board.
 * Recording him against `.4` would assert he was shown a disclosure he never saw — the
 * exact failure the hash and the version exist to prevent.
 *
 * `notice-2026-08-17.5` — the ONE-PROMISE pass, and the first version whose Terms and
 * privacy strings name documents that exist. Two things moved together:
 *
 *   1. The Marathi and English notices were making DIFFERENT promises about the same
 *      voice. Marathi `willNotDo.items[2]` said we will never train AI models on it;
 *      English said we will not "without separate permission". `canonicalNoticeText`
 *      hashes each language separately, so the ledger was accumulating two materially
 *      different, separately enforceable commitments under one version — and virtually
 *      every pilot farmer reads the Marathi one. English is aligned UP to the Marathi
 *      absolute rather than the Marathi weakened down: the strict promise is the one the
 *      people who matter were actually shown, and it is also true of the code — there is
 *      no surface anywhere in the app through which a farmer could grant voice-training
 *      consent, `UserConsentState.VerbatimTrainingCorpus` is reachable by no endpoint and
 *      no UI, and both background jobs that could ever build a training set default off
 *      and are enabled in no environment.
 *   2. `TERMS_VERSION` and `PRIVACY_POLICY_VERSION` moved to `-2026-08-17.1`, the versions
 *      the newly-authored `public/legal/{terms,privacy}_{mr,en}.md` declare. They
 *      previously read `-2026-08-16.1`, which named nothing at all: every acceptance was
 *      writing, into an append-only ledger, that the farmer accepted two documents that
 *      had never been written. Those rows cannot be corrected afterwards, which is why
 *      this could not wait for the pilot to start.
 *
 * Both strings are inside `canonicalNoticeText`, so either one moving is a material
 * change to the hashed notice and the notice version has to move with it.
 *
 * `notice-2026-10-13.1` - the CLAIMS-MATCH-CODE pass. The words on this screen did not
 * change; the Privacy Notice it links to did, so `PRIVACY_POLICY_VERSION` moved to
 * `privacy-2026-10-13.1` and the version inside `canonicalNoticeText` moved with it.
 * Two statements in the previous Privacy Notice were not true of the code: that a voice
 * recording is deleted from the phone 30 days after it is made (the sweep has been a
 * no-op since founder ruling D9), and that the app encrypts it on the phone before
 * storage (the live writer stores the audio unsealed). A farmer who accepted
 * `notice-2026-08-17.5` was shown those two statements, so he is NOT recorded as having
 * accepted this version: the gate shows again once, and his earlier ledger rows stay
 * exactly as written.
 *
 * `notice-2026-10-13.2` - the FINAL pass of the same unreleased candidate: the gate's
 * own words now stop short of what the code cannot back. `.1` was never released, but a
 * build carrying it exists, so `.2` is used instead of re-using `.1` for different text:
 * one version string must name exactly one text. Removed: "stays under your control";
 * "trusted" and "only for that assigned purpose" about processors (no signed DPAs, their
 * terms unverified); the unqualified "we will not train AI" (now "we ourselves");
 * "access, correct or download" and "nominate" as if each were an in-app action (the
 * rights are now requests, also reachable by email). The Privacy Notice carries the same
 * two corrections, so `PRIVACY_POLICY_VERSION` is `privacy-2026-10-13.2` (also never
 * released at `.1`). `TERMS_VERSION` and `RETENTION_POLICY_VERSION` are unchanged: neither
 * document changed in this pass.
 *
 * `notice-2026-10-25.1` - the TICK pass (founder decision 2026-10-25, second). Consent is
 * one tick on the phone-number screen instead of a full-screen gate, so the words that
 * carry the acceptance changed: the 18+ checkbox, the "Agree and Continue" button and the
 * "I do not agree" button are gone, and `tick` (one sentence: read, agree, 18 or older)
 * replaces all three. `acceptanceMeaning` now explains what the TICK does, and
 * `ctaDisabledHint` now carries what refusing costs him. Every other statement is word for
 * word what `.2` said. Both documents moved with it, because both described the old
 * screen: the Terms (§1, §2) said he accepts by choosing "Agree and Continue" on the first
 * screen, and the Privacy Notice (§2, §2a, §9) spoke of the "first-open" notice that
 * "showed" him its contents. They now describe the tick, so `terms-2026-10-25.1` and
 * `privacy-2026-10-25.1`. Retention is unchanged.
 *
 * `notice-2026-10-30.1` - the IMPROVEMENT-PERMISSION pass (founder D-36, option 2, and D-13).
 * MATERIAL: the absolute promise "we ourselves will not use your voice to train AI models" is
 * replaced by the founder's sentence - voice recordings are not used to improve ShramSafal's
 * understanding WITHOUT YOUR SEPARATE PERMISSION - and that separate, optional, default-OFF
 * permission now exists ("माझ्या अनुभवातून श्रमसफल अधिक सक्षम होऊ द्या", stored on the server
 * with its own words version). The tick sentence is the founder's D-13 wording. The Privacy
 * Notice moved with it (§3 and §7 described the old absolute promise), so
 * `privacy-2026-10-30.1`. A farmer who accepted `.25.1` is asked ONCE, on the phone
 * (`features/consent/reask`); the server never refuses him for the older acceptance.
 *
 * `notice-2026-11-02.1` - the ERASURE-WAIT pass (founder D-71, 2026-11-02: "option 2 not 7 days but
 * 30 days"; lane F99 fix pass 1, item 11): the Privacy Notice (§6 note 3, §8) and the Terms (§8) said
 * that an erasure request waits 30 days and can be cancelled until then. Never released.
 *
 * `notice-2026-11-02.2` - the same change, made MATERIAL (orchestrator call, lane F99 fix pass 2,
 * overruling the builder's "not material": what happens to a person's data after he asks to erase it
 * is a term of its use). So this screen says it too: the erasure line under "तुमचे हक्क" names the 30
 * days and the cancel, and the Marathi "where" names the in-app place "गोपनीयता व संमती". The Marathi
 * documents use one erasing verb, "मिटवणे", as the app does. `privacy-2026-11-02.2` and
 * `terms-2026-11-02.2`. `.1` was never released, but a build carrying it exists, so `.2` names the new
 * text. Everyone signed in is asked ONCE (`features/consent/reask`); until he ticks, the phone keeps
 * no new raw voice recording (`assertCoreConsentForVoiceStorage`). The server never refuses him for
 * the older acceptance (P11).
 *
 * `notice-2026-11-06.1` - lane OPS-1, two changes in ONE version:
 *   (a) F49 / F99 L-5, the WHERE-TO-GO correction: the English notice, Privacy Notice (§7, §8) and Terms (§8) sent a
 *       farmer to "Settings → Data & Privacy", a place the app does not have; they now name "Privacy and consent"
 *       (in the app: "गोपनीयता व संमती"). On its own that is NOT material (only an address).
 *   (b) founder D-50 (2026-11-06, choice 2): every recording's evidence copy is ALWAYS kept as proof; the switch is
 *       renamed "मूळ आवाज ऐकू देणे" / "Allow playback of my original voice" and decides only whether the original voice
 *       can be played back; turning it OFF stops playback and never deletes. Nothing stored changes - but what a
 *       person is told happens to his voice does, so this is MATERIAL (orchestrator call, F99 fix-pass-2 rules).
 * Because (b) is material, the accepted list stands alone again: `notice-2026-11-02.2` and older are asked ONCE
 * (the one-time notice sheet). `notice-2026-11-05.1` was never released.
 *
 * `notice-2026-11-28.1` - the AI-SERVICE pass (spec plr-d10-schedule-mechanism-pilot-2026-11-22; CTO-approved Marathi, 28 Nov;
 * the founder may change it). The processors line said "speech processing" but never that an AI service reads his words and his
 * bill photos and writes the record, or that it may run on servers outside India - and the speech service's terms require users
 * to be told that AI is involved. `AI_SERVICE_MR` / `AI_SERVICE_EN` now lead the processors line in BOTH editions (this one and
 * the permissions page, `PAGE_NOTICE_VERSION` `notice-2026-11-28.2`); every other category stays word for word. MATERIAL (a new
 * statement about who reads his data and where), so the accepted list holds the two new versions only: `notice-2026-11-06.1` and
 * the page's `notice-2026-11-27.1` are asked ONCE (the one-time sheet shows this line). No company is named. The Privacy Notice
 * already names the processors and the leg outside India (§4, §5), so `PRIVACY_POLICY_VERSION` and `TERMS_VERSION` do not move.
 *
 * `notice-2026-12-07.1` - the NAMED-COMPANIES pass (founder, 7 Dec 2026: OpenAI joins as the first reader of the words and of bill
 * photos; "mention all providers"). The processors text now names every outside company, one per line, with what each gets and
 * where it works; it replaces both the "an AI service" sentence and the list of categories. MATERIAL (a new company, and who
 * reads his data), so the accepted list holds the two new versions only and everyone is asked ONCE. The server sends nothing to
 * OpenAI for a person whose accepted notice does not name it (`CurrentConsentWording.NamesOpenAi`): add new versions THERE too.
 * The Privacy Notice moved with it (§4, §5: OpenAI added; the claim that Google receives the recording removed, because no code
 * path does that; the phone's own speech typing added), so `privacy-2026-12-07.1`. Terms unchanged.
 *
 * `notice-2026-12-07.3` (legal re-check, same day) - the withdrawal sentence now says that some information and voice
 * recordings may still be kept (it had said "where the law requires it"). The Privacy Notice (§2, §9) and the Terms
 * (§1, §2) stop speaking of a ticked box a new person never sees. Material: a line in `reask/noticeChanges.ts`.
 *
 * `notice-2026-12-07.5` (founder, same night: "change the model for prayog sathi as well") - OpenAI answers first in
 * Prayog Sathi, Gemini if it cannot. Material. The server sends Prayog Sathi to OpenAI only for a person who accepted
 * this edition or a later one (`CurrentConsentWording.NamesOpenAiForSathi`): add new versions THERE too.
 */
export const NOTICE_VERSION = 'notice-2026-12-07.5';
export const PRIVACY_POLICY_VERSION = 'privacy-2026-12-07.3';
export const TERMS_VERSION = 'terms-2026-12-07.1';

/**
 * Founder D-13: "Ask again only when data use or terms materially change. Spelling, formatting
 * or clearer wording alone should not trigger another tick."
 *
 * `NOTICE_VERSION` still moves with EVERY change to the words (the hash and the ledger must
 * name exactly the text that was shown). This list says which accepted versions still cover
 * the terms in force, so nobody is re-asked for a typo: a NON-material rewording adds its new
 * version here and keeps the old ones; a MATERIAL change replaces the list with the new
 * version alone. `notice-2026-11-02.2` (the 30-day erasure wait, D-71) is material, so it stood
 * alone: an acceptance of `notice-2026-10-30.1` or older is asked once more. `notice-2026-11-06.1` (D-50, the
 * evidence copy is always kept / the switch renamed) is material too, so it stands alone: `.11-02.2` is asked once.
 * `notice-2026-11-28.1` (the AI-service line) is material: both editions moved together, and `.11-06.1` and the page's
 * `.11-27.1` are asked once.
 * `notice-2026-12-07.1` (every company named) is material: the two new editions stand alone, everything earlier is asked once.
 */
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A) - the notice as the ONE long permissions
 * and privacy page shows it before the OTP (`features/consent/permissionsPage`). Its own text
 * (`canonicalPermissionsPageText`) and therefore its own version; the tick edition above stays the text of the
 * one-time notice sheet. Not material against `NOTICE_VERSION`: the purposes, the data, the rights and the "will not
 * do" promises are the same statements, only laid out as one page, with the phone permissions and who-sees-what added
 * as plain disclosure. So BOTH editions count as an acceptance in force, and nobody already signed in is re-asked for
 * it. LEGAL CHECK NEEDED before release (the page, and its two optional switches ON by default).
 *
 * `notice-2026-11-28.2` - the page's text with the AI-service line (see `notice-2026-11-28.1` above): the page reads the
 * processors line from this notice, so it moved in the same commit. `.2`, not `.1`, because one version string names exactly
 * one text and `.1` is the tick edition's. `notice-2026-11-27.1` no longer counts: he is asked once.
 */
/*
 * `notice-2026-11-30.1` - FIS R1 (D-207): the page gained a third optional switch, a reminder on the phone on observation
 * days, ON by default like the other two. A page EDITION, NOT material: no purpose, data category, processor, right or
 * "will not do" promise changed; the switch is his wish kept on the phone, and the phone asks its own permission later.
 * So `notice-2026-11-28.2` still counts and nobody is asked again; `NOTICE_VERSION` is unchanged and no `noticeChanges.ts`
 * line is added. LEGAL CHECK NEEDED before release (the third switch ON by default).
 */
// `notice-2026-12-07.4` - the page with its switches OFF, the turn-on step and the corrected withdrawal sentence
// (`.2` named the companies with the switches ON; one version names exactly one text).
// `notice-2026-12-07.6` - the same page with Prayog Sathi's reader changed to OpenAI.
// `notice-2026-12-10.1` - pilot lane B1: the shorter startup. The page's second step (the three switches again) is gone and
// the end of the page has ONE footer: a line saying what a tap records, "turn all three on and continue", "I have read this,
// continue" (same size) and "No"; and the consent sentence no longer assumes a man ("माझी संमती आहे"). An EDITION, NOT material:
// no purpose, data category, processor, right or promise changed, only how he is told and asked - the same reasoning as
// `notice-2026-11-30.1` - so the previous page edition still counts and nobody who accepted it is asked again (P11).
// LEGAL CHECK NEEDED before release (the new words, and that the previous edition keeps counting).
export const PAGE_NOTICE_VERSION = 'notice-2026-12-10.1';

/** Page editions whose acceptance still counts beside the current one (see the 10 Dec note above). */
export const PREVIOUS_PAGE_NOTICE_VERSIONS: readonly string[] = ['notice-2026-12-07.6'];

export const ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT: readonly string[] = [
    NOTICE_VERSION,
    PAGE_NOTICE_VERSION,
    ...PREVIOUS_PAGE_NOTICE_VERSIONS,
];

/**
 * The data fiduciary, as registered. One copy, shared by both languages, because a
 * legal identity that differs between two translations of the same notice is a defect.
 * Only facts that are actually known appear here.
 *
 * `legalName` and `contact` are ON the gate — a farmer must be able to see who holds
 * his data and how to reach them.
 *
 * `cin` and `registeredOffice` are NOT on the gate (founder direction 2026-08-17) and
 * are NOT in `canonicalNoticeText`. They are kept here rather than deleted because they
 * are owed to the full privacy notice — see `OWED_TO_FULL_PRIVACY_NOTICE`.
 */
export const DATA_FIDUCIARY = {
    legalName: 'Agriryot Value Enterprises Private Limited',
    cin: 'U62099PN2026PTC256337',
    registeredOffice:
        'H. No. 2992, Near Indira Gandhi Bhaji Market, Pandharpur, Dist. Solapur, Maharashtra – 413304',
    contact: 'arvesystems@gmail.com',
} as const;

/**
 * Facts that left the gate but still have to appear SOMEWHERE a farmer can reach.
 *
 * **This debt is PAID as of 2026-08-17.** Both facts are stated in §1 of
 * `public/legal/privacy_{mr,en}.md`, and
 * `features/legal/__tests__/legalDocuments.test.ts` fails if either stops appearing
 * there. The list survives rather than being deleted because it is the link between the
 * two halves: the gate test asserts these are OFF the screen, the document test asserts
 * they are IN the notice, and both read this constant. Delete it and each half stops
 * knowing why the other exists.
 */
export const OWED_TO_FULL_PRIVACY_NOTICE = ['cin', 'registeredOffice'] as const;

export type NoticeLanguage = 'mr' | 'en';

/** One data-purpose row. Always fully visible — nothing here is behind an expander. */
export interface PurposeCard {
    /** Stable id — used for test targeting. */
    id: 'account' | 'farmWork' | 'voiceUploads' | 'farmLocation' | 'technical';
    title: string;
    /** The ITEMISED personal data. Its own field because the Rules ask for the itemisation. */
    data: string;
    /** What that data is used for. Rendered on the same line as `data`. */
    purpose: string;
    /** Codes this row maps onto in the stored record. Never shown to the farmer. */
    purposes: CorePurposeCode[];
    dataCategories: CoreDataCategoryCode[];
}

export interface NoticeCopy {
    title: string;
    intro: string;
    /** Shram Safal ← AgriSync ← ARVE, in one sentence. See the header note. */
    brandLine: string;
    purposeCardsHeading: string;
    cards: PurposeCard[];
    willNotDo: { heading: string; items: string[] };
    /** Every outside company that handles his information, one per line (founder, 7 Dec 2026). Name a company here only
     *  when the code really sends it something, and say what. */
    processors: string;
    /**
     * `boardComplaint` is the DPDP §5(1)(c) disclosure — his right to take a complaint
     * to the Data Protection Board of India. It is a sibling of `withdrawal` rather than
     * an entry in `items` on purpose: `where` promises that the items above it are done
     * from the app's Privacy and consent page, and a complaint to the Board is not. Filing it
     * under that promise would be a false statement about where to go.
     *
     * It states the RIGHT and nothing more. No Board address, email, portal URL or form
     * appears here, because none has been verified — and an invented mechanism is worse
     * than a named right, since a farmer would act on it. The Board's own procedure is
     * the Board's to publish.
     *
     * The name stays in Latin script in both languages, for the same reason the
     * company's does: it is a statutory body's registered name, and transliterating a
     * registered name is inventing one.
     */
    rights: {
        heading: string;
        where: string;
        items: string[];
        withdrawal: string;
        boardComplaint: string;
    };
    /**
     * Who the farmer is actually dealing with. Facts only, and only the two a public
     * app screen needs: the legal name (rendered from `DATA_FIDUCIARY`) and a contact.
     * There is deliberately no `cinLabel` / `officeLabel` — a label with nothing to
     * label is how a removed field creeps back.
     */
    entity: { heading: string; contactLabel: string };
    /** What the single tick actually does. Disclosed, because one tick writing two
     *  records is only honest if the farmer is told that is what it does. */
    acceptanceMeaning: string;
    /**
     * The tick's label, on the phone-number screen: `lead` + `link` + `tail` read as one
     * sentence. `link` is the tappable part that opens this notice. One sentence says all
     * three things the tick asserts — he read it, he agrees, he is 18 or older — so there
     * is exactly one affirmative act and nothing pre-ticked.
     */
    tick: { lead: string; link: string; tail: string };
    /**
     * Shown under the tick while it is empty: why sending is grey, and what refusing
     * costs him. There is no "I do not agree" button — not ticking IS not agreeing — so
     * this line is where the consequence of saying no is disclosed, and it is hashed.
     */
    ctaDisabledHint: string;
    links: { terms: string; privacy: string };
}

/**
 * Who handles his information (`notice-2026-12-07.1`), one company per line. It IS the processors text of both editions and the
 * one-time sheet's change line (`reask/noticeChanges.ts`). Each line is a fact of the code: OpenAI gets the words and the date
 * only (`AiOrchestrator.WordsOnlyPrompt`); our server sends no recording to Google or OpenAI (both providers refuse audio).
 * "AI" and company names appear here because this is the legal notice, not a work screen. Names stay in Latin letters.
 * The Marathi is PROPOSED until the founder has read it.
 */
export const AI_SERVICE_MR = [
    'तुमचा आवाज आधी मजकूर होतो. मग तो मजकूर आणि बिलाचे फोटो AI सेवा वाचतात व नोंद तयार करतात. कोणत्या कंपन्या तुमची माहिती हाताळतात:',
    '• Sarvam AI (भारत): तुमचा आवाज ऐकून त्याचा मजकूर करते. इतर सेवांना जमले नाही तर मजकूर वाचून नोंदही तयार करते.',
    '• OpenAI (भारताबाहेर): मजकूर आणि बिलाचे फोटो आधी ही वाचते, आणि प्रयोग साथीतही आधी हीच उत्तर देते. तिला तुमचे बोललेले किंवा लिहिलेले शब्द आणि तारीख जाते; आवाज आणि शेताची इतर माहिती जात नाही. विक्री पट्टीच्या फोटोसोबत पिकाचे नावही जाते. प्रयोग साथीत त्या प्रयोगाचे नाव, प्रश्न, काय मोजायचे ते आणि योजनाही जातात. एखाद्या प्लॉटवर प्रयोग चालू असताना त्या प्लॉटच्या नव्या कामाच्या नोंदीतले शब्द (कामाचा प्रकार, टिपा आणि बोललेल्याचा मजकूर) प्रयोगाशी काय संबंधित आहे ते पाहण्यासाठी आपोआप पाठवले जातात, तुम्ही प्रयोग साथी वापरत नसलात तरी.',
    '• Google Gemini (भारताबाहेर): OpenAI ला जमले नाही तर मजकूर आणि फोटो वाचते, प्रयोग साथीत उत्तर देते आणि कामाच्या नोंदीतले वरील शब्दही वाचते. नोंद दुरुस्त करतानाही हीच वाचते.',
    '• Gemini आणि Sarvam यांना मजकुरासोबत पिके, प्लॉट, मजुरीचे दर अशी तुमच्या शेताची माहितीही जाते.',
    '• या मजकुरात तुम्ही बोललेली माणसांची नावं आणि रकमाही असतात.',
    '• Amazon Web Services (मुंबई): तुमची माहिती आणि फाइल साठवते.',
    '• MSG91: लॉगिनचा OTP पाठवते.',
    '• Tomorrow.io (भारताबाहेर): शेताच्या जागेवरून हवामान देते.',
    '• Google Maps आणि Google Fonts: नकाशा आणि अक्षरे दाखवण्यासाठी.',
    '• काही ठिकाणी तुमच्या फोनमधील बोलून टाइप करण्याची सेवा वापरली जाते (बहुतेक फोनवर Google). तेव्हा तो आवाज त्या कंपनीकडे जाऊ शकतो.',
    'आम्ही प्रत्येकाला त्याच्या कामापुरतीच माहिती पाठवतो. त्यांच्याकडे असलेल्या माहितीला त्यांच्या स्वतःच्या अटी लागू होतात.',
].join('\n');
// PROPOSED (English) twin of the Marathi above.
export const AI_SERVICE_EN = [
    'Your voice is first turned into text. Then AI services read that text and your bill photos and prepare the record. The companies that handle your information:',
    '• Sarvam AI (India): listens to your voice and turns it into text. If the others cannot, it also reads the text and prepares the record.',
    '• OpenAI (outside India): reads the text and bill photos first, and answers first in Prayog Sathi. It gets the words you spoke or typed and the date; it does not get your voice or your other farm details. With a sale-slip photo it also gets the crop name. In Prayog Sathi it also gets that experiment’s name, questions, what you are measuring and the plan. While an experiment is running on a plot, the words of new work records for that plot (the type of work, notes and the text of what was said) are also sent automatically, to find what belongs to the experiment, even if you are not using Prayog Sathi.',
    '• Google Gemini (outside India): reads the text and photos, answers in Prayog Sathi and reads the work-record words above, if OpenAI cannot. It also reads when you correct a record.',
    '• Gemini and Sarvam also get farm details with the text, such as your crops, plots and wage rates.',
    '• That text includes any names of people and amounts you said.',
    '• Amazon Web Services (Mumbai): stores your information and files.',
    '• MSG91: sends your login OTP.',
    '• Tomorrow.io (outside India): gives the weather for your field location.',
    '• Google Maps and Google Fonts: to show the map and the lettering.',
    "• In some places the app uses your phone's own speech typing (on most phones, Google's). Then that sound may go to its maker.",
    'We send each of them only what its job needs. Their own terms apply to what they hold.',
].join('\n');

// ── मराठी ───────────────────────────────────────────────────────────────────────────
const mr: NoticeCopy = {
    title: 'सुरू करण्याआधी',
    intro: 'श्रम सफल चालण्यासाठी खालची माहिती वापरली जाते.',
    brandLine: 'श्रम सफल — Agriryot Value Enterprises Private Limited यांची सेवा. ती AgriSync वर चालते.',
    purposeCardsHeading: 'कोणती माहिती, कशासाठी',
    cards: [
        {
            id: 'account',
            title: 'तुमचं खातं',
            data: 'मोबाईल नंबर, नाव, खात्याची माहिती',
            purpose: 'लॉगिन, OTP आणि सुरक्षिततेसाठी',
            purposes: ['ACCOUNT_AUTHENTICATION', 'SECURITY'],
            dataCategories: ['IDENTITY_AND_CONTACT'],
        },
        {
            id: 'farmWork',
            title: 'शेतातलं काम',
            data: 'शेत, प्लॉट, पीक, कामं, हजेरी, मजुरांची व मुकादमांची नावं, मजुरी व दिलेले पैसे, खर्च, उत्पन्न, टीम (नाव, आणि दिल्यास फोन नंबर)',
            purpose: 'रोजचं काम समजून हिशोब स्पष्ट दाखवण्यासाठी',
            purposes: ['FARM_OPERATIONS', 'OFFLINE_SYNC'],
            dataCategories: ['FARM_WORK_RECORDS'],
        },
        {
            id: 'voiceUploads',
            title: 'आवाज आणि जोडलेली माहिती',
            data: 'तुम्ही बोललेलं, लिहिलेलं, फोटो, कागदपत्रं',
            // PROPOSED (D-50, CTO call D-101): the founder's own sentence about the evidence copy, then the one consequence of turning the switch off.
            purpose: 'काम समजून योग्य ठिकाणी मांडण्यासाठी. माईक तुम्ही सुरू केल्यावरच वापरला जातो. ' + PROOF_KEPT_MR + ' ' + OFF_CONSEQUENCE_MR,
            purposes: ['VOICE_PROCESSING_FOR_WORK_RECORD'],
            dataCategories: ['VOICE_AUDIO_AND_TRANSCRIPT'],
        },
        {
            id: 'farmLocation',
            title: 'शेताची जागा',
            data: 'शेताची जागा किंवा हद्द',
            purpose: 'त्या शेतापुरतं हवामान दाखवण्यासाठी. फोनचा सतत मागोवा घेतला जात नाही',
            purposes: ['PLOT_SPECIFIC_WEATHER'],
            dataCategories: ['FARM_LOCATION'],
        },
        {
            id: 'technical',
            title: 'तांत्रिक माहिती',
            data: 'फोन, वापर, माहिती पाठवणं आणि सुरक्षा — यांची मर्यादित माहिती',
            purpose: 'नेटवर्क नसताना काम सुरक्षित ठेवून नंतर सिंक करण्यासाठी आणि गैरवापर शोधण्यासाठी',
            purposes: ['SECURITY', 'OFFLINE_SYNC'],
            dataCategories: ['DEVICE_TECHNICAL'],
        },
    ],
    willNotDo: {
        heading: 'आम्ही काय करणार नाही',
        items: [
            'तुमची वैयक्तिक माहिती विकणार नाही.',
            'परवानगीशिवाय जाहिरातींसाठी वापरणार नाही.',
            // Founder D-36, verbatim. Replaces the absolute promise (notice-2026-10-30.1).
            'तुमच्या स्वतंत्र परवानगीशिवाय तुमच्या आवाजाच्या नोंदी श्रमसफलची भाषा व काम समजण्याची क्षमता सुधारण्यासाठी वापरल्या जाणार नाहीत.',
            'तुमच्या माहितीवरून कर्ज, विमा किंवा बाजाराचे निर्णय घेणार नाही — त्यासाठी वेगळी स्पष्ट परवानगी मागू.',
        ],
    },
    processors: AI_SERVICE_MR,
    rights: {
        heading: 'तुमचे हक्क',
        // lane F99 fix pass 2 (N-7, D-71): the in-app place by its Marathi name; one erasing verb; the 30 days. PROPOSED.
        where: 'ॲपमधील "गोपनीयता व संमती" मध्ये, किंवा arvesystems@gmail.com वर लिहून:',
        items: [
            'दिलेली परवानगी पाहा; ऐच्छिक परवानगी मागे घ्या.',
            'तुमची माहिती पाहण्याची, दुरुस्त करण्याची किंवा तिची प्रत मिळण्याची विनंती करा.',
            'खातं आणि माहिती मिटवायची विनंती करा. विनंतीनंतर ३० दिवस काहीही मिटवलं जात नाही आणि तोपर्यंत ती रद्द करता येते.',
            'तक्रार करा, किंवा तुमच्या वतीने हक्क वापरायला कुणाला नेमा.',
        ],
        withdrawal: 'आवाज ऐकण्याची परवानगी, सुधारणेची परवानगी आणि आठवणी "गोपनीयता व संमती" मध्ये कधीही बंद करता येतात. मुख्य संमती मागे घेण्यासाठी arvesystems@gmail.com वर लिहा. त्यानंतर काही किंवा सर्व सुविधा बंद होऊ शकतात. आधी कायदेशीररीत्या झालेली प्रक्रिया रद्द होत नाही. काही माहिती आणि आवाज त्यानंतरही आमच्याकडे राहू शकतात; काय आणि किती काळ ते गोपनीयता सूचनेत दिलं आहे.',
        boardComplaint: 'आमच्याकडे तक्रार करूनही समाधान न झाल्यास, Data Protection Board of India कडे तक्रार करण्याचा तुम्हाला हक्क आहे.',
    },
    entity: {
        heading: 'ही सेवा कोण चालवतं',
        contactLabel: 'संपर्क',
    },
    acceptanceMeaning: 'खूण केल्यावर (१) वापराच्या अटी मान्य होतात, आणि (२) वरच्या कामांपुरतीच माहिती वापरायला तुम्ही स्वतंत्र संमती देता. दोन्ही वेगळ्या साठवल्या जातात.',
    // Founder D-13, verbatim: the sentence he ticks, with "माहिती वापराची सूचना व अटी" kept as
    // the link beside it.
    tick: {
        lead: 'माहितीचा वापर कसा होतो हे मला समजले असून, मला सूचना व अटी मान्य आहेत. माझे वय १८ वर्षे किंवा त्याहून अधिक आहे. ',
        link: 'माहिती वापराची सूचना व अटी',
        tail: '',
    },
    ctaDisabledHint: 'पुढे जाण्यासाठी खूण करा. खूण केल्याशिवाय श्रम सफल वापरता येत नाही; तोपर्यंत तुमची कोणतीही माहिती साठवली जात नाही.',
    links: { terms: 'वापराच्या अटी', privacy: 'गोपनीयता धोरण' },
};

// ── English ─────────────────────────────────────────────────────────────────────────
const en: NoticeCopy = {
    title: 'Before you begin',
    intro: 'Shram Safal uses the information below to work for you.',
    brandLine: 'Shram Safal is an app by Agriryot Value Enterprises Private Limited, built on the AgriSync platform.',
    purposeCardsHeading: 'What we use, and why',
    cards: [
        {
            id: 'account',
            title: 'Your account',
            data: 'Mobile number, name, account details',
            purpose: 'for OTP login, access and security',
            purposes: ['ACCOUNT_AUTHENTICATION', 'SECURITY'],
            dataCategories: ['IDENTITY_AND_CONTACT'],
        },
        {
            id: 'farmWork',
            title: 'Your farm work',
            data: 'Farm, plot, crop, work, labour, names of workers and mukadams, wages and payments, cost, income, team (name, and phone number if you give it)',
            purpose: 'to understand your daily work and show clear summaries',
            purposes: ['FARM_OPERATIONS', 'OFFLINE_SYNC'],
            dataCategories: ['FARM_WORK_RECORDS'],
        },
        {
            id: 'voiceUploads',
            title: 'Voice and uploads',
            data: 'What you speak, type, photograph or upload',
            // PROPOSED (D-50, CTO call D-101): the founder's own sentence about the evidence copy, then the one consequence of turning the switch off.
            purpose: 'to understand your work and place it correctly. The microphone runs only when you start it. ' + PROOF_KEPT_EN + ' ' + OFF_CONSEQUENCE_EN,
            purposes: ['VOICE_PROCESSING_FOR_WORK_RECORD'],
            dataCategories: ['VOICE_AUDIO_AND_TRANSCRIPT'],
        },
        {
            id: 'farmLocation',
            title: 'Farm location',
            data: 'Your farm location or boundary',
            purpose: 'to give weather for that field. Your phone is not continuously tracked',
            purposes: ['PLOT_SPECIFIC_WEATHER'],
            dataCategories: ['FARM_LOCATION'],
        },
        {
            id: 'technical',
            title: 'Technical information',
            data: 'Limited device, app, sync and security information',
            purpose: 'to protect offline work, sync it later and detect misuse',
            purposes: ['SECURITY', 'OFFLINE_SYNC'],
            dataCategories: ['DEVICE_TECHNICAL'],
        },
    ],
    willNotDo: {
        heading: 'What we will not do',
        items: [
            'We will not sell your personal data.',
            'We will not use it for advertising without separate permission.',
            // PROPOSED (English) rendering of the founder's D-36 Marathi sentence. The two
            // languages make ONE promise again: the qualifier moved in both in the same
            // commit (see the NOTICE_VERSION note for notice-2026-10-30.1).
            'Your voice recordings will not be used to improve how well Shram Safal understands language and work without your separate permission.',
            'We will not make lending, insurance or market decisions from your data — that needs separate, specific consent.',
        ],
    },
    processors: AI_SERVICE_EN,
    rights: {
        heading: 'Your rights',
        where: 'In Privacy and consent (गोपनीयता व संमती) in the app, or by writing to arvesystems@gmail.com:',
        items: [
            'Review your consent; withdraw optional permissions.',
            'Ask to see, correct or get a copy of your information.',
            // lane F99 fix pass 2 (D-71): the 30 days and the cancel, on the screen he ticks. PROPOSED.
            'Request deletion of your account and data. The request waits 30 days before anything is deleted, and you can cancel it until then.',
            'Raise a grievance, or nominate someone to act for you.',
        ],
        withdrawal: 'You can turn off voice playback, the improvement permission and reminders at any time in Privacy and consent. To withdraw the main consent, write to arvesystems@gmail.com. Some or all services may then stop. It does not undo processing already lawfully done. Some information and voice recordings may still be kept; the Privacy Notice says what and for how long.',
        boardComplaint: 'If we do not resolve your grievance, you have the right to complain to the Data Protection Board of India.',
    },
    entity: {
        heading: 'Who runs this service',
        contactLabel: 'Contact',
    },
    acceptanceMeaning: 'Ticking the box means (1) you accept the Terms of Use, and (2) you separately consent to use of only the data needed for the purposes above. The two are stored separately.',
    // PROPOSED (English) rendering of the founder's D-13 tick sentence; the link sits beside it.
    tick: {
        lead: 'I understand how my information is used, and I accept the notice and terms. I am 18 years of age or older. ',
        link: 'Data notice and Terms',
        tail: '',
    },
    ctaDisabledHint: 'Tick the box to continue. Shram Safal cannot be used without it; until then nothing about you is saved.',
    links: { terms: 'Terms of Use', privacy: 'Privacy Policy' },
};

export const CONSENT_NOTICE: Record<NoticeLanguage, NoticeCopy> = { mr, en };

/** Every core purpose the gate's single tap grants, in a stable order. */
export const NOTICE_PURPOSE_CODES: readonly CorePurposeCode[] = CORE_PURPOSE_CODES;
/** Every data category the gate's single tap covers, in a stable order. */
export const NOTICE_DATA_CATEGORY_CODES: readonly CoreDataCategoryCode[] = CORE_DATA_CATEGORY_CODES;

/**
 * The notice, flattened to one deterministic string.
 *
 * This is what wave-4.2 hashes, and the hash is only meaningful if this covers exactly
 * what the farmer saw. So it walks every field the screen renders, in render order,
 * including the data fiduciary's legal name — a notice naming a different company is a
 * DIFFERENT notice, and the record has to be able to tell them apart.
 *
 * It does NOT carry the CIN or the registered office, because since 2026-08-17 the gate
 * does not show them. Serialising a fact the farmer never saw would make the hash claim
 * more than the screen did.
 *
 * Purpose/data-category codes are included too: they never appear on screen, but they
 * are what the record asserts was consented to, so a change to them must change the hash.
 */
export function canonicalNoticeText(language: NoticeLanguage): string {
    const c = CONSENT_NOTICE[language];
    const lines: string[] = [
        `notice-version:${NOTICE_VERSION}`,
        `terms-version:${TERMS_VERSION}`,
        `privacy-version:${PRIVACY_POLICY_VERSION}`,
        `language:${language}`,
        c.title,
        c.intro,
        c.brandLine,
        c.purposeCardsHeading,
    ];

    for (const card of c.cards) {
        lines.push(`card:${card.id}`, card.title, card.data, card.purpose);
        lines.push(`purposes:${card.purposes.join(',')}`);
        lines.push(`categories:${card.dataCategories.join(',')}`);
    }

    lines.push(c.willNotDo.heading, ...c.willNotDo.items);
    lines.push(c.processors);
    lines.push(c.rights.heading, c.rights.where, ...c.rights.items, c.rights.withdrawal);
    // DPDP §5(1)(c). A statutory disclosure that is on the screen and not in here would
    // leave the stored hash describing a notice the farmer was never shown.
    lines.push(c.rights.boardComplaint);
    lines.push(
        c.entity.heading,
        DATA_FIDUCIARY.legalName,
        `${c.entity.contactLabel}:${DATA_FIDUCIARY.contact}`,
    );
    lines.push(c.links.terms, c.links.privacy);
    lines.push(c.acceptanceMeaning);
    // The tick row on the phone-number screen: the sentence he ticks, and the line that
    // tells him what not ticking costs. What he was told would happen if he said no is as
    // much a disclosure as what happens if he says yes.
    lines.push(c.tick.lead, c.tick.link, c.tick.tail, c.ctaDisabledHint);

    return lines.join('\n');
}
