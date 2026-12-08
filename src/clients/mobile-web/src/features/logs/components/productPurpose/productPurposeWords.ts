/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, row B4) — the words of Sathi's product question, in
 * Marathi only (the card is shown in Marathi mode only; the question bank has no other language either). No emoji, no "AI" word.
 *
 * TARGET NAMES: the library (`catalog.json`) names what a product is for by a code ("lateblight", "thrips", …) and has no Marathi for
 * them. The result-screen builder is adding the full target / mode table in another lane (row B2); until it lands this is a SMALL local
 * table of the pests, diseases and weeds only (never the growth codes like "flowering": a chip must name something he sprayed
 * against). Every name is PROPOSED (Marathi) for the founder; replace this table with B2's when both are merged.
 */
import type { ProductCategory } from '../../../../domain/inputs/inputCatalog';
import { TARGET_NAMES } from '../../../../domain/inputs/catalogTermNames';
import { PURPOSE_UNKNOWN_CODE } from '../../services/productPurposeApi';

// PROPOSED (Marathi) — every entry.
export const TARGET_NAMES_MR: Readonly<Record<string, string>> = {
    // diseases
    downy: 'केवडा',
    powdery: 'भुरी',
    blight: 'करपा',
    lateblight: 'उशिराचा करपा',
    earlyblight: 'लवकरचा करपा',
    anthracnose: 'ॲन्थ्रॅक्नोज',
    leafspot: 'पानांवरील ठिपके',
    rust: 'तांबेरा',
    scab: 'खपली',
    fruitrot: 'फळकूज',
    rootrot: 'मूळकूज',
    stemrot: 'खोडकूज',
    wilt: 'मर',
    dampingoff: 'रोपांची मर',
    dieback: 'फांदी वाळणे',
    sheathblight: 'आवरण करपा',
    blast: 'भाताचा करपा',
    smut: 'काणी',
    canker: 'खैरा',
    botrytis: 'राखाडी बुरशी',
    bacterial: 'जिवाणूजन्य रोग',
    fungal: 'बुरशीजन्य रोग',
    // pests
    thrips: 'फुलकिडे',
    whitefly: 'पांढरी माशी',
    aphids: 'मावा',
    jassids: 'तुडतुडे',
    hopper: 'तुडतुडे',
    mites: 'कोळी',
    mealybug: 'पिठ्या ढेकूण',
    sucking: 'रस शोषणाऱ्या किडी',
    bollworm: 'बोंडअळी',
    fruitborer: 'फळ पोखरणारी अळी',
    shootborer: 'शेंडा पोखरणारी अळी',
    stemborer: 'खोडकिडा',
    leaffolder: 'पाने गुंडाळणारी अळी',
    leafminer: 'नागअळी',
    looper: 'उंटअळी',
    armyworm: 'लष्करी अळी',
    caterpillar: 'अळी',
    chewing: 'पाने खाणाऱ्या अळ्या',
    beetle: 'भुंगेरे',
    termite: 'वाळवी',
    whitegrub: 'हुमणी',
    nematode: 'सूत्रकृमी',
    snail: 'गोगलगाय',
    rodent: 'उंदीर',
    // weeds
    broadleaf: 'रुंद पानांचे तण',
    grassweed: 'गवतवर्गीय तण',
    sedge: 'लव्हाळा',
    parthenium: 'गाजर गवत',
};

/** At most this many target chips (the mic and "नाही, आठवत नाही" are on the card besides them). */
export const MAX_TARGET_CHIPS = 6;

export interface PurposeChip {
    /** The code sent as `answerCode`. */
    code: string;
    /** The words shown on the chip, and sent as `response`. */
    label: string;
}

/**
 * The chips for a product: its library targets that have a name (in library order, each name once). A fertiliser or a growth
 * regulator has no pest, disease or weed, so its library uses are what he can tap (founder 8 Dec: voice first AND tap). Not
 * remembering is the card's own button and sends nothing, so there is no "माहीत नाही" chip beside it.
 */
export function purposeChips(targets: readonly string[] | undefined): PurposeChip[] {
    const named = chipsNamed(targets, code => TARGET_NAMES_MR[code]);
    return named.length > 0 ? named : chipsNamed(targets, code => cropUseName(code));
}

const cropUseName = (code: string): string | undefined => (TARGET_NAMES[code]?.kind === 'crop' ? TARGET_NAMES[code].mr : undefined);

function chipsNamed(targets: readonly string[] | undefined, nameOf: (code: string) => string | undefined): PurposeChip[] {
    const seen = new Set<string>();
    const chips: PurposeChip[] = [];
    for (const code of targets ?? []) {
        const label = nameOf(code);
        if (!label || seen.has(label) || chips.length >= MAX_TARGET_CHIPS) continue;
        seen.add(label);
        chips.push({ code, label });
    }
    return chips;
}

/** The question: the design's own form for a fungicide ("युथेन एम-45 कोणत्या रोगासाठी मारलं?"), its twins for the other kinds. */
export function purposeQuestion(name: string, category: ProductCategory | undefined): string {
    const n = name.trim();
    switch (category) {
        case 'fungicide': return `${n} कोणत्या रोगासाठी मारलं?`; // DESIGN (result-v12-final, QTEXT)
        case 'insecticide': return `${n} कोणत्या किडीसाठी मारलं?`; // PROPOSED (Marathi)
        case 'herbicide': return `${n} कोणत्या तणासाठी मारलं?`; // PROPOSED (Marathi)
        default: return `${n} कशासाठी दिलं?`; // PROPOSED (Marathi)
    }
}

export const PRODUCT_PURPOSE_MR = {
    // DESIGN (result-v12-final): the card's and the slot's head
    head: 'साथीचा एक प्रश्न',
    // PROPOSED (Marathi): how an answer stored with the code "unknown" (an earlier build's chip) reads
    unknown: 'माहीत नाही',
    // DESIGN (result-v12-final): the two ways out of the card, and what the page says after each
    noRemember: 'नाही, आठवत नाही',
    skip: 'आत्ता नको, नंतर सांगतो',
    saidNo: '“आठवत नाही” असं सांगितलं. आठवलं तर सांगा.',
    noToast: 'ठीक आहे. आठवलं तर नंतर सांगा.',
    // The design says "नंतर विचारतो"; nothing asks again by itself, so the line asks him to tell (never a promise).
    skipToast: 'ठीक आहे, नंतर सांगा.',
    // DESIGN (result-v12-final): the faces after he has spoken, and after the answer is kept
    understood: 'साथीला समजलं',
    thanks: 'धन्यवाद!',
    micHint: 'दाबलं की लगेच ऐकायला सुरुवात',
    // DESIGN (draft v13, 8 Dec): between the mic and the answer buttons
    or: 'किंवा दाबून निवडा',
    // PROPOSED (Marathi): he stops it himself; then the words are being heard
    micStopHint: 'बोलून झालं की माइक दाबा',
    hearing: 'ऐकून घेतोय…',
    // PROPOSED (Marathi): the two other ways speaking can fail
    micRefused: 'माइक सुरू करता आला नाही. खालून दाबून निवडा.',
    notSent: 'आवाज पाठवता आला नाही. परत सांगा किंवा खालून निवडा.',
    // DESIGN (draft v13): the thank-you's second line
    addedToRecord: 'उत्तर नोंदीला जोडलं',
    // PROPOSED (Marathi): speaking again — the way out that keeps what is stored, and what is said when another answer is already there
    keepOld: 'आधीचंच राहू द्या',
    alreadyKept: 'आधीच एक उत्तर नोंदलेलं आहे — तेच वर दिसतं.',
    // DESIGN (result-v12-final, qctx): where the product was said; the drip and plain-record forms are PROPOSED (Marathi)
    inSpray: 'आत्ताच्या फवारणीत',
    inDrip: 'आत्ताच्या ड्रिपमध्ये',
    inRecord: 'आत्ताच्या नोंदीत',
    // DESIGN (result-v12-final, NUDGE)
    nudge: 'आधी एवढं सांगा, मग पुढे जाऊया',
    // DESIGN (result-v12-final): the mic, before and while listening
    micIdle: 'माइक दाबा आणि सांगा',
    micListening: 'बोला — साथी ऐकतोय',
    // DESIGN (result-v12-final): nothing heard
    nothingHeard: 'काही ऐकू आलं नाही. माइक परत दाबा आणि सांगा.',
    // DESIGN (result-v12-final): his words read back before they are kept
    youSaid: 'तुम्ही म्हणालात',
    yesRight: 'हो, बरोबर',
    sayAgain: 'पुन्हा बोला',
    // DESIGN (result-v12-final, qslot): the slot after he let it go, and the way back
    later: 'नंतर सांगायचं ठेवलं.',
    tellNow: 'आता सांगतो',
    // DESIGN (draft v13, qslot done): the answer itself is on the product above, said once
    answered: 'साथीचा प्रश्न',
    answerAbove: 'उत्तर वर औषधाजवळ जोडलं',
    // PROPOSED (Marathi): the line on the product row
    rowLabel: 'कशासाठी',
    // PROPOSED (Marathi): a spoken answer whose words this person may not hear
    spokenWithheld: 'बोलून सांगितलं',
} as const;

/**
 * What the product row says the product was for, exactly as stored: a chip's own words (or its name from the table, should the
 * words be missing), his spoken words in quotes, or — when he may not hear the record — only that it was told by voice.
 */
export function purposeAnswerText(answer: { answerMode: string; response: string | null; responseWithheld: boolean; answerCode: string | null }): string | null {
    if (answer.answerMode === 'voice') {
        if (answer.responseWithheld || !answer.response?.trim()) return PRODUCT_PURPOSE_MR.spokenWithheld;
        return `“${answer.response.trim()}”`;
    }
    if (answer.answerCode === PURPOSE_UNKNOWN_CODE) return PRODUCT_PURPOSE_MR.unknown;
    return answer.response?.trim() || (answer.answerCode ? TARGET_NAMES_MR[answer.answerCode] ?? cropUseName(answer.answerCode) ?? null : null);
}
