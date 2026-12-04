/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L6b) — the spray / fertiliser products of a log, read for
 * the founder's product rows (design `ProductCard.tsx`: one compact chip row in "यातून काय समजलं", and one box per
 * spray / drip release with one tight row per product). Pure.
 *
 * Rules (doctrine P4, the lane brief):
 *   - only what was SAID: his own words for a number when the parse kept them (`numbers.*.spokenText`), else the
 *     number and unit exactly as recorded. Nothing is computed: `computedWaterVolume` and `carrierCapacity` (a
 *     settings snapshot) are never shown, an "unknown" number is never shown, a missing amount stays missing;
 *   - no identity claim: there is no product master yet, so no "ओळख" / "कदाचित" states — his word (the parse's
 *     `rawProductName`, when it kept one) and the parser's own label, nothing more;
 *   - the water of a release is shown only when it can be tied to it without a guess: the water he stated on that
 *     very row (`carrierVolume` + `carrierUnit`), else the log holds exactly ONE release of that kind (spray ↔ the
 *     spray tank's water, drip ↔ the fertigation water). Time and area have no field in the record, never shown.
 *
 * Lane L6b fix (founder's live test, real parses 2026-10-30):
 *   - a dose the parser filed as `dosePerLitre` ("250 ml in 500 L" came back as 250 per litre) is shown per litre
 *     ONLY when his own words say per litre ("प्रति लिटर", "per litre"); otherwise as the plain amount (P4);
 *   - the method ("Spray") and the sync task's "Spray …" / "Fertilizer …" prefix are never shown as a name;
 *   - a product whose label is in English letters only, in Marathi mode, is named by HIS word from the row's own
 *     verified phrase (or that phrase itself), never hidden into an empty row.
 */
import type { DailyLog, InputEvent, IrrigationEvent } from '../../../../types';
import type { NumericFacts } from '../../../../domain/types/log.types';
import { getProduct, matchProduct, normaliseNpkGrade } from '../../../../domain/inputs/inputCatalog';
import { digitsFor } from '../../../../shared/utils/marathiDigits';

export type ProductBoxKind = 'spray' | 'drip' | 'other';

/**
 * An amount as recorded: his own words for it, or the number with its unit (and its "per what" when he gave one).
 * Shown through `amountText`, so the unit follows the screen's language and nothing else is ever added to it.
 */
export type ProductAmount =
    | { spoken: string }
    | { qty: number; unit: string; per?: { qty?: number; unit: string } };

// PROPOSED (Marathi) — "each": a wage per person ("₹400 प्रत्येकी", `resultModel`), the litres of one tank ("४०० लि प्रत्येकी").
export const EACH = 'प्रत्येकी';

/**
 * One product as recorded: his word (when the parse kept it), the parser's label, the amount as said, and — for a
 * one-product row whose label has no Marathi — his own word for it from the row's verified phrase (`spokenName`;
 * `spokenIsPhrase` when no single word could be told apart and the whole phrase stands for it).
 */
export interface ProductItem {
    id: string;
    said?: string;
    label?: string;
    amount?: ProductAmount;
    spokenName?: string;
    spokenIsPhrase?: boolean;
    /**
     * Lane IT4 Task 2 - where this product sits in the record: the input event's id and its slot in `mix[]`. The server takes
     * an answer (हो / नाही / फोटो) about exactly this place, and only a `mix[]` item with a name can be answered. Absent for a
     * one-line input with no `mix[]` and for an event with no id of its own: those are shown, never asked about.
     */
    ref?: { eventId: string; mixIndex: number };
    /** Lane IT4 Task 2 - the name as recorded in `mix[]` (the library matches this, never `said` / `label`), and its NPK grade. */
    matchName?: string;
    npkGrade?: string;
}

/** Water he stated for the release: his words, or the number(s) as recorded. */
export interface ProductWater {
    spoken?: string; litres?: number; hours?: number;
    /**
     * In-app test 30 Nov (item 6; review round 2, H1): the tanks he said and the litres of ONE tank, as the parse recorded them - always
     * both, on the release's WATER line, never in a product's amount (a product with no dose still has no dose). Never multiplied (P4).
     */
    tanks?: number; litresEach?: number;
}

/** One spray / drip release (or another way an input was given), with its products. */
export interface ProductBox { id: string; kind: ProductBoxKind; water: ProductWater[]; items: ProductItem[] }

const clean = (s?: string | null): string => (s ?? '').trim();
const positive = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
/** A number exactly as recorded (no rounding up into something he did not say). */
const asRecorded = (n: number): string => String(n);
/** The parse may carry his own word for a product beside its label (`rawProductName`); the type does not list it. */
const rawOf = (x: object): string => clean((x as { rawProductName?: unknown }).rawProductName as string | undefined);
/** Fields a parse carries on an input row beyond the type (read by `normalizeInputDrift` into these names). */
type ParsedRow = InputEvent & { dosePerLitre?: unknown; carrierVolume?: unknown; carrierUnit?: unknown; tankCount?: unknown; tankVolume?: unknown; tankUnit?: unknown };

const LATIN = /[A-Za-z]/;
const DEVANAGARI = /[ऀ-ॿ]/;
const latinOnly = (s: string): boolean => LATIN.test(s) && !DEVANAGARI.test(s);

/** The sync task's own wording ("Spray इथरेल", "Fertilizer 19:19:19", logTaskPayloads) is never his product's name. */
export const withoutTaskPrefix = (name: string | undefined | null): string => clean(name).replace(/^(?:spray|fertilizer)\s+/i, '');

/** His own words say the dose was PER LITRE (the only time "/ लिटर" may be shown for a dose filed as per litre). */
const SAYS_PER_LITRE = /प्रति\s*ल[िी]टर|(?:एका|दर)\s*ल[िी]टर|per\s+(?:one\s+|a\s+|1\s+)?lit(?:re|er)\b|\/\s*(?:l|ltr|litre|liter)\b/i;
const LITRE_UNIT = /^(?:l|lt|ltr|litres?|liters?|लिटर|लीटर)$/i;

/** His words for one number, when the parse kept them; '' when he did not know it or nothing was kept. */
const spokenOf = (numbers: NumericFacts | undefined, key: string): string => {
    const fact = numbers?.[key];
    return fact && fact.certainty !== 'unknown' ? clean(fact.spokenText) : '';
};
const unknown = (numbers: NumericFacts | undefined, key: string): boolean => numbers?.[key]?.certainty === 'unknown';

const kindOf = (method: string | undefined): ProductBoxKind =>
    method === 'Spray' ? 'spray' : method === 'Drip' || method === 'fertigation' ? 'drip' : 'other';

/** The amount of one product as said: his own words, else the number, its unit and its "per what" when he gave it. */
function amountOf(dose: number | undefined, unit: string | undefined, numbers: NumericFacts | undefined, key: string, basis?: { qty?: number; unit?: string }): ProductAmount | undefined {
    const spoken = spokenOf(numbers, key);
    if (spoken) return { spoken };
    if (!positive(dose) || unknown(numbers, key)) return undefined;
    const per = basis && clean(basis.unit) && (basis.qty === undefined || positive(basis.qty))
        ? { ...(basis.qty !== undefined && { qty: basis.qty }), unit: clean(basis.unit) } : undefined;
    return { qty: dose, unit: clean(unit), ...(per && { per }) };
}

/**
 * His own word for a product whose label has no Marathi, from the row's verified phrase: the word of the phrase that
 * starts like the label ("ethyl" for "Ethrel"), else the whole phrase (it holds his word, and nothing is guessed).
 */
function spokenNameOf(e: InputEvent, label: string): { spokenName?: string; spokenIsPhrase?: boolean } {
    const phrase = clean(e.sourceText);
    if (!phrase || e.provenanceVerified === false || !latinOnly(label)) return {};
    const stem = label.toLowerCase().replace(/[^a-z]/g, '').slice(0, 3);
    const word = stem.length === 3
        ? phrase.split(/[\s,.;:!?।]+/).find(w => w.toLowerCase().replace(/[^a-z]/g, '').startsWith(stem))
        : undefined;
    return word ? { spokenName: word } : { spokenName: phrase, spokenIsPhrase: true };
}

/** The water he stated on the spray / drip row itself, when its unit is a litre unit (never a number without one). */
function rowWaterOf(e: ParsedRow): ProductWater | null {
    const volume = typeof e.carrierVolume === 'number' ? e.carrierVolume : undefined;
    const unit = typeof e.carrierUnit === 'string' ? clean(e.carrierUnit) : '';
    return positive(volume) && LITRE_UNIT.test(unit) ? { litres: volume } : null;
}

/**
 * In-app test 30 Nov (item 6): the tanks of a spray / drip row as the parse records them now (`tankCount`, and `tankVolume` + `tankUnit`
 * for ONE tank), when both are there and the size is in litres. They are the release's water as he said it: the two numbers stay apart,
 * never a total.
 */
function tankWaterOf(e: InputEvent): ProductWater | null {
    const row = e as ParsedRow;
    if (kindOf(e.method) === 'other') return null;
    // Review round 3 (N1): the SAME stated-only rule as the header's tank count (`statedTankCountOf`), and the size under it too.
    const count = statedTankCountOf(e);
    const volume = typeof row.tankVolume === 'number' && !unknown(e.numbers, 'tankVolume') ? row.tankVolume : undefined;
    const unit = typeof row.tankUnit === 'string' ? clean(row.tankUnit) : '';
    return count !== null && positive(volume) && LITRE_UNIT.test(unit) ? { tanks: count, litresEach: volume } : null;
}

/**
 * Review round 3 (N1) - THE one rule for a tank count the parse holds on a spray / drip row (read by the release header,
 * `tankFacts.tankCountOf`, and by the water line, `tankWaterOf`): the count HE stated, or null.
 *   - the row says its tanks (`tankCount`; the older shape `carrierType: 'Tank'` + `carrierCount`), above 0;
 *   - he did not say he does not know it (`numbers.carrierCount` / `numbers.tankCount` certainty is not 'unknown');
 *   - the row is not marked as worked out or assumed ('derived' / 'assumed'): such a number is never shown as his (P4, P8).
 */
export function statedTankCountOf(e: InputEvent): number | null {
    const tankCount = (e as ParsedRow).tankCount;
    const count = e.carrierType === 'Tank' && positive(e.carrierCount) ? e.carrierCount
        : typeof tankCount === 'number' && positive(tankCount) ? tankCount : null;
    const stated = e.provenance === undefined || e.provenance === 'spoken' || e.provenance === 'confirmed';
    return count !== null && stated && !unknown(e.numbers, 'carrierCount') && !unknown(e.numbers, 'tankCount') ? count : null;
}

/** "२ टाक्या · ४०० लि प्रत्येकी" for a water line that holds tanks; '' for one that does not. `digits` writes a number in the screen's script. */
export function tankWaterText(w: ProductWater, language: string | null | undefined, digits: (text: string) => string = t => t): string {
    if (!positive(w.tanks) || !positive(w.litresEach)) return '';
    const [n, v] = [digits(asRecorded(w.tanks)), digits(asRecorded(w.litresEach))];
    if (language === 'en') return w.tanks === 1 ? `${n} tank · ${v} L` : `${n} tanks · ${v} L each`; // PROPOSED (English)
    return w.tanks === 1 ? `${n} टाकी · ${v} लि` : `${n} टाक्या · ${v} लि ${EACH}`;
}

const itemsOf = (e: InputEvent, index: number, logId: string): ProductItem[] => {
    const base = e.id || `${logId}:inputs:${index}`;
    const mix = e.mix ?? [];
    if (mix.length > 0) {
        return mix.map((m, i) => ({
            id: m.id || `${base}:${i}`,
            ...(e.id && clean(m.productName) ? { ref: { eventId: e.id, mixIndex: i }, matchName: clean(m.productName) } : {}),
            ...(clean(m.npkGrade) ? { npkGrade: clean(m.npkGrade) } : {}),
            // A one-product mix may carry his word on the row itself.
            said: rawOf(m) || (mix.length === 1 ? rawOf(e) : '') || undefined,
            label: withoutTaskPrefix(m.productName) || undefined,
            ...(mix.length === 1 && !rawOf(m) && !rawOf(e) ? spokenNameOf(e, withoutTaskPrefix(m.productName)) : {}),
            // A map stated once on the row covers a one-product mix (the shape the review form builds).
            amount: amountOf(m.dose, m.unit, m.numbers?.dose ? m.numbers : mix.length === 1 ? e.numbers : undefined, 'dose',
                { qty: m.basisQty, unit: m.basisUnit }),
        }));
    }
    const row = e as ParsedRow;
    const said = rawOf(e);
    const label = withoutTaskPrefix(e.productName);
    // A dose the parser filed as per litre is per litre only when HIS words say so (else "250 ml in 500 L" read wrong).
    const perLitre = typeof row.dosePerLitre === 'number' && SAYS_PER_LITRE.test(clean(e.sourceText)) ? { unit: 'L' } : undefined;
    const amount = amountOf(e.quantity, e.unit, e.numbers, 'quantity', perLitre);
    const spoken = said ? {} : spokenNameOf(e, label);
    // A product said on its own is stored on the event itself (an empty mix): it is slot 0 of its event, the same address the server reads
    // (`ProductIdentity.ItemsOf`), so it can be answered about (हो / नाही / फोटो) like a product in a mix.
    const address = e.id && label ? { ref: { eventId: e.id, mixIndex: 0 }, matchName: label } : {};
    return said || label || amount
        ? [{ id: `${base}:0`, ...address, said: said || undefined, label: label || undefined, amount, ...spoken }]
        : [];
};

const waterOf = (w: IrrigationEvent): ProductWater | null => {
    const spoken = spokenOf(w.numbers, 'waterVolumeLitres');
    const litres = !spoken && positive(w.waterVolumeLitres) && !unknown(w.numbers, 'waterVolumeLitres') ? w.waterVolumeLitres : undefined;
    const hours = positive(w.durationHours) && !unknown(w.numbers, 'durationHours') ? w.durationHours : undefined;
    return spoken || litres || hours ? { ...(spoken && { spoken }), ...(litres && { litres }), ...(hours && { hours }) } : null;
};

/** Every input of a log as a product box, in the order recorded. */
export function productBoxesOf(log: DailyLog): ProductBox[] {
    const inputs = log.inputs ?? [];
    const kinds = inputs.map(e => kindOf(e.method));
    const waterFor = (kind: ProductBoxKind): ProductWater[] => {
        if (kind === 'other' || kinds.filter(k => k === kind).length !== 1) return [];
        const role = kind === 'spray' ? 'spray-carrier' : 'fertigation';
        return (log.irrigation ?? []).filter(w => w.role === role).map(waterOf).filter((w): w is ProductWater => !!w);
    };
    return inputs.map((e, i) => {
        const own = kinds[i] === 'other' ? null : rowWaterOf(e as ParsedRow);
        const tanks = tankWaterOf(e);
        return {
            id: e.id || `${log.id}:inputs:${i}`,
            kind: kinds[i],
            water: own ? [own] : [...(tanks ? [tanks] : []), ...waterFor(kinds[i])],
            items: itemsOf(e, i, log.id),
        };
    });
}

// PROPOSED (Marathi) / PROPOSED (English) — the few units a dose is recorded in, in each language (case-insensitive).
const UNIT_MR: Record<string, string> = {
    ml: 'मिली', milliliter: 'मिली', milliliters: 'मिली', millilitre: 'मिली', millilitres: 'मिली',
    l: 'लिटर', lt: 'लिटर', ltr: 'लिटर', litre: 'लिटर', liter: 'लिटर', litres: 'लिटर', liters: 'लिटर',
    g: 'ग्रॅम', gm: 'ग्रॅम', gram: 'ग्रॅम', grams: 'ग्रॅम', kg: 'किलो',
};
const UNIT_EN: Record<string, string> = {
    'मिली': 'ml', 'मिलीलीटर': 'ml', 'मिलीलिटर': 'ml', 'लिटर': 'litres', 'लीटर': 'litres', 'ग्रॅम': 'g', 'किलो': 'kg',
};

/** A unit in this language ("ml/L" → "मिली/लिटर"); '' when Marathi has no word for it here (never shown in English letters). */
function unitIn(unit: string, language: string | null | undefined): string {
    const en = language === 'en';
    const out = unit.split('/').map(t => t.trim()).map(t => (en ? UNIT_EN[t] ?? t : UNIT_MR[t.toLowerCase()] ?? t)).join('/');
    return !en && LATIN.test(out) ? '' : out;
}

/**
 * Does this box have anything to show in this language (a name, or an amount)? When not, the screen keeps the plain
 * entry row instead, so an understood item never vanishes from "यातून काय समजलं".
 */
export const showsProducts = (box: ProductBox | undefined, language: string | null | undefined): box is ProductBox =>
    !!box && box.items.some(i => !!productName(i, language) || !!amountText(i.amount, language));

/**
 * The amount as he said it, in this language: his own words as they are; else the number exactly as recorded with
 * its unit and "per what". '' when it cannot be shown in this language without English letters in Marathi mode (the
 * record keeps it; "बदला" opens it) — a number without its unit is never shown, it would read as something else.
 */
export function amountText(amount: ProductAmount | undefined, language: string | null | undefined, nativeDigits = false): string {
    if (!amount) return '';
    // Lane IT-D2 (founder D-123b): where a screen asks (`nativeDigits`), Marathi mode writes the digits of a number in Devanagari - the same
    // number, only its script; English keeps 0-9. The check-and-save and correction screens read this too and do not ask (D-128 pending).
    const d = (text: string): string => (nativeDigits ? digitsFor(text, language) : text);
    if ('spoken' in amount) return d(amount.spoken);
    const unit = amount.unit ? unitIn(amount.unit, language) : '';
    if (!unit) return '';
    const per = amount.per ? unitIn(amount.per.unit, language) : '';
    if (amount.per && !per) return '';
    const main = `${d(asRecorded(amount.qty))} ${unit}`;
    if (!amount.per) return main;
    return amount.per.qty !== undefined ? `${main} / ${d(asRecorded(amount.per.qty))} ${per}` : `${main} / ${per}`;
}

/**
 * The name to show for a product in this language. HIS word first (test app S3, `rawProductName`). Marathi: his word, else
 * the label when it has Marathi in it (a label in English letters only is never shown as such — the screen's own rule,
 * resultModel `marathiOnly`), else his own word for it from his phrase. English: his word when it is not written in Marathi,
 * else the label, else his word. '' when there is nothing at all.
 */
export function productName(item: ProductItem, language: string | null | undefined): string {
    const label = clean(item.label);
    const said = clean(item.said);
    if (language === 'en') return (DEVANAGARI.test(said) ? '' : said) || label || said || clean(item.spokenName);
    return said || (latinOnly(label) ? '' : label) || clean(item.spokenName);
}

// PROPOSED (Marathi) / PROPOSED (English) — what stands before the library's name when it differs from his word.
export const LIBRARY_NAME_WORDS = { mr: 'लायब्ररीतलं नाव', en: 'Library name' } as const;

const squashed = (s: string): string => s.toLowerCase().replace(/[\s\-_.]+/g, '');

/**
 * Test app S3: the LIBRARY's name of a product, to stand UNDER the name above. Only when the library knows the record's
 * label by exactly that name (a label the library does not hold is never called its name, P4), only in this screen's
 * language (Marathi mode: the label when it has Marathi, else the library's Marathi spelling of that brand), and only
 * when it says something else. '' otherwise. It reads the record and the library and changes nothing (P7).
 */
export function libraryLabelOf(item: ProductItem, language: string | null | undefined): string {
    const shown = productName(item, language);
    const label = clean(item.label);
    if (!shown || !label) return '';
    const match = matchProduct(label, null);
    const product = match.state === 'found' && match.productId ? getProduct(match.productId) : undefined;
    if (!product) return '';
    const name = language === 'en' ? (DEVANAGARI.test(label) ? '' : label)
        : latinOnly(label) ? clean(product.brands.find(b => !!b.mr && !!b.en && squashed(b.en) === squashed(label))?.mr) : label;
    const grade = normaliseNpkGrade(name);
    const same = squashed(name) === squashed(shown) || (grade !== null && grade === normaliseNpkGrade(shown));
    return name && !same ? name : '';
}

/**
 * The names of one input row as the entry lines write them: HIS word for each product first (`rawProductName`), else the
 * library label, whichever can be written in this language (`inLang` drops the rest). '' when neither can.
 */
export function inputNamesOf(e: InputEvent, inLang: (text: string) => string): string {
    const mix = e.mix ?? [];
    const names = mix.map(m => inLang(rawOf(m) || (mix.length === 1 ? rawOf(e) : '')) || inLang(withoutTaskPrefix(m.productName))).filter(Boolean);
    return names.length > 0 ? names.join(', ') : inLang(rawOf(e)) || inLang(withoutTaskPrefix(e.productName));
}

/** The name shown IS his whole phrase (no single word could be told apart): it already holds the amount he said. */
export const nameIsPhrase = (item: ProductItem, language: string | null | undefined): boolean =>
    !!item.spokenIsPhrase && productName(item, language) === clean(item.spokenName);
