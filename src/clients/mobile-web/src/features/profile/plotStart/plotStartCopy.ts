/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane WIZARD-F2; founder pick F2, 2026-11-19)
 *
 * The words of the add-plot wizard's date question, Marathi first and an English twin. Every Marathi line here is PROPOSED (Marathi) until
 * the founder's reviewer reads it; the English twin is PROPOSED too. The date's own name per crop ("छाटणीची तारीख" ...) is the schedule
 * editor's own (`DAY_ZERO_LABEL`), reused so the two screens call the same day by the same name.
 */
import { DAY_ZERO_LABEL, SC } from '../../scheduler/schedulePage/scheduleCopy';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import type { PlantingDateProblem, PlantingWordKey } from './plotStartChoice';
import { MAX_YEARS_BACK } from './plotStartChoice';

export type PlotStartLanguage = 'mr' | 'en';

/** The act, as the crop's own word: "ही छाटणी केव्हा केली?" */
const ACT_WORD: Readonly<Record<PlantingWordKey, Readonly<Record<PlotStartLanguage, string>>>> = {
    PLANTING: { mr: 'लागवड', en: 'planting' }, // PROPOSED
    PRUNING: { mr: 'छाटणी', en: 'pruning' }, // PROPOSED
    SOWING: { mr: 'पेरणी', en: 'sowing' }, // PROPOSED
    TRANSPLANTING: { mr: 'पुनर्लागवड', en: 'replanting' }, // PROPOSED
};

const DATE_LABEL_EN: Readonly<Record<PlantingWordKey, string>> = {
    PLANTING: 'Planting date', // PROPOSED
    PRUNING: 'Pruning date', // PROPOSED
    SOWING: 'Sowing date', // PROPOSED
    TRANSPLANTING: 'Replanting date', // PROPOSED
};

export interface PlotStartWords {
    question: string;
    dateLabel: string;
    today: string;
    earlier: string;
    dayToday: (n: number) => string;
    problem: (kind: PlantingDateProblem) => string;
    scheduleTitle: string;
    checkedBy: string;
    changeLater: string;
    noChecked: string;
    // R16 P1 (founder-approved picture, 16 Dec)
    whyTitle: string;
    whyLines: readonly string[];
    weekdays: readonly string[];
    monthName: (month0: number) => string;
    monthShort: (month0: number) => string;
    year: (y: number) => string;
    prevMonth: string;
    nextMonth: string;
    day1: string;
    todayCell: string;
    dayN: (n: number) => string;
    /** "छाटणी: ९ नोव्हें · आज पिकाचा दिवस ११" */
    resultLine: (dateKey: string, n: number) => string;
    calendarHint: string;
    // R16 L5 (founder picture r16-prep, approved 16 Dec) - land preparation before day 1.
    preparing: string;
    pickDayOne: string;
    pickPrep: string;
    prepCell: string;
    legendDayOne: string;
    legendPrep: string;
    legendToday: string;
    /** "तयारी: २४ नोव्हें ते १ डिसें · ८ दिवस. या दिवसांचं काम आणि खर्च याच पिकाचा." */
    prepRange: (fromKey: string, toKey: string, days: number) => string;
    /** "तयारी सुरू: ११ डिसें" */
    prepStarted: (dateKey: string) => string;
    prepAfterDayOne: string;
    scheduleAfterDayOne: string;
    /** The plot card's chip while in preparation: "तयारी · दिवस ५". */
    prepChip: (n: number) => string;
    /** The plot card's one question: "लागवड झाली? दिवस १ निवडा". */
    askDayOne: string;
    dayOneSave: string;
    dayOneCancel: string;
    dayOneNotSent: string;
}

const MONTHS_MR = ['जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'] as const; // PROPOSED (Marathi)
const MONTHS_MR_SHORT = ['जाने', 'फेब्रु', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑग', 'सप्टें', 'ऑक्टो', 'नोव्हें', 'डिसें'] as const; // PROPOSED (Marathi)
const WEEKDAYS_MR = ['रवि', 'सोम', 'मंगळ', 'बुध', 'गुरु', 'शुक्र', 'शनि'] as const; // PROPOSED (Marathi)
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** "२४ नोव्हें" / "24 Nov" - a day key as the calendar's lines say it. */
const shortDate = (dateKey: string, language: string | null | undefined): string => {
    const [, m, d] = dateKey.split('-').map(Number);
    return `${digitsFor(d, language)} ${language === 'en' ? MONTHS_EN[m - 1].slice(0, 3) : MONTHS_MR_SHORT[m - 1]}`;
};

export function plotStartWords(language: string | null | undefined, word: PlantingWordKey): PlotStartWords {
    const en = language === 'en';
    const lang: PlotStartLanguage = en ? 'en' : 'mr';
    const act = ACT_WORD[word][lang];
    return {
        question: en ? `When was this ${act} done?` : `ही ${act} केव्हा केली?`,
        dateLabel: en ? DATE_LABEL_EN[word] : DAY_ZERO_LABEL[word] ?? DAY_ZERO_LABEL.PLANTING,
        today: en ? 'Today' : 'आज',
        earlier: en ? 'Earlier' : 'आधी केली',
        // The same count the schedule tab shows; digits follow the screen's language (Devanagari in Marathi).
        dayToday: n => (en ? `Day ${n} today` : `आज दिवस ${digitsFor(n, language)}`),
        problem: kind => {
            if (kind === 'future') return en ? 'Pick a date up to today' : 'आजपर्यंतची तारीख निवडा';
            if (kind === 'too-old') {
                return en ? `A date older than ${MAX_YEARS_BACK} years is not accepted` : `${digitsFor(MAX_YEARS_BACK, language)} वर्षांपेक्षा जुनी तारीख चालत नाही`;
            }
            return en ? 'Pick a complete date' : 'पूर्ण तारीख निवडा';
        },
        scheduleTitle: en ? 'Schedule will start by itself' : 'शेड्यूल आपोआप लागेल',
        // UI-9a item 9: Marathi mode reads the SAME words as the schedule page's check badge (`SC.checkedByShramSafal`), not the Latin brand name.
        checkedBy: en ? 'Checked by ShramSafal' : SC.checkedByShramSafal,
        changeLater: en ? 'To change it, use the Schedule tab later' : 'बदलायचं असेल तर नंतर शेड्यूल टॅबमध्ये',
        noChecked: en
            ? 'No checked schedule for this crop yet; the plot will be made without a schedule'
            : 'या पिकासाठी अजून तपासलेलं शेड्यूल नाही, प्लॉट शेड्यूलशिवाय बनेल',
        // PROPOSED (Marathi): the blue box before the question, the words of the founder-approved picture (r16-dayone).
        whyTitle: en ? 'Why does the crop need a day 1?' : 'पिकाचा दिवस १ का लागतो?',
        whyLines: en
            ? [
                `The day you did the ${act} is the crop's day 1. The crop's days are counted from it:`,
                'Schedule jobs (fertiliser, spray) are reminded on the right day',
                'Each plot shows which day it is on today',
            ]
            : [
                `ज्या दिवशी ${act} केली, तो पिकाचा दिवस १. त्या दिवसापासून पिकाचे दिवस मोजले जातात:`,
                'शेड्यूलमधली कामं (खत, फवारणी) योग्य दिवशी आठवतात', // R16: one word, शेड्यूल (item 9)
                'प्रत्येक प्लॉटवर “आज दिवस किती” दिसतो',
            ],
        weekdays: en ? WEEKDAYS_EN : WEEKDAYS_MR,
        monthName: m => (en ? MONTHS_EN[m] : MONTHS_MR[m]),
        monthShort: m => (en ? MONTHS_EN[m].slice(0, 3) : MONTHS_MR_SHORT[m]),
        year: y => digitsFor(y, language),
        prevMonth: en ? 'Previous month' : 'मागचा महिना',
        nextMonth: en ? 'Next month' : 'पुढचा महिना',
        day1: en ? 'Day 1' : 'दिवस १',
        todayCell: en ? 'Today' : 'आज',
        dayN: n => (en ? `Day ${n}` : `दिवस ${digitsFor(n, language)}`),
        resultLine: (dateKey, n) => {
            const [, m, d] = dateKey.split('-').map(Number);
            const date = `${digitsFor(d, language)} ${en ? MONTHS_EN[m - 1].slice(0, 3) : MONTHS_MR_SHORT[m - 1]}`;
            return en
                ? `${act[0].toUpperCase()}${act.slice(1)}: ${date} · today is day ${n} of the crop`
                : `${act}: ${date} · आज पिकाचा दिवस ${digitsFor(n, language)}`;
        },
        calendarHint: en ? 'Tap the day on the calendar' : 'खाली तारीख दाबा',
        // PROPOSED (Marathi): R16 L5, the words of the founder-approved pictures r16-dayone / r16-prep (16 Dec); English twins PROPOSED.
        preparing: en ? 'Not yet — the land is being prepared' : 'अजून नाही — जमिनीची तयारी चालू आहे',
        pickDayOne: en ? 'Pick day 1' : 'दिवस १ निवडा',
        pickPrep: en ? 'Pick preparation start' : 'तयारी सुरू निवडा',
        prepCell: en ? 'Prep' : 'तयारी',
        legendDayOne: en ? 'Day 1' : 'दिवस १',
        legendPrep: en ? 'Preparation days' : 'तयारीचे दिवस',
        legendToday: en ? 'Today' : 'आज',
        prepRange: (fromKey, toKey, days) => (en
            ? `Preparation: ${shortDate(fromKey, language)} to ${shortDate(toKey, language)} · ${days} ${days === 1 ? 'day' : 'days'}. The work and money of these days belong to this crop.`
            : `तयारी: ${shortDate(fromKey, language)} ते ${shortDate(toKey, language)} · ${digitsFor(days, language)} दिवस. या दिवसांचं काम आणि खर्च याच पिकाचा.`),
        prepStarted: dateKey => (en ? `Preparation started: ${shortDate(dateKey, language)}` : `तयारी सुरू: ${shortDate(dateKey, language)}`),
        prepAfterDayOne: en ? `Preparation must start before the ${act}.` : `तयारी ${act.endsWith('ी') ? act : `${act}ी`}च्या आधी सुरू झालेली हवी.`,
        scheduleAfterDayOne: en ? 'The schedule will start by itself once day 1 is picked' : 'दिवस १ निवडल्यावर शेड्यूल आपोआप लागेल',
        prepChip: n => (en ? `Preparation · day ${n}` : `तयारी · दिवस ${digitsFor(n, language)}`),
        askDayOne: en ? `${act[0].toUpperCase()}${act.slice(1)} done? Pick day 1` : `${act} झाली? दिवस १ निवडा`,
        dayOneSave: en ? 'Save day 1' : 'दिवस १ जतन करा',
        dayOneCancel: en ? 'Cancel' : 'रद्द',
        dayOneNotSent: en ? 'Day 1 could not be saved. Try again.' : 'दिवस १ जतन झाला नाही. पुन्हा करा.',
    };
}
