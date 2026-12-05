/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A6, A7) - the few words आढावा adds where ONE record over
 * several plots shows on a plot. Every one is PROPOSED (Marathi and English) and awaits the founder; "३ प्लॉट" is the
 * app's own form and "वेळेवर" its own word.
 */
import { plotCountText } from '../../context/components/plotSelectorRules';
import { digitsFor } from '../../../shared/utils/marathiDigits';

type Lang = string | null | undefined;
const isEn = (language: Lang): boolean => language === 'en';

const WORDS = {
    mr: {
        thisPlot: 'या प्लॉटवर', schedule: 'शेड्यूल', onTime: 'वेळेवर', early: 'लवकर', late: 'उशिरा',
        scheduleHeldBack: 'शेड्यूल: बदल सर्व्हरवर पोहोचल्यावर पुन्हा दिसेल.',
    },
    en: {
        thisPlot: 'This plot', schedule: 'Schedule', onTime: 'on time', early: 'early', late: 'late',
        scheduleHeldBack: 'Schedule: shows again after your change reaches the server.',
    },
} as const;

export const contextWords = (language: Lang) => WORDS[isEn(language) ? 'en' : 'mr'];

/** "३ प्लॉट एकत्र": the small mark on a value or a time that belongs to the whole record. */
export const sharedTagText = (plots: number, language: Lang): string =>
    `${plotCountText(plots, language)} ${isEn(language) ? 'together' : 'एकत्र'}`;

/** Up to this many plots are named as the place of a to-do or a note; more are counted. */
export const NAMED_PLOTS_MAX = 3;

/** What a plot's card and day say of such a record: it is one, and its amounts are for all its plots. */
export const oneRecordText = (plots: number, language: Lang): string => (isEn(language)
    ? `One record for ${plotCountText(plots, language)} · amounts are for all of them together`
    : `${plotCountText(plots, language)}ची एकच नोंद · आकडे सगळ्यांचे मिळून`);

/**
 * A work line's verdict in words; '' for one that is not a verdict ("Unscheduled", or anything unknown). The number of
 * days is said only when the server gave one.
 */
export function verdictText(outcome: string, deltaDays: number | undefined, language: Lang): string {
    const w = contextWords(language);
    if (outcome === 'OnTime') return w.onTime;
    if (outcome !== 'Early' && outcome !== 'Late') return '';
    const word = outcome === 'Early' ? w.early : w.late;
    const days = Math.abs(deltaDays ?? 0);
    if (days === 0) return word;
    return isEn(language) ? `${days} ${days === 1 ? 'day' : 'days'} ${word}` : `${digitsFor(days, language)} दिवस ${word}`;
}
