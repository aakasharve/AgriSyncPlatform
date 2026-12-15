/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — the Marathi of the ONE result screen.
 *
 * Three kinds of string live here, and each line says which:
 *   - APPROVED: read from the app's existing translations (`t(key, 'mr')`), never re-typed.
 *   - FOUNDER: quoted from his decision docs (PLR-D1 / PLR-D5) or the task that carries his words.
 *   - PROPOSED (Marathi): the preview's own wording or new wording, waiting for his review.
 * The word "नोंद" is not used on these screens (PLR-D5 :65); the waiting screen keeps its own quotes.
 *
 * spec I18 (language-strict, founder 2026-10-26): `RESULT_STR` is the Marathi; `RESULT_STR_EN` is its English twin,
 * key for key — APPROVED where the app already has the English (`t(key, 'en')`), else PROPOSED (English). The screen
 * reads the one for the app's language through `useResultStr()` / `resultStr(language)`. Other modules that build
 * their own Marathi from these lines keep reading `RESULT_STR`.
 */
import { t } from '../../../../i18n/translations';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';

export const RESULT_STR = {
    // APPROVED — the phone-side claim (sync.onPhone), the server-acknowledged claim (sync.onServerFull) and
    // "needs a hand" (sync.needsFix). Only the second may name श्रम सफल, and only once the server said so.
    remembered: t('sync.onPhone', 'mr'),
    onServer: t('sync.onServerFull', 'mr'),
    needsFix: t('sync.needsFix', 'mr'),
    // APPROVED — the meter's existing lines (dfesTranslations).
    sathiLine: t('dfes.sathiSaidLine', 'mr'),
    meterPending: t('dfes.dayUnderstandingPending', 'mr'),
    noWorkDay: t('dfes.noWorkDayAcknowledged', 'mr'),
    // APPROVED — confirmation.edit / common.back.
    edit: t('confirmation.edit', 'mr'),
    back: t('common.back', 'mr'),
    // APPROVED — the review form's flag for an item the server could not find in his words (voice.unverifiedSourceLabel).
    unsure: t('voice.unverifiedSourceLabel', 'mr'),
    // FOUNDER — PLR-D5 :65 ("आणखी सांगा" replaces "आणखी नोंद करा").
    addAnother: 'आणखी सांगा',
    // FOUNDER — the ring's own label for a stoppage (understandingRing/categories.ts, founder 2026-10-25).
    blockers: 'अडथळे / अडचणी',
    // PROPOSED (Marathi) — the preview marks these three as proposed (UnderstandingHero "Proposed Marathi", model.ts
    // "PROPOSED wording"); PLR-D1 round 5 itself says "यातून काय जोडलं". They go to his Marathi review.
    ringHeading: 'श्रम साथीला किती समजले',
    addedTitle: 'यातून काय समजलं',
    confirm: 'पक्कं आहे',
    // PROPOSED (Marathi) — from the founder-approved design preview (postVoiceResult/model.ts STR), still unreviewed.
    justNow: 'आत्ताचं बोलणं',
    todayCount: (n: number) => `आज ${n} वेळा सांगितलं`,
    firstToday: 'आज पहिल्यांदा सांगितलं',
    confirmedBadge: 'पक्कं केलं',
    notConfirmed: 'पक्कं नाही',
    dayTitle: 'आजचं आतापर्यंत',
    tapForHistory: 'दाबा — आधी काय सांगितलं ते दिसेल',
    noneYet: 'सांगितलं नाही',
    // PROPOSED (Marathi) — 15 Dec 2026 (R14 founder check): a part his stoppage names; he said it did not happen.
    stoppedPart: 'आज झालं नाही',
    tellMore: 'दाबा आणि बोला',
    earlierTitle: 'आधीची बोलणी',
    listenAndConfirm: 'ऐका आणि पक्कं करा',
    // FOUNDER — D-44 ("confirming … by reading = 'वाचा आणि पक्कं करा'"). The lock ("आधी तुमचं बोलणं ऐका") is gone (I27).
    readAndConfirm: 'वाचा आणि पक्कं करा',
    confirmedDone: 'तुम्ही पक्कं केलं',
    play: 'ऐका',
    stop: 'थांबवा',
    you: 'तुम्ही',
    unknownPerson: 'अज्ञात',
    todayWho: 'आज कोणी सांगितलं',
    times: (n: number) => `${n} वेळा`,
    foot: 'आधीची बोलणी तशीच राहतात. नवीन बोललेलं त्यात जोडलं जातं.',
    linksSub: 'एखादा भाग दाबा — कोणत्या शब्दांतून समजले ते दिसेल',
    wrote: 'श्रम साथीने लिहिले',
    newTag: 'नवीन',
    // PROPOSED (Marathi) — the preview's tag for an entry filled in by hand (TypedLog.tsx TYPED_STR.tag).
    typedTag: 'लिहिलेलं',
    // PROPOSED (Marathi) — the line under a confirmed recording. Claims only his WORDS (the transcript on the log):
    // the clip row is processing_30d, so the preview's "तुमचं बोलणं आणि शब्द जपले आहेत" promised a recording kept
    // for good that is not.
    // spec: plr-d10-founder-answers-2026-11-23 — the founder's words (MR21).
    keptSafe: 'तुमचे शब्द समजून घेतले आहेत',
    // PROPOSED (Marathi) — new wording written for this screen.
    unclearTitle: 'हे साथीला नीट समजलं नाही',
    confirmFailed: 'आत्ता पक्कं करता आलं नाही — पुन्हा दाबा',
    wholeFarm: 'संपूर्ण शेत',
    // PROPOSED (Marathi) — lane OF-S: the day chip's move could not be made (pressing again is safe).
    dayNotMoved: 'दिवस आत्ता बदलता आला नाही — पुन्हा दाबा.',
    // PROPOSED (Marathi) — a part he mentioned that the server could not find in his words: "not sure", never "not said".
    // spec: plr-d10-founder-answers-2026-11-23 — the founder's words (MR23).
    unsurePart: 'स्पष्ट समजू शकले नाही',
    // spec: voice-flow-v2-2026-11-23 (F1) — a product Sathi understood without its amount: name the missing detail.
    giveHowMuch: 'किती दिलं ते सांगा',
    // PROPOSED (Marathi) — register S6 (D7): what a stated RATE is per, after its amount ("₹50 प्रति वेल"). Never a wage word.
    ratePerPersonDay: 'प्रति व्यक्ती दिवस',
    ratePerVine: 'प्रति वेल',
    ratePerRow: 'प्रति ओळ',
    ratePerAcre: 'प्रति एकर',
    rateLumpSum: 'एकरकमी',
} as const;

/** The same lines, widened (a function stays a function). */
export type ResultStr = { [K in keyof typeof RESULT_STR]: (typeof RESULT_STR)[K] extends (n: number) => string ? (n: number) => string : string };

/** spec I18 — the English twin of `RESULT_STR`, key for key. */
export const RESULT_STR_EN: ResultStr = {
    // APPROVED — the same app strings in English.
    remembered: t('sync.onPhone', 'en'),
    onServer: t('sync.onServerFull', 'en'),
    needsFix: t('sync.needsFix', 'en'),
    sathiLine: t('dfes.sathiSaidLine', 'en'),
    meterPending: t('dfes.dayUnderstandingPending', 'en'),
    noWorkDay: t('dfes.noWorkDayAcknowledged', 'en'),
    edit: t('confirmation.edit', 'en'),
    back: t('common.back', 'en'),
    unsure: t('voice.unverifiedSourceLabel', 'en'),
    // PROPOSED (English) — everything below.
    addAnother: 'Say more',
    blockers: 'Stoppages / problems',
    ringHeading: 'How much Shram Sathi understood',
    addedTitle: 'What was understood',
    confirm: 'It is right',
    justNow: 'Just now',
    todayCount: (n: number) => `Told ${n} times today`,
    firstToday: 'First time today',
    confirmedBadge: 'Confirmed',
    notConfirmed: 'Not confirmed',
    dayTitle: 'Today so far',
    tapForHistory: 'Tap — see what was told earlier',
    noneYet: 'Not told',
    stoppedPart: 'Did not happen today', // PROPOSED (English) — 15 Dec R14
    tellMore: 'Tap and speak',
    earlierTitle: 'Earlier today',
    listenAndConfirm: 'Listen and confirm',
    readAndConfirm: 'Read and confirm',
    confirmedDone: 'You confirmed it',
    play: 'Listen',
    stop: 'Stop',
    you: 'You',
    unknownPerson: 'Unknown',
    todayWho: 'Who told today',
    times: (n: number) => (n === 1 ? 'once' : `${n} times`),
    foot: 'What was told earlier stays as it is. What you say now is added to it.',
    linksSub: 'Tap a part — see which words it came from',
    wrote: 'Shram Sathi wrote',
    newTag: 'New',
    typedTag: 'Typed',
    keptSafe: 'Your words were understood', // PROPOSED (English) — the twin of the founder's MR21
    unclearTitle: 'Sathi did not understand this well',
    confirmFailed: 'Could not confirm just now — tap again',
    wholeFarm: 'Whole farm',
    dayNotMoved: 'Could not change the day just now — press again.', // PROPOSED (English) — lane OF-S
    unsurePart: 'Could not understand clearly', // PROPOSED (English) — the twin of the founder's MR23
    giveHowMuch: 'Tell how much was given', // PROPOSED (English) — F1
    // PROPOSED (English) — register S6 (D7), the twins of the rate basis words.
    ratePerPersonDay: 'per person per day',
    ratePerVine: 'per vine',
    ratePerRow: 'per row',
    ratePerAcre: 'per acre',
    rateLumpSum: 'lump sum',
};

/**
 * Lane OF fix 1 (L2) — the same lines for a recording saved on a PAST day (D-60): they name that day, never "आज".
 * PROPOSED (Marathi) / PROPOSED (English).
 */
export interface ResultDayStr { count: (n: number, day: string) => string; first: (day: string) => string; who: (day: string) => string; title: (day: string) => string; earlier: string; sathi: (day: string) => string }
// Lane OF fix 2 (N8): he speaks NOW about that day's work — "about the work of 30 Oct", never "on 30 Oct" (when he spoke).
const RESULT_DAY_MR: ResultDayStr = {
    count: (n, day) => `${day} च्या कामाबद्दल ${n} वेळा सांगितलं`,
    first: day => `${day} च्या कामाबद्दल पहिल्यांदा सांगितलं`,
    who: day => `${day} च्या कामाबद्दल कोणी सांगितलं`,
    title: day => `${day} चं काम`,
    earlier: 'त्या दिवसाच्या कामाबद्दल आधी सांगितलेलं',
    // the approved `dfes.sathiSaidLine` with its "आज" replaced by the day
    sathi: day => `श्रम सफल मध्ये तुम्ही ${day} ला केलेले काम समजून घेत आहे`,
};
const RESULT_DAY_EN: ResultDayStr = {
    count: (n, day) => `Told ${n} times about the work of ${day}`,
    first: day => `First time telling about the work of ${day}`,
    who: day => `Who told about the work of ${day}`,
    title: day => `Work on ${day}`,
    earlier: 'Told earlier about that day’s work',
    sathi: day => `Shram Safal is understanding the work you did on ${day}`,
};
export const resultDayStr = (language: string | null | undefined): ResultDayStr => (language === 'en' ? RESULT_DAY_EN : RESULT_DAY_MR);

/** The result screen's lines in this language (Marathi unless the app is in English). */
export const resultStr = (language: string | null | undefined): ResultStr => (language === 'en' ? RESULT_STR_EN : RESULT_STR);

/** The result screen's lines in the app's language. */
export const useResultStr = (): ResultStr => resultStr(useOptionalLanguage()?.language);
