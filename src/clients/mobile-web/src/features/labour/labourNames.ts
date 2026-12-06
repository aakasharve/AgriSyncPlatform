/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G27 / G65 (B3) - a person's name in the screen's language, FOR DISPLAY: in Marathi the Marathi name he saved himself,
 * otherwise the name as entered. Nothing is ever transliterated (P4), and the stored name stays what identity is matched on.
 *
 * (fix round 1) A person the server cannot name arrives with NO name (""), and initial "?": the screen says अज्ञात / Unknown, never
 * a blank. The server before that one sends a stand-in instead ("Worker", "Worker 1a2b3c4d"): the same.
 */
import { approvalWords } from '../approval/approvalWords';

interface Named {
    name: string;
    nameMr?: string;
    initial: string;
}

/** The stand-in the server used before it sent no name (`GetLabourDataHandler`: "Worker", "Worker" + the first 8 of the id). */
const SERVER_STAND_IN = /^Worker( [0-9a-f]{8})?$/i;

/** No name to show: blank, or the server's old stand-in. */
export const isNameless = (name: string | null | undefined): boolean => {
    const shown = (name ?? '').trim();
    return shown === '' || SERVER_STAND_IN.test(shown);
};

/** The word for a person nobody named, in the screen's language (the app's existing word). */
export const unknownPersonIn = (language: string | null | undefined): string => approvalWords(language === 'en' ? 'en' : 'mr').unknownPerson;

const nameShown = (person: Pick<Named, 'name' | 'nameMr'>, language: string | null | undefined): string | undefined =>
    (language !== 'en' && person.nameMr) || person.name;

/** Does this person have no name to show on this screen? */
export const personIsNameless = (person: Pick<Named, 'name' | 'nameMr'>, language: string | null | undefined): boolean =>
    isNameless(nameShown(person, language));

export function personNameIn(person: Pick<Named, 'name' | 'nameMr'>, language: string | null | undefined): string {
    return personIsNameless(person, language) ? unknownPersonIn(language) : (nameShown(person, language) as string);
}

/** A bare name (a register row, the farm's list) for display: the name, or the word for a person nobody named. */
export const plainNameIn = (name: string | null | undefined, language: string | null | undefined): string =>
    isNameless(name) ? unknownPersonIn(language) : (name as string).trim();

/** The first letter of a bare name, "?" for a person nobody named. */
export const plainInitialOf = (name: string | null | undefined): string =>
    isNameless(name) ? '?' : [...(name as string).trim()][0];

export function personInitialIn(person: Named, language: string | null | undefined): string {
    if (language !== 'en' && person.nameMr) return [...person.nameMr][0];
    return isNameless(person.name) ? '?' : person.initial;
}
