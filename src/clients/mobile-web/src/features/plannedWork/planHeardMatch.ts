/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; rule CTX-1, doctrine P4) - his own words for WHERE and for WHO,
 * tied to a real plot, the whole farm or a team member only when exactly ONE fits and nothing else in the words says otherwise.
 * Anything else is no match: the form shows the words as heard and he chooses. Strict on purpose - a missed match costs one tap, a
 * wrong one sends work to the wrong plot or the wrong man. Pure.
 */
import type { CropProfile } from '../../types';
import type { PlannedWorkAssigneeDto } from '../../infrastructure/api/plannedWorkDtos';
import { cropNameIn } from '../../shared/names/namesIn';
import { wordsOf } from './planHeard';

/** The invisible joiners a keyboard may put inside a Devanagari word are dropped before words are compared. */
const tokens = (text: string): string[] => wordsOf(text.normalize('NFC').replace(/\p{Cf}/gu, ''));

/** The endings Marathi hangs on a place name ("G2ला", "सोनाकात", "प्लॉटवर"). */
const PLACE_ENDINGS: readonly string[] = ['', 'च', 'ला', 'लाच', 'त', 'तच', 'तील', 'वर', 'वरच', 'वरील', 'मध्ये', 'मधे', 'मधील', 'चा', 'ची', 'चे', 'चं', 'च्या'];
/** The vowel a word may take before such an ending ("बागेत", "द्राक्षाच्या"). */
const STEMS: readonly string[] = ['ा', 'े', 'ी'];
/** Words that may stand beside a plot's name without changing which plot is meant. Any other word ("जवळ", "मागे", "नको", "आणि") = no match. */
const PLACE_FILLERS: ReadonlySet<string> = new Set(['मध्ये', 'मधे', 'वर', 'ला', 'त', 'च्या', 'चा', 'ची', 'चे', 'चं', 'मधील', 'वरील', 'मधल्या', 'मधला', 'त्या', 'ह्या', 'या', 'माझ्या', 'आपल्या', 'आमच्या', 'in', 'on', 'at', 'the', 'of', 'my', 'our']);
const PLACE_NOUNS: readonly string[] = ['प्लॉट', 'प्लाट', 'ब्लॉक', 'बाग', 'शेत', 'रान', 'वावर', 'plot', 'block', 'field'];
/** A plot named with ONE letter ("A", "अ") is also an ordinary word: it counts only said alone, or straight after one of these. */
const PLOT_WORDS: ReadonlySet<string> = new Set(['प्लॉट', 'प्लाट', 'ब्लॉक', 'plot', 'block']);
const ONE_LETTER = /^\p{L}\p{M}*$/u;
/** "संपूर्ण शेत": one of the first, then straight after it the farm itself (not the garden, not the plots). */
const WHOLE_WORDS: ReadonlySet<string> = new Set(['संपूर्ण', 'पूर्ण', 'सगळं', 'सगळे', 'सगळ्या', 'सगळ्याच', 'सर्व', 'अख्खं', 'अख्ख्या', 'आख्खं', 'आख्ख्या', 'whole', 'entire']);
const FARM_WORDS: readonly string[] = ['शेत', 'farm'];

/** "To him" / "by him", the commonest way work is handed over ("रमेशला", "रमेशने"). */
const GIVING_ENDINGS: readonly string[] = ['ला', 'लाच', 'ने', 'नं'];
/**
 * The other endings a name may carry. "ना" and "नी" are no ending ("रवीना" is not रवी, "शिवानी" is not शिवा), nor "ांना" and "ांनी"
 * ("सुनीलांना" is also "to सुनीला").
 */
const OTHER_ENDINGS: readonly string[] = ['च', 'कडे', 'कडून', 'ंना', 'ंनी'];
/** After a member's FULL name of two words or more, all of them. */
const FULL_NAME_ENDINGS: readonly string[] = [...OTHER_ENDINGS, ...GIVING_ENDINGS];
/** A shorter name takes no ending at all ("काकडे" is a surname, not का + कडे; "माने" is not मा + ने). */
const SHORTEST_ENDED_NAME = 3;
/** One name word ending so takes no giving ending: "रामाला" is also "to राम", and "सुशीला", "अनिला" are other names. */
const NO_GIVING_AFTER: readonly string[] = ['ा', 'ि', 'ी'];
/**
 * Names that "ला" turns into a different person's name ("श्यामला", "प्रेमला"), as it does most names ending in a short "ु"
 * ("मंजुला", "मधुला"): one such word takes no "ला" / "लाच". The list is kept by hand and is not complete.
 */
const LA_MAKES_ANOTHER_NAME: ReadonlySet<string> = new Set(['श्याम', 'वत्स', 'प्रेम', 'हेम', 'अंशू', 'मंजू', 'अंजू']);
const takesNoLa = (base: string): boolean => base.endsWith('ु') || LA_MAKES_ANOTHER_NAME.has(base);
/** Words that may stand beside a name. No lone "ला", "ने", "ना", "नी" or "कडे": each can be the rest of another person's name. */
const PERSON_FILLERS: ReadonlySet<string> = new Set(['कडून', 'यांना', 'यांनी', 'यांच्याकडे', 'to', 'the']);
/** Written before a name, but not that person's own name: never enough alone. */
const HONORIFICS: ReadonlySet<string> = new Set(['श्री', 'श्रीमती', 'सौ', 'कु', 'डॉ', 'shri', 'smt', 'mr', 'mrs', 'ms', 'dr']);
const SELF: ReadonlySet<string> = new Set(['मी', 'मीच', 'मला', 'स्वतः', 'स्वतःच', 'स्वत', 'मी स्वतः', 'मी स्वतःच', 'मी स्वत', 'me', 'myself', 'i']);
/** A seat said instead of a name. The bare "कामगार" may mean many, so it names nobody; no word here means an owner. */
const SEAT_WORDS: Readonly<Record<string, readonly string[]>> = {
    Mukadam: ['मुकादम', 'मुकादमाला', 'मुकादमालाच', 'मुकादमास', 'मुकादमाकडे', 'मुकादमाने', 'मुकादमानं', 'mukadam'],
    Worker: ['कामगाराला', 'कामगारास', 'कामगाराकडे', 'कामगाराने', 'कामगारानं', 'worker'],
};

const ends = (word: string, base: string, endings: readonly string[]): boolean => endings.some(end => word === base + end);
const placeForm = (word: string, base: string): boolean => ends(word, base, PLACE_ENDINGS)
    || STEMS.some(stem => PLACE_ENDINGS.some(end => end !== '' && word === base + stem + end));
const fullNameForm = (word: string, base: string): boolean => word === base || (base.length >= SHORTEST_ENDED_NAME && ends(word, base, FULL_NAME_ENDINGS));
/** The endings ONE name word may carry when it is all that is said of him. */
function oneWordEndings(base: string): readonly string[] {
    if (base.length < SHORTEST_ENDED_NAME) return [];
    // A name ending in "ा" takes none at all: "रामाकडे" is also "to राम", "दीपांना" also "to दीप".
    const other = base.endsWith('ा') ? [] : OTHER_ENDINGS;
    if (NO_GIVING_AFTER.some(vowel => base.endsWith(vowel))) return other;
    const giving = takesNoLa(base) ? GIVING_ENDINGS.filter(end => !end.startsWith('ला')) : GIVING_ENDINGS;
    return [...other, ...giving];
}

/** `name` stands in `said` as whole words (the last one may carry an ending) and every other word is one that may stand beside it. */
function standsIn(said: readonly string[], name: readonly string[], isFormOf: (word: string, base: string) => boolean, mayStandBeside: (word: string) => boolean): boolean {
    if (name.length === 0) return false;
    return said.some((_, at) => name.every((part, k) => {
        const word = said[at + k];
        if (word === undefined) return false;
        return k < name.length - 1 ? word === part : isFormOf(word, part);
    }) && said.every((word, i) => (i >= at && i < at + name.length) || mayStandBeside(word)));
}

/** A one-letter plot: the words are that letter, or it stands straight after a plot word ("प्लॉट A मध्ये"). "a plot", "A मध्ये" are not. */
const letterNamed = (said: readonly string[], letter: string, mayStandBeside: (word: string) => boolean): boolean => (said.length === 1
    ? said[0] === letter
    : said.some((word, at) => PLOT_WORDS.has(said[at - 1] ?? '') && ends(word, letter, PLACE_ENDINGS) && said.every((other, i) => i === at || mayStandBeside(other))));

/** The ONE plot his place words name, or null. A crop's name alone picks nothing; the whole farm is `saysWholeFarm`. */
export function matchPlaceWords(words: string, crops: readonly CropProfile[]): { cropId: string; plotId: string } | null {
    const said = tokens(words);
    const found = crops.flatMap(crop => {
        // Only THIS plot's own crop may be said beside its name ("ऊस प्लॉट १").
        const bases = [...PLACE_NOUNS, ...[crop.name, cropNameIn(crop.name, 'mr'), cropNameIn(crop.name, 'en')].flatMap(tokens)];
        const beside = (word: string): boolean => PLACE_FILLERS.has(word) || bases.some(base => placeForm(word, base));
        return crop.plots.filter(plot => {
            const name = tokens(plot.name);
            return name.length === 1 && ONE_LETTER.test(name[0]) ? letterNamed(said, name[0], beside) : standsIn(said, name, placeForm, beside);
        }).map(plot => ({ cropId: crop.id, plotId: plot.id }));
    });
    return found.length === 1 ? found[0] : null;
}

/** Do his place words plainly say the whole farm ("संपूर्ण शेतात")? Any word that is not a mere filler beside it means no. */
export function saysWholeFarm(words: string): boolean {
    const said = tokens(words);
    return said.some((word, at) => WHOLE_WORDS.has(word) && FARM_WORDS.some(base => placeForm(said[at + 1] ?? '', base))
        && said.every((other, i) => i === at || i === at + 1 || PLACE_FILLERS.has(other)));
}

/** The ONE person his words name (himself, or someone of the list this seat may hand work to), or null. */
export function matchAssigneeWords(words: string, team: readonly PlannedWorkAssigneeDto[], myUserId: string | null): { kind: 'self' } | { kind: 'person'; userId: string } | null {
    const said = tokens(words);
    if (said.length === 0) return null;
    if (SELF.has(said.join(' '))) return { kind: 'self' };
    const names = team.map(member => tokens(member.displayName ?? ''));
    // The words of `phrase` must belong to one member only, wherever they stand in a name ("पाटील" of two people picks neither).
    const heldByOne = (phrase: readonly string[]): boolean => names.filter(name => phrase.every(part => name.includes(part))).length === 1;
    // A word that stands in somebody's name is that name, never a shorter name with an ending: with श्यामला on the team it is hers.
    const oneWordForm = (word: string, base: string): boolean => word === base
        || (!names.some(name => name.includes(word)) && ends(word, base, oneWordEndings(base)));
    const found = new Set(team.filter((member, index) => {
        const seat = SEAT_WORDS[member.role] ?? [];
        const beside = (word: string): boolean => PERSON_FILLERS.has(word) || seat.includes(word);
        // "मुकादम" is a surname too: someone else who carries the word makes it nobody's.
        if (said.some(word => seat.includes(word)) && said.every(beside)) return !names.some((name, i) => i !== index && name.some(part => said.includes(part)));
        const name = names[index];
        if (name.length > 1 && heldByOne(name) && standsIn(said, name, fullNameForm, beside)) return true;
        const first = name.slice(0, 1);
        if (name.length === 0 || HONORIFICS.has(name[0]) || (name.length > 1 && ONE_LETTER.test(name[0]))) return false;
        return heldByOne(first) && standsIn(said, first, oneWordForm, beside);
    }).map(member => member.userId));
    if (found.size !== 1) return null;
    const [userId] = found;
    return userId === myUserId ? { kind: 'self' } : { kind: 'person', userId };
}
