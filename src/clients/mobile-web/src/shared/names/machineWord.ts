/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audit 29 Nov, lane L4a (finding D14; round 3, review M4) - the ONE rule for a machine's own word, for a machinery row whose `type`
 * has no name on a screen (missing, "unknown", or a kind the screen does not know).
 *
 *   - HIS word for the machine first (`implement`: "पंप", "ब्लोअर"), else the server's fuller word (`machineKind`: "blower").
 *   - The stand-in kinds "other" and "unknown" are not a machine's name.
 *   - The language rule of the farmer screens: in Marathi mode a word with no Marathi in it ("blower") is NOT shown; in English mode
 *     the word is shown as it was said.
 *
 * Every screen that names a machine reads this, so the same row cannot read "blower" on one Marathi screen and nothing on another.
 * Returns '' when the row has no word: the caller then keeps exactly what it showed before.
 */
const LATIN = /[A-Za-z]/;
const DEVANAGARI = /[ऀ-ॿ]/;
const NOT_A_NAME = new Set(['other', 'unknown']);

const inLanguage = (text: unknown, language: string | null | undefined): string => {
    const word = typeof text === 'string' ? text.trim() : '';
    if (language === 'en') return word;
    return LATIN.test(word) && !DEVANAGARI.test(word) ? '' : word;
};

export interface MachineWords {
    implement?: string | null;
    machineKind?: string | null;
}

/** The machine's own word in this language ('mr' unless 'en'), or '' when the row has none that may be shown. */
export function saidMachineWord(row: MachineWords | null | undefined, language: string | null | undefined): string {
    if (!row) return '';
    const own = inLanguage(row.implement, language);
    if (own && !NOT_A_NAME.has(own.toLowerCase())) return own;
    const kind = typeof row.machineKind === 'string' ? row.machineKind.trim() : '';
    return kind && !NOT_A_NAME.has(kind.toLowerCase()) ? inLanguage(kind, language) : '';
}

/** Does this `type` say WHICH machine it was? A missing type and the stand-in "unknown" do not. */
export const namesNoMachine = (type: string | null | undefined): boolean => !type || type.trim().toLowerCase() === 'unknown';
