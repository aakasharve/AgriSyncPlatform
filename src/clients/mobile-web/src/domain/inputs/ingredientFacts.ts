/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: facts-card-input-truth-2026-11-19 (lane FACTS-1, founder 2026-11-19) - what each ingredient does, and what to know at the
 * crop's stage, for the farmer's product card. The facts live ONCE in `sync-contract/reference/inputs/ingredient-facts.json`
 * (copied byte for byte by `generate.mjs`), written once per INGREDIENT (never per brand), each line with its sources.
 *
 * Founder, 7 Dec 2026 (replaces the agronomist tick): these lines repeat published information, so they show as they are.
 * Doctrine P4 / P8: no source, no line, and each line carries its sources. They describe; they never judge his timing or dose.
 * `checkedBy` stays in the file for the server's copy and is not read here.
 * Pure: it never reads or changes what he said (P7).
 */
import factsJson from './generated/ingredientFacts.json';
import type { CatalogProduct } from './inputCatalog';

export type FactsLanguage = 'mr' | 'en';
export interface Bilingual { mr: string; en: string }

export interface FactSource {
    /** The short name on the card's source mark, in Marathi mode / English mode. */
    short: string;
    shortEn: string;
    title: string;
    url: string | null;
    url2?: string | null;
    kind: string;
    strength: 'strong' | 'ok' | 'weak' | 'claim';
    note?: string | null;
    retrievedOn: string;
}

export interface IngredientFact {
    key: string;
    /** Library-style names (compared after `normName`). */
    names: string[];
    does: Bilingual;
    /** IRAC / FRAC group, shown to the owner, not to the farmer. */
    group: string | null;
    sources: string[];
    checkedBy: string | null;
    checkedOn: string | null;
    caution?: { mr: string; en: string; sources: string[]; checkedBy: string | null };
}

export interface StageStatement {
    id: string;
    ingredient: string;
    /** 'grapes' - matched against the crop's name in English or Marathi. */
    crop: string;
    /** What the schedule counts from; the statement only speaks about schedules of this kind. */
    ref: 'PRUNING' | 'PLANTING' | 'TRANSPLANTING' | 'SOWING';
    /** Shown when today's stage, or the next stage starting within `lookAheadDays`, has one of these words in its name. */
    stageNameHas?: string[];
    lookAheadDays?: number;
    /** The only days this statement is about (0 = the reference day). It picks the days to show; it never grades his. */
    showDays?: { from: number; to: number };
    text: Bilingual;
    warn?: boolean;
    sources: string[];
    checkedBy: string | null;
}

interface FactsFile {
    version: string;
    sources: Record<string, FactSource>;
    ingredients: IngredientFact[];
    stage: StageStatement[];
}

const FACTS = factsJson as unknown as FactsFile;
export const FACTS_VERSION: string = FACTS.version;
export const factSources = (): Readonly<Record<string, FactSource>> => FACTS.sources;

/** Library names are compared on letters and digits only: "Beta-Cyfluthrin" and "beta cyfluthrin" are the same name. */
export const normName = (s: string | null | undefined): string => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const BYNAME = new Map<string, IngredientFact>();
for (const f of FACTS.ingredients) for (const n of [f.key, ...f.names]) BYNAME.set(normName(n), f);

/** No source, no line (P4). */
const sourced = (sources: readonly string[] | undefined): boolean => !!sources && sources.length > 0;

/** The facts keys a product holds: its active ingredients, plus nitrogen / phosphorus / potassium for an NPK grade ("19:19:19"). */
export function ingredientKeysOf(product: CatalogProduct): string[] {
    const keys: string[] = [];
    for (const i of product.activeIngredients) {
        const f = BYNAME.get(normName(i.en));
        if (f) keys.push(f.key);
    }
    const grade = (product.npkGrade ?? '').split(':').map(x => Number(x));
    if (grade.length >= 3 && grade.every(Number.isFinite)) {
        if (grade[0] > 0) keys.push('nitrogen');
        if (grade[2] > 0) keys.push('potassium');
    }
    return [...new Set(keys)];
}

export interface ShownFact {
    key: string;
    /** The ingredient as the library names it (Marathi when the library has it, else English), so it reads as part of the card. */
    label: string;
    does: string;
    caution: { text: string; sources: string[] } | null;
    sources: string[];
    group: string | null;
}

/** What each of the product's ingredients does, for this language. */
export function ingredientFactsFor(product: CatalogProduct, language: FactsLanguage): ShownFact[] {
    const out: ShownFact[] = [];
    for (const i of product.activeIngredients) {
        const f = BYNAME.get(normName(i.en));
        if (!f || !sourced(f.sources)) continue;
        const label = (language === 'en' ? i.en : (i.mr || i.en)) ?? f.key;
        out.push({
            key: f.key, label, does: f.does[language], sources: f.sources, group: f.group,
            caution: f.caution && sourced(f.caution.sources) ? { text: f.caution[language], sources: f.caution.sources } : null,
        });
    }
    const labels: Record<string, Bilingual> = { nitrogen: { mr: 'नत्र', en: 'Nitrogen (N)' }, potassium: { mr: 'पालाश', en: 'Potash (K)' } };
    for (const k of ingredientKeysOf(product)) {
        if (!labels[k] || out.some(o => o.key === k)) continue;
        const f = BYNAME.get(k);
        if (!f || !sourced(f.sources)) continue;
        out.push({ key: k, label: labels[k][language], does: f.does[language], sources: f.sources, group: f.group, caution: null });
    }
    return out;
}

/** The day and stage of one use, from the plot's own schedule (see `inputUseContext.ts`). `day` is null when no day 0 is known. */
export interface UseContext {
    dateKey: string;
    day: number | null;
    refType: StageStatement['ref'] | null;
    stageName: string | null;
    nextStage: { name: string; inDays: number } | null;
    cropName: string | null;
}

export interface ShownStageLine { id: string; text: string; warn: boolean; sources: string[] }

const isGrapes = (cropName: string | null): boolean => !!cropName && /grape|द्राक्ष/i.test(cropName);
const cropMatches = (statementCrop: string, cropName: string | null): boolean => (statementCrop === 'grapes' ? isGrapes(cropName) : !!cropName && cropName.toLowerCase().includes(statementCrop));
const has = (name: string | null | undefined, words: readonly string[]): boolean => !!name && words.some(w => name.toLowerCase().includes(w.toLowerCase()));

/** Sourced statements about these ingredients at this crop and stage. Nothing is said when the schedule does not tell the day or stage. */
export function stageLinesFor(keys: readonly string[], ctx: UseContext | null | undefined, language: FactsLanguage): ShownStageLine[] {
    if (!ctx || !ctx.refType) return [];
    const out: ShownStageLine[] = [];
    for (const s of FACTS.stage) {
        if (!keys.includes(s.ingredient) || !sourced(s.sources)) continue;
        if (s.ref !== ctx.refType || !cropMatches(s.crop, ctx.cropName)) continue;
        if (s.showDays && (ctx.day === null || ctx.day < s.showDays.from || ctx.day > s.showDays.to)) continue;
        if (s.stageNameHas) {
            const now = has(ctx.stageName, s.stageNameHas);
            const soon = !!ctx.nextStage && ctx.nextStage.inDays <= (s.lookAheadDays ?? 0) && has(ctx.nextStage.name, s.stageNameHas);
            if (!now && !soon) continue;
        }
        out.push({ id: s.id, text: s.text[language], warn: !!s.warn, sources: s.sources });
    }
    return out;
}
