/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18, D-19, D-41) - every word of the money questions, one language at a
 * time. The founder's own approved Marathi (D-39: the question, समान वाटा / वेगळी वाटणी / नंतर ठरवू, the plot notice,
 * वाटणी बाकी; D-19: बिल पाहा) is marked; ALL OTHER words are PROPOSED (Marathi and English). Marathi mode writes its
 * digits in Devanagari (D-123b). What a person typed (a plot's name, a shop) is shown as typed.
 */
import { SANS } from '../../../shared/components/ui/placeUi';
import { workTypeNameIn } from '../../../shared/names/namesIn';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { toPaise } from '../confirmedSplits';
import type { MoneyCategory } from '../finance.types';
import { categoryLabel } from '../moneyLabels';
import type { CustomProblem, SharedPlot, SplitState } from './sharedExpense';
import type { BillUploadState } from './entryBills';

export type QLang = 'mr' | 'en';
export const questionLang = (language: string | null | undefined): QLang => (language === 'en' ? 'en' : 'mr');
export const fontFor = (lang: QLang): string => (lang === 'en' ? "'DM Sans', sans-serif" : SANS);

/** ₹ the Indian way, with paise only when there are paise (a part of ₹1,000 over three plots is ₹333.34). */
export function amountIn(amount: number, lang: QLang): string {
    const paise = toPaise(amount);
    const text = paise % 100 === 0
        ? (paise / 100).toLocaleString('en-IN')
        : (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `₹${digitsFor(text, lang)}`;
}

export const countIn = (n: number, lang: QLang): string => digitsFor(n, lang);

/** `२७ ऑक्टोबर` / `27 October` from a `YYYY-MM-DD` day or an instant; the year only when it is not this year. */
export function dayIn(value: string | undefined, lang: QLang): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
    if (!m) return '';
    const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    const thisYear = Number(m[1]) === new Date().getUTCFullYear();
    return digitsFor(new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : 'mr-IN-u-nu-latn', {
        // Every option written out (no spread): the clock sweep must be able to read that none of them is a time.
        day: 'numeric', month: 'long', year: thisYear ? undefined : 'numeric', timeZone: 'UTC',
    }).format(date), lang);
}

export function listIn(items: readonly string[], lang: QLang): string {
    if (items.length < 2) return items.join('');
    return `${items.slice(0, -1).join(', ')} ${lang === 'en' ? 'and' : 'आणि'} ${items[items.length - 1]}`;
}

const CATEGORY_EN: Record<MoneyCategory, string> = {
    Labour: 'Wages', Input: 'Fertiliser and chemicals', Machinery: 'Machinery', Transport: 'Transport',
    Repair: 'Repair', Fuel: 'Fuel', Electricity: 'Electricity', Other: 'Other',
};
export const categoryIn = (category: MoneyCategory, lang: QLang): string => (lang === 'en' ? CATEGORY_EN[category] : categoryLabel(category));

/** The phone's own money keys, which stand in the note when nothing else was said. Never shown. */
export const isSourceKey = (note: string): boolean => /^[0-9a-f-]{8,}:\S+$/i.test(note) || /^\S+:(labour|input|machinery|activity-expense):\S+$/.test(note);

/** What the entry was for, when it can be said in this language; else ''. */
export function noteIn(note: string | undefined, lang: QLang): string {
    const text = (note ?? '').trim();
    return !text || isSourceKey(text) ? '' : workTypeNameIn(text, lang, { strict: true });
}

export function plotNameIn(plot: SharedPlot | undefined, lang: QLang): string {
    const name = (plot?.name ?? '').trim();
    return name && name !== 'Unknown Plot' ? name : lang === 'en' ? 'Unnamed plot' : 'नाव नसलेला प्लॉट';
}

const MR = {
    close: 'बंद करा',
    // ── the split (D-39) ──
    splitTitle: 'खर्चाची वाटणी',
    question: (amount: string, count: number) => (count === 2
        ? `${amount} दोन्ही प्लॉटसाठी आहेत. खर्च कसा वाटायचा?` // founder's words (D-39)
        : `${amount} या ${countIn(count, 'mr')} प्लॉटसाठी आहेत. खर्च कसा वाटायचा?`),
    equal: 'समान वाटा', // founder's words
    custom: 'वेगळी वाटणी', // founder's words
    later: 'नंतर ठरवू', // founder's words
    equalHint: 'समान वाटा ही फक्त सूचना आहे. नक्की केल्यावरच लागू होईल.',
    confirm: 'ही वाटणी नक्की करा',
    propose: 'ही वाटणी सुचवा',
    confirmNote: 'नक्की केलेली वाटणी बदलता येत नाही. खर्चाची रक्कम बदलली तरच पुन्हा वाटता येते.',
    proposeNote: 'मालकांनी नक्की केल्यावरच प्लॉटच्या खर्चात धरली जाईल. ही सूचना सध्या फक्त या फोनवर राहते; दुसऱ्या फोनवर जात नाही.',
    proposedBy: (name?: string) => (name ? `${name} यांनी या फोनवर सुचवलेली वाटणी` : 'या फोनवर सुचवलेली वाटणी'),
    amountFor: (plot: string) => `${plot} - रक्कम`,
    rest: 'उरलेली रक्कम',
    problem: {
        incomplete: () => 'प्रत्येक प्लॉटची रक्कम भरा.',
        over: (whole: string) => `बेरीज ${whole} पेक्षा जास्त होते.`,
        under: (whole: string) => `बेरीज ${whole} होत नाही.`,
        'not-positive': () => 'प्रत्येक प्लॉटची रक्कम ० पेक्षा जास्त हवी.',
    } satisfies Record<CustomProblem, (whole: string) => string>,
    untilThen: 'वाटणी होईपर्यंत हा खर्च संपूर्ण शेतात एकदाच धरला आहे; कोणत्याही प्लॉटच्या खर्चात नाही.',
    failed: 'जतन झालं नाही. पुन्हा प्रयत्न करा.',
    state: {
        pending: 'वाटणी बाकी', // founder's words
        waiting: 'वाटणी पाठवायची बाकी',
        sent: 'वाटणी सर्व्हरवर पोहोचली',
        confirmed: 'वाटणी झाली',
        refused: 'वाटणी स्वीकारली नाही',
        standing: 'वाटणी आधीच झाली आहे',
        outdated: 'रक्कम बदलली - वाटणी धरलेली नाही',
    } satisfies Record<SplitState, string>,
    stateNote: {
        waiting: 'ही वाटणी या फोनवर नक्की झाली आहे. सर्व्हरकडून आल्यावर प्लॉटच्या खर्चात धरली जाईल.',
        sent: 'सर्व्हरने वाटणी घेतली. ती फोनवर परत आल्यावर प्लॉटच्या खर्चात धरली जाईल.',
        standing: 'या खर्चाची वाटणी आधीच झाली आहे, म्हणून ही नवी वाटणी घेतली नाही. आधीची वाटणी सर्व्हरकडून आल्यावर दिसेल.',
        refused: 'सर्व्हरने ही वाटणी घेतली नाही. पुन्हा वाटा.',
        refusedPlot: 'वाटणीत या नोंदीत नसलेला प्लॉट होता, म्हणून सर्व्हरने ती घेतली नाही.',
        refusedUndecided: 'या नोंदीचा प्लॉट ठरलेला नव्हता, म्हणून सर्व्हरने वाटणी घेतली नाही.',
        notDecided: 'या नोंदीचा प्लॉट ठरलेला नाही.',
        waitingNowhere: 'ही वाटणी कोणत्याही प्लॉटच्या खर्चात धरलेली नाही.',
        placeFirst: 'आधी कोणता प्लॉट ते सांगा, मग खर्च वाटता येईल.',
        ownNotTaken: 'या फोनवरून पाठवलेली वेगळी वाटणी घेतली गेली नाही. ही आधी झालेली वाटणी लागू आहे.',
        outdated: 'वाटणीनंतर खर्चाची रक्कम बदलली, म्हणून आधीची वाटणी कोणत्याही प्लॉटमध्ये धरलेली नाही. नवी रक्कम पुन्हा वाटा.',
    },
    splitIt: 'वाटणी करा',
    splitAgain: 'पुन्हा वाटा',
    suggestIt: 'वाटणी सुचवा',
    seeSplit: 'वाटणी पाहा',
    suggestionWaiting: 'सूचना आली आहे',
    splitBy: (who: string | undefined, when: string) => (who ? `वाटणी केली: ${who} · ${when}` : `वाटणी केली: ${when}`),
    plotNotice: 'या प्लॉटच्या खर्चाची वाटणी बाकी आहे.', // founder's words
    plotExcludes: 'या प्लॉटच्या बेरजेत त्याचा वाटा धरलेला नाही.',
    partOf: (whole: string) => `वाटणीतील या प्लॉटचा वाटा · पूर्ण खर्च ${whole}`,
    homeSplits: (n: number) => `वाटणी बाकी: ${countIn(n, 'mr')} खर्च`,
    // ── a possible repeat (D-18) ──
    homeRepeats: (n: number) => `दोनदा नोंद असू शकते: ${countIn(n, 'mr')}`,
    repeatChip: 'दोनदा नोंद असू शकते',
    compare: 'दोन्ही पाहा',
    repeatTitle: 'ही त्याच खरेदीची नोंद आहे का?',
    repeatNote: 'दोन्ही नोंदी जतन आहेत. तुम्ही सांगेपर्यंत दोन्ही बेरजेत धरल्या आहेत.',
    serverFlag: 'सर्व्हरनेही ही दुहेरी असू शकते असं कळवलं.',
    earlier: 'आधीची नोंद',
    newer: 'नवी नोंद',
    fromBill: 'बिलातून',
    noBill: 'बिल जोडलेलं नाही',
    same: 'एकच खरेदी',
    separate: 'दोन वेगळ्या खरेद्या',
    which: 'कोणती नोंद धरायची? दुसरी नोंद ₹० होईल; ती पुसली जाणार नाही.',
    keepThis: 'ही नोंद धरा',
    back: 'मागे',
    ownerDecides: 'एकच खरेदी असेल तर ते मालकांनी ठरवायचं.',
    separateLocal: '"दोन वेगळ्या" हे उत्तर सध्या फक्त या फोनवर लक्षात राहतं.',
    countedElsewhere: 'तीच खरेदी दुसऱ्या नोंदीत धरली',
    repeatSending: 'सर्व्हरच्या उत्तराची वाट पाहत आहे. उत्तर येईपर्यंत दोन्ही नोंदी बेरजेत धरल्या आहेत.',
    repeatFailed: 'हे अजून झालं नाही: दुसरी नोंद ₹० झालेली नाही. दोन्ही नोंदी बेरजेत धरल्या आहेत.',
    retry: 'पुन्हा पाठवा',
    chooseAgain: 'कोणती धरायची ते पुन्हा निवडा',
    keeping: 'धरायची निवडलेली नोंद',
    sendingChip: 'सर्व्हरच्या उत्तराची वाट',
    failedChip: 'दुहेरी नोंद काढणं झालं नाही',
    keepOtherForSplit: 'दुसऱ्या नोंदीवर प्लॉटची वाटणी आहे. ती जाऊ नये म्हणून तीच नोंद धरा.',
    keepOtherForPlots: 'दुसऱ्या नोंदीवर प्लॉटची माहिती आहे. ती जाऊ नये म्हणून तीच नोंद धरा.',
    keepNotLeaving: 'ही नोंद स्वतःच काढली जात आहे, म्हणून ती धरता येत नाही.',
    sameAsTitle: 'ही कोणत्या नोंदीची पुन्हा नोंद आहे?',
    sameAsNone: 'तुलना करण्यासारखी दुसरी खर्च नोंद सापडली नाही.',
    thisOne: 'हीच नोंद',
    markDouble: 'दुहेरी नोंद म्हणून काढा',
    // ── the bill (D-19, D-41) ──
    viewBill: 'बिल पाहा', // founder's words (D-19)
    addBill: 'बिल जोडा',
    billTitle: 'बिल',
    addNote: 'बिल याच खर्चाला जोडलं जाईल. नवा खर्च तयार होणार नाही; रक्कम बदलणार नाही.',
    camera: 'फोटो काढा',
    chooseFile: 'फाइल निवडा',
    notYet: 'खर्च सर्व्हरवर पोहोचल्यावर बिल जोडता येईल.',
    upload: {
        'on-phone': 'फोनवर जतन - पाठवणे बाकी',
        'on-server': 'सर्व्हरवर जतन',
        attention: 'लक्ष हवं - पाठवता आलं नाही',
    } satisfies Record<BillUploadState, string>,
    attached: 'बिल या खर्चाला जोडलं.',
    attachFailed: 'फोटो ठेवता आला नाही. पुन्हा प्रयत्न करा.',
    shop: 'दुकान',
    lines: 'या बिलाच्या नोंदी',
    linesTotal: 'या नोंदींची बेरीज',
    openPhoto: 'पूर्ण फोटो पाहा',
    file: 'जोडलेली फाइल',
};

const EN: typeof MR = {
    close: 'Close',
    splitTitle: 'Splitting the expense',
    question: (amount, count) => (count === 2
        ? `${amount} is for both plots. How should the expense be split?`
        : `${amount} is for these ${count} plots. How should the expense be split?`),
    equal: 'Equal shares',
    custom: 'Different amounts',
    later: 'Decide later',
    equalHint: 'Equal shares are only a suggestion until they are confirmed.',
    confirm: 'Confirm this split',
    propose: 'Suggest this split',
    confirmNote: 'A confirmed split cannot be changed. It can be split again only if the amount of the expense changes.',
    proposeNote: 'It counts in the plot costs only after the owner confirms it. For now this suggestion stays on this phone only; other phones do not get it.',
    proposedBy: name => (name ? `Split suggested on this phone by ${name}` : 'Split suggested on this phone'),
    amountFor: plot => `${plot} - amount`,
    rest: 'The rest',
    problem: {
        incomplete: () => 'Enter an amount for each plot.',
        over: whole => `The parts add up to more than ${whole}.`,
        under: whole => `The parts do not add up to ${whole}.`,
        'not-positive': () => 'Each plot needs an amount above 0.',
    },
    untilThen: 'Until it is split, this expense is counted once in the farm total and in no plot total.',
    failed: 'Could not save. Try again.',
    state: {
        pending: 'Split pending',
        waiting: 'Split not on the server yet',
        sent: 'Split reached the server',
        confirmed: 'Split done',
        refused: 'Split not accepted',
        standing: 'Already split',
        outdated: 'Amount changed - split not counted',
    },
    stateNote: {
        waiting: 'This split is confirmed on this phone. It counts in the plot costs once the server sends it back.',
        sent: 'The server took the split. It counts in the plot costs once it comes back to this phone.',
        standing: 'This expense is already split, so this new split was not taken. The earlier one shows once the server sends it.',
        refused: 'The server did not take this split. Split it again.',
        refusedPlot: 'The split named a plot that is not in this record, so the server did not take it.',
        refusedUndecided: 'The plot of this entry was not decided, so the server did not take the split.',
        notDecided: 'The plot of this entry is not decided.',
        waitingNowhere: 'This split is counted in no plot\'s costs.',
        placeFirst: 'First say which plot; then it can be split.',
        ownNotTaken: 'The different split sent from this phone was not taken. This earlier split applies.',
        outdated: 'The amount changed after the split, so the earlier split is counted on no plot. Split the new amount again.',
    },
    splitIt: 'Split it',
    splitAgain: 'Split again',
    suggestIt: 'Suggest a split',
    seeSplit: 'See the split',
    suggestionWaiting: 'A suggestion is waiting',
    splitBy: (who, when) => (who ? `Split by ${who} · ${when}` : `Split on ${when}`),
    plotNotice: 'This plot has an expense that is not split yet.',
    plotExcludes: 'The plot total leaves its share out.',
    partOf: whole => `This plot's part of a split · full expense ${whole}`,
    homeSplits: n => (n === 1 ? '1 expense not split yet' : `${n} expenses not split yet`),
    homeRepeats: n => (n === 1 ? '1 possible double entry' : `${n} possible double entries`),
    repeatChip: 'May be entered twice',
    compare: 'Compare both',
    repeatTitle: 'Is this the same purchase?',
    repeatNote: 'Both entries are saved. Until you answer, both are counted.',
    serverFlag: 'The server also marked it as a possible repeat.',
    earlier: 'Earlier entry',
    newer: 'Newer entry',
    fromBill: 'From a bill',
    noBill: 'No bill attached',
    same: 'Same purchase',
    separate: 'Two separate purchases',
    which: 'Which entry should count? The other becomes ₹0; it is not deleted.',
    keepThis: 'Keep this one',
    back: 'Back',
    ownerDecides: 'If it is the same purchase, the owner decides that.',
    separateLocal: '"Two separate" is remembered on this phone only for now.',
    countedElsewhere: 'Counted in the other entry',
    repeatSending: 'Waiting for the server to answer. Until it does, both entries are counted.',
    repeatFailed: 'This is not done yet: the other entry has not become ₹0. Both entries are still counted.',
    retry: 'Send again',
    chooseAgain: 'Choose again which one counts',
    keeping: 'The entry chosen to keep',
    sendingChip: 'Waiting for the server',
    failedChip: 'Double entry not removed',
    keepOtherForSplit: 'The other entry carries the split between plots. Keep that one, so the split is not lost.',
    keepOtherForPlots: 'The other entry says which plots it was for. Keep that one, so that is not lost.',
    keepNotLeaving: 'This entry is itself being removed, so it cannot be the one kept.',
    sameAsTitle: 'Which entry is this a repeat of?',
    sameAsNone: 'No other expense entry to compare with.',
    thisOne: 'This one',
    markDouble: 'Remove as a double entry',
    viewBill: 'View bill',
    addBill: 'Attach bill',
    billTitle: 'Bill',
    addNote: 'The bill goes on this same expense. No new expense is made and no amount changes.',
    camera: 'Take a photo',
    chooseFile: 'Choose a file',
    notYet: 'A bill can be attached once the expense reaches the server.',
    upload: {
        'on-phone': 'Saved on this phone, waiting to upload',
        'on-server': 'Saved on the server',
        attention: 'Needs attention: not uploaded',
    },
    attached: 'Bill attached to this expense.',
    attachFailed: 'The photo could not be kept. Try again.',
    shop: 'Shop',
    lines: 'Entries on this bill',
    linesTotal: 'Total of these entries',
    openPhoto: 'Open the full photo',
    file: 'Attached file',
};

export const QUESTION_WORDS: Record<QLang, typeof MR> = { mr: MR, en: EN };
