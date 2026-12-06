/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D7) — A RATE IS NOT A WAGE.
 *
 * A rate he stated is shown AS A RATE: its amount and what it is per ("₹50 प्रति वेल"), read-only, beside the row's own
 * values. It is never shown as a wage ("प्रत्येकी"), never added into a wage, a cost or any total, and never multiplied by a
 * headcount (NO-MULTIPLY, ADR 0023). Whether a rate is also the day wage is the SERVER's rule; this phone never decides it.
 *
 * The words themselves live with the result screen's other words (`resultStrings.ts`, Marathi and its English twin, all
 * PROPOSED). This file only says which word goes with which basis. A basis this phone does not know (`other`, or a newer
 * word) has no word: the caller shows the amount with the plain rate word and no unit — nothing is guessed.
 */
import { resultStr, type ResultStr } from './resultStrings';

const BASIS_KEY: Readonly<Record<string, keyof ResultStr>> = {
    per_person_day: 'ratePerPersonDay',
    per_vine: 'ratePerVine',
    per_row: 'ratePerRow',
    per_acre: 'ratePerAcre',
    lump_sum: 'rateLumpSum',
};

/** What a rate is per, in this language; `''` for no basis, `other`, or any word this phone does not know (no guess). */
export function rateBasisWords(basis: string | undefined | null, language: string | undefined): string {
    if (typeof basis !== 'string' || !Object.prototype.hasOwnProperty.call(BASIS_KEY, basis)) return '';
    return resultStr(language)[BASIS_KEY[basis]] as string;
}

/** Does this rate state the same thing as a wage per person per day? Only then may it be left out beside an equal stated wage. */
export const rateIsPerPersonDay = (basis: string | undefined | null): boolean => !basis || basis === 'per_person_day';
