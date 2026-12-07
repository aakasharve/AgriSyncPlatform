/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I12) — the words of the आजची कामे tab:
 * the work home and the crop -> plot -> mic entry. Plain Marathi whatever the app language
 * (founder rule 2026-10-25). The FOUNDER'S OWN words are kept exactly; every other new string is
 * marked `// PROPOSED (Marathi)` and listed in the I12 report for his ruling.
 */
import type { LogSegment } from '../../../../domain/types/log.types';
import { resolveOversightString } from '../../../../i18n/oversightTranslations';

/** Sathi's two questions — dictated by the founder 2026-10-24, spelled "झालं" by his ruling (PLR-D5 :35). */
export const FOUNDER_ASK = {
    cropQuestion: 'कोणत्या पिकावर काम झालं ?',
    cropHint: 'खालील पैकी योग्य पीक निवडा',
    plotQuestion: (cropNames: string) => `${cropNames} मधील आज कोणत्या प्लॉट वर काम झालं ?`,
    plotHint: 'एकावेळी अनेक प्लॉट सुद्धा निवडू शकता',
} as const;

/**
 * Lane OF (founder D-60) — the same two questions for a PAST day he chose ("<date> ला कोणत्या पिकावर काम झालं ?", the
 * working phones `OLDFORM-leftovers`), and (rule CTX-1) the same steps asking where an income came from. Unlike the
 * founder's own lines above, these follow the app language: Marathi mode Marathi only, English mode English only.
 */
export const DATED_ASK = {
    mr: {
        // PROPOSED (Marathi) — the working phones' words.
        cropQuestion: (day: string) => `${day} ला कोणत्या पिकावर काम झालं ?`,
        plotQuestion: (cropNames: string, day: string) => `${cropNames} मधील ${day} ला कोणत्या प्लॉट वर काम झालं ?`,
        dayChip: (day: string) => `${day} साठी`,
    },
    en: {
        // PROPOSED (English)
        cropQuestion: (day: string) => `Which crop was worked on ${day}?`,
        plotQuestion: (cropNames: string, day: string) => `Which ${cropNames} plot was worked on ${day}?`,
        dayChip: (day: string) => `For ${day}`,
    },
} as const;

export const INCOME_ASK = {
    mr: {
        // PROPOSED (Marathi)
        cropQuestion: 'कोणत्या पिकाचं उत्पन्न ?',
        plotQuestion: (cropNames: string) => `${cropNames} मधील कोणत्या प्लॉटचं उत्पन्न ?`,
        hint: 'सर्व शेताचं असेल तर "संपूर्ण शेत" निवडा',
    },
    en: {
        // PROPOSED (English)
        cropQuestion: 'Which crop is this income from?',
        plotQuestion: (cropNames: string) => `Which ${cropNames} plot is this income from?`,
        hint: 'For the whole farm, choose "Whole farm"',
    },
} as const;

/**
 * Arriving from हजेरी (logIntent 'labour'): the founder's 2026-08-31 ruling for this door, kept on the
 * PLOT step in place of the generic plot question (existing approved strings, read in Marathi). The
 * old guide card's other line ("labourGuideLine1": regular workers or a mukadam's people) is not
 * drawn: the mic must stay in view without a scroll (PLR-D5), and LabourLogBanner above still says
 * "कोण आलं · किती जण · किती मजुरी — बोला".
 */
export const LABOUR_ASK = {
    plotQuestion: resolveOversightString('mr', 'labourGuideHeadline'),
    plotHint: resolveOversightString('mr', 'labourGuideLine2'),
} as const;

export const HOME_WORDS = {
    // PROPOSED (Marathi) — the home's question (preview planModel.ts:72, still PROPOSED there).
    title: 'काय करायचं आहे?',
    /** The founder's own name for the record-work door (PLR-D6 :13; preview planModel.ts:12). */
    tell: 'झालेले काम सांगा',
    // PROPOSED (Marathi) — the line under that door (preview planModel.ts:75).
    tellSub: 'आज शेतात काय काम झालं ते बोलून किंवा लिहून सांगा',
    /** The हजेरी door's name as shown to the founder (PLR-D9 §6 :107) — now the हजेरी card's title (lane FX-1). */
    attendance: 'आजची हजेरी',
    // Lane FX-1: the door's line "हजेरी घ्या आणि हजेरी वही बघा" went with the door; the card says the rule instead
    // (`attendanceCardWords.ts`), and its "हजेरी वही बघा" link keeps the line's second half.
} as const;

/**
 * Lane L8c-2 - the plan door on the work home (the preview's `PS.plan`, `PS.planSub`, `PS.mine`, `PS.mineSub`, `PS.openCount`,
 * planModel.ts:73-80). Unlike the lines above these follow the app language: Marathi mode Marathi only, English mode English only.
 * The Marathi lines are the preview's own words (still PROPOSED there); the English twins are PROPOSED.
 */
export const PLAN_DOOR_WORDS = {
    mr: {
        // Lane UI-6 (founder D-150, notes 1.2 and 2.4): the door says only "नियोजन करा", bigger; the old long title
        // "कामांची जबाबदारी सोपवा / कामांचे नियोजन करा" is gone, its second half kept as the line under it.
        // FOUNDER (D-150) - his own words for the door's name
        plan: 'नियोजन करा',
        // PROPOSED (Marathi) - the line of the approved picture H1 (replaces the preview's "शेतात नसलात तरी ...")
        planSub: 'पुढची कामे ठरवा आणि मुकादमाला सोपवा',
        // PROPOSED (Marathi) - the preview's
        mine: 'तुमच्यावर सोपवलेली कामे',
        // PROPOSED (Marathi) - the preview's
        mineSub: 'तुम्हाला सोपवलेली कामे इथे दिसतात',
        // PROPOSED (Marathi) - the preview's
        openCount: (n: number): string => `${n} कामे चालू`,
    },
    en: {
        // PROPOSED (English) - twin of "नियोजन करा"
        plan: 'Plan the work',
        // PROPOSED (English) - twin of the picture H1 line
        planSub: 'Decide the next work and hand it to the mukadam',
        // PROPOSED (English)
        mine: 'Work handed to you',
        // PROPOSED (English)
        mineSub: 'The work handed to you shows here',
        // PROPOSED (English)
        openCount: (n: number): string => `${n} works open`,
    },
} as const;

export const planDoorWords = (language: string | null | undefined) => (language === 'en' ? PLAN_DOOR_WORDS.en : PLAN_DOOR_WORDS.mr);

export const ENTRY_WORDS = {
    // PROPOSED (Marathi) — Sathi's line once "संपूर्ण शेत" is chosen. The preview's sentence WITHOUT its
    // "त्याचा खर्चही यात जोडला जाईल" clause: that farm-level costs are counted is not verified yet (PLR-D5 :55).
    entireFarmHelp: 'देखभाल, पाईपलाईन अशा प्लॉटला न जोडता येणाऱ्या कामासाठी हे निवडा',
} as const;

/**
 * Labels for the crop/plot stepper's optional controls (CropPlotStepper `labels`). The preview's
 * "सर्व पिके" (select every crop) is left out on purpose: under the real app's taller header its
 * extra row pushed the mic below the fold, and he can still tick every plot himself.
 */
export const STEPPER_LABELS = {
    // PROPOSED (Marathi) — select every plot of the chosen crops (shown only once two crops are chosen).
    allPlots: 'सर्व प्लॉट',
    // PROPOSED (Marathi) — written on the chosen crop's card.
    selectedCrop: 'निवडलेले पीक',
    // PROPOSED (Marathi) — under the "+" that adds another crop.
    addCrop: 'आणखी पीक',
    /** The approved "संपूर्ण शेत" name and its short line, in Marathi whatever the app language (I12-V1-m3). */
    entireFarm: resolveOversightString('mr', 'entireFarmLabel'),
    entireFarmShort: resolveOversightString('mr', 'entireFarmHint'),
} as const;

/** The running-cost card (commit c95afa1c): existing words, re-homed on the work home. */
export const COST_WORDS = {
    scope: 'खर्च:',
    today: 'आज',
    yesterday: 'काल',
    soFar: 'आतापर्यंत',
    /** Doctrine P4: nothing recorded shows a dash, never "₹ 0". */
    none: '—',
    // Lane UI-6 (picture H1, founder D-150): the money card's one small label "खर्च — <what it covers> · आजपर्यंत".
    // PROPOSED (Marathi) - the picture's own words
    title: 'खर्च',
    // PROPOSED (Marathi) - the picture's own word ("आजपर्यंत"; the three-box card said "आतापर्यंत")
    untilToday: 'आजपर्यंत',
    // FOUNDER (picture, 7 Dec 2026) - the third box: Monday to today.
    week: 'या आठवड्यात',
} as const;

// PROPOSED (Marathi) — what the farmer is asked to say again when one part of a log is re-recorded.
// Replaces the English "Recording <part>" / "Speak count & duration..." / "Speak details clearly...".
const SEGMENT_NAME: Record<string, string> = {
    crop_activity: 'पिकाचं काम',
    irrigation: 'पाणी',
    labour: 'मजूर',
    input: 'खत आणि औषधे',
    machinery: 'यंत्र',
};
export const SEGMENT_WORDS = {
    // PROPOSED (Marathi)
    title: (segment: LogSegment): string => `${SEGMENT_NAME[segment] ?? 'हे काम'} — पुन्हा सांगा`,
    // PROPOSED (Marathi)
    hint: (segment: LogSegment): string => (segment === 'labour' ? 'किती जण आले आणि किती वेळ काम केलं ते सांगा' : 'सविस्तर आणि स्पष्ट सांगा'),
    // PROPOSED (Marathi) — replaces "Cancel & Go Back".
    cancel: 'रद्द करा आणि मागे जा',
} as const;
