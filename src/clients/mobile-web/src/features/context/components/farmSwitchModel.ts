/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 - R17 lane L1, the founder's farm switch "E" ("Quiet line, grouped", 17 Dec 2026).
 *
 * The pure parts of E, kept apart so they are tested without a screen:
 *  - `splitHereLine`: the line under the board writes the role word big in the farm's colour and the plots small in grey, so the one
 *    line the header already builds ("मालक · सर्व प्लॉट", `hereLineFor` in relationshipModel) is cut into those two parts.
 *  - `groupRowsByRole`: the farms screen stands the farms in groups by his role there, "मालक म्हणून" first, then सहमालक, कुटुंब,
 *    मुकादम, कामगार; a role word the list does not know comes after them, in its own group. Only groups that have a farm.
 *  - `farmInitial`: the first letter of a farm's name, as it is read (with its vowel sign and joined letters), for its round mark.
 *
 * The role words are the app's own (`relationshipCopy.role`, the same words `switcherRows` and `plainRoleWord` write); the only new
 * words are "म्हणून" and its English twin "As". PROPOSED wording: the prototype's, approved with E.
 */
import { relationshipCopy, toRelationshipLanguage } from '../../relationships/relationshipCopy';
import type { SwitcherRow } from '../../relationships/relationshipModel';

/** The separator `hereLineFor` puts between the role word and the plots. */
const HERE_SEPARATOR = ' · ';

export interface HereLineParts {
    role: string;
    /** "सर्व प्लॉट" / "2 प्लॉट" / "स्वतःचं काम"; null when only the role word is known (before /me/context answers). */
    scope: string | null;
}

/** "मालक · सर्व प्लॉट" -> { role: "मालक", scope: "सर्व प्लॉट" }; "कामगार" -> { role: "कामगार", scope: null }; nothing -> null. */
export function splitHereLine(hereLine: string | null | undefined): HereLineParts | null {
    const line = (hereLine ?? '').trim();
    if (!line) return null;
    const at = line.indexOf(HERE_SEPARATOR);
    if (at < 0) return { role: line, scope: null };
    const scope = line.slice(at + HERE_SEPARATOR.length).trim();
    return { role: line.slice(0, at).trim(), scope: scope || null };
}

/** The group heading: "मालक म्हणून" / "As Owner". */
export function groupHeading(roleWord: string, language: string | null | undefined): string {
    return toRelationshipLanguage(language) === 'en' ? `As ${roleWord}` : `${roleWord} म्हणून`;
}

export interface RoleGroup {
    /** The role word the group stands for, as the rows write it. */
    word: string;
    /** "मालक म्हणून" */
    heading: string;
    rows: SwitcherRow[];
}

/** The order of the groups: the owner first, then the people who share the farm, then the people who work on it. */
const ROLE_ORDER = ['Owner', 'CoOwner', 'Family', 'Mukadam', 'Worker'] as const;

/** The farms in groups by his role there, in ROLE_ORDER, then any other role word in the order it first appears. */
export function groupRowsByRole(rows: readonly SwitcherRow[], language: string | null | undefined): RoleGroup[] {
    const words = relationshipCopy(language).role;
    const known = ROLE_ORDER.map(key => words[key]).filter((w): w is string => !!w);
    const byWord = new Map<string, SwitcherRow[]>();
    for (const row of rows) {
        const list = byWord.get(row.word);
        if (list) list.push(row);
        else byWord.set(row.word, [row]);
    }
    const order = [...known.filter(w => byWord.has(w)), ...[...byWord.keys()].filter(w => !known.includes(w))];
    return order.map(word => ({ word, heading: groupHeading(word, language), rows: byWord.get(word)! }));
}

// A Devanagari letter: an independent vowel or a consonant (with its nukta), and the signs that belong to it.
const DEV_LETTER = '[\\u0904-\\u0939\\u0958-\\u0961\\u0972-\\u097F]\\u093C?';
const DEV_SIGNS = '[\\u0900-\\u0903\\u093A\\u093B\\u093E-\\u094C\\u094E\\u094F\\u0955-\\u0957\\u0962\\u0963]*';
// Joined letters (a consonant, then the virama, then the next) are read as one: "क्षि", not "क्".
const DEV_INITIAL = new RegExp(`^(?:${DEV_LETTER}\\u094D\\u200D?)*${DEV_LETTER}${DEV_SIGNS}`);

/** "पुरुषोत्तमशेत" -> "पु"; "क्षितिज" -> "क्षि"; "tanali" -> "T"; "" -> "" (never a made-up letter). */
export function farmInitial(name: string): string {
    const text = name.trim();
    if (!text) return '';
    const devanagari = DEV_INITIAL.exec(text);
    if (devanagari) return devanagari[0];
    const [first] = Array.from(text);
    return (first ?? '').toLocaleUpperCase();
}
