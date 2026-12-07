/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: facts-card-input-truth-2026-11-19 (lane FACTS-1) - the ingredient facts reference file and what shows from it.
 * Founder, 7 Dec 2026 (replaces the agronomist tick): these lines repeat published information, so they show without any tick.
 * Doctrine P4 / P8 still hold: no source, no line, and each line says where it came from. They describe; they never judge his work.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import facts from '../generated/ingredientFacts.json';
import catalogJson from '../generated/catalog.json';
import type { CatalogProduct } from '../inputCatalog';
import {
    ingredientFactsFor, ingredientKeysOf, normName, stageLinesFor, type UseContext,
} from '../ingredientFacts';

const products = (catalogJson as unknown as { products: CatalogProduct[] }).products;
const byId = (id: string): CatalogProduct => products.find(p => p.id === id)!;
const KARATE = 'p-lambda-cyhalothrin-5-ec';
const NATIVO = 'p-tebuconazole-50-trifloxystrobin-25-wg';
const MOVENTO = 'p-spirotetramat-imidacloprid-11-01-sc';
const NPK = 'p-npk-19-19-19';

const grapesDay = (day: number | null, extra: Partial<UseContext> = {}): UseContext =>
    ({ dateKey: '2026-11-12', day, refType: 'PRUNING', stageName: 'शेंडा वाढ', nextStage: null, cropName: 'Grapes', ...extra });

afterEach(() => { vi.resetModules(); vi.doUnmock('../generated/ingredientFacts.json'); });

describe('ingredient-facts.json - the file itself', () => {
    const d = facts as unknown as { sources: Record<string, unknown>; ingredients: Array<{ key: string; sources: string[]; does: { mr: string; en: string }; checkedBy: string | null; caution?: { sources: string[]; checkedBy: string | null } }>; stage: Array<{ id: string; ingredient: string; sources: string[]; checkedBy: string | null; text: { mr: string; en: string } }> };

    it('Facts_EveryLine_NamesAtLeastOneSource_AndEverySourceIsListed', () => {
        for (const i of d.ingredients) {
            expect(i.sources.length, i.key).toBeGreaterThanOrEqual(1);
            for (const s of i.sources) expect(d.sources[s], `${i.key} -> ${s}`).toBeTruthy();
            if (i.caution) for (const s of i.caution.sources) expect(d.sources[s], `${i.key} caution -> ${s}`).toBeTruthy();
        }
        for (const s of d.stage) { expect(s.sources.length, s.id).toBeGreaterThanOrEqual(1); for (const k of s.sources) expect(d.sources[k], `${s.id} -> ${k}`).toBeTruthy(); }
    });

    it('Facts_EveryLine_HasMarathiAndEnglishWords', () => {
        for (const i of d.ingredients) { expect(i.does.mr.trim().length, i.key).toBeGreaterThan(5); expect(i.does.en.trim().length, i.key).toBeGreaterThan(5); }
        for (const s of d.stage) { expect(s.text.mr.trim().length, s.id).toBeGreaterThan(5); expect(s.text.en.trim().length, s.id).toBeGreaterThan(5); }
    });

    it('Facts_MarathiWords_AndMarathiSourceMarks_HoldNoEnglishLetters', () => {
        const f = facts as unknown as { sources: Record<string, { short: string }>; ingredients: Array<{ does: { mr: string }; caution?: { mr: string } }>; stage: Array<{ text: { mr: string } }> };
        const marathi = [...Object.values(f.sources).map(s => s.short), ...f.ingredients.flatMap(i => [i.does.mr, i.caution?.mr ?? '']), ...f.stage.map(s => s.text.mr)];
        for (const text of marathi) expect(text).not.toMatch(/[A-Za-z]/);
    });

    it('Facts_Keys_AreUnique', () => {
        const keys = d.ingredients.map(i => i.key);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('Facts_ShippedFile_CarriesNoJudgementOfHisTiming', () => {
        for (const st of (facts as unknown as { stage: Array<Record<string, unknown>> }).stage) {
            for (const field of ['window', 'within', 'outside']) expect(st, `${String(st.id)} ${field}`).not.toHaveProperty(field);
        }
    });
});

describe('which ingredient facts a library product gets', () => {
    it('Match_UsesTheLibrarysEnglishName_AfterNormalising', () => {
        expect(normName('Beta-Cyfluthrin')).toBe('betacyfluthrin');
        expect(ingredientKeysOf(byId(KARATE))).toEqual(['lambdacyhalothrin']);
        expect(ingredientKeysOf(byId(NATIVO))).toEqual(['tebuconazole', 'trifloxystrobin']);
        expect(ingredientKeysOf(byId(MOVENTO))).toContain('spirotetramat');
        expect(ingredientKeysOf(byId('p-beta-cyfluthrin-8-49-imidacloprid-19-81-od'))).toEqual(['betacyfluthrin', 'imidacloprid']);
    });

    it('Match_NpkGrade_GivesNitrogenAndPotassium_NotPhosphorus', () => {
        const keys = ingredientKeysOf(byId(NPK));
        expect(keys).toContain('nitrogen');
        expect(keys).toContain('potassium');
        expect(keys).not.toContain('phosphorus');
    });

    it('Match_AnIngredientWithNoFacts_GetsNothing_NeverAGuess', () => {
        const unknown = { ...byId(KARATE), activeIngredients: [{ en: 'Made Up Substance', mr: null, pct: '5%' }], npkGrade: null } as CatalogProduct;
        expect(ingredientKeysOf(unknown)).toEqual([]);
        expect(ingredientFactsFor(unknown, 'mr')).toEqual([]);
    });
});

describe('no tick is needed; a source is', () => {
    it('Marathi_NpkLines_HoldNoEnglishLetters', () => {
        const lines = ingredientFactsFor(byId(NPK), 'mr');
        expect(lines.map(l => l.label)).toEqual(expect.arrayContaining(['नत्र', 'पालाश']));
        for (const l of lines) expect(`${l.label} ${l.does}`).not.toMatch(/[A-Za-z]/);
    });

    it('Shown_WithItsSource_WithoutAnyonesTick', () => {
        const lines = ingredientFactsFor(byId(KARATE), 'mr');
        expect(lines).toHaveLength(1);
        expect(lines[0].sources).toContain('IRAC');
        expect(lines[0].does.length).toBeGreaterThan(5);
        expect(ingredientFactsFor(byId(KARATE), 'en')[0].does).not.toBe(lines[0].does);
    });

    it('NoSource_NoLine', async () => {
        vi.resetModules();
        const bare = structuredClone(facts) as unknown as { ingredients: Array<{ key: string; sources: string[] }> };
        bare.ingredients.find(i => i.key === 'lambdacyhalothrin')!.sources = [];
        vi.doMock('../generated/ingredientFacts.json', () => ({ default: bare }));
        const mod = await import('../ingredientFacts');
        expect(mod.ingredientFactsFor(byId(KARATE), 'mr')).toEqual([]);
    });
});

describe('what to know at the crop stage', () => {
    it('Stage_HydrogenCyanamide_StatesThePublishedTime_AndNeverGradesHisDay', () => {
        const [l] = stageLinesFor(['hydrogencyanamide'], grapesDay(2), 'mr');
        expect(l.text).toContain('४८ तासांच्या आत');
        expect(l.sources).toEqual(['NHB']);
        expect(l).not.toHaveProperty('compare');
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(0), 'en')[0].text)
            .toBe('Applied to the buds within 48 hours of pruning. The aim is even bud break.');
    });

    it('Stage_HydrogenCyanamide_LaterInTheSeason_OrDayUnknown_SaysNothing', () => {
        // under the heading "at this stage" it would read as a remark about his day
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(9), 'mr')).toEqual([]);
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(null), 'mr')).toEqual([]);
    });

    it('Stage_Nitrogen_InFloweringStage_NamesTheRisk_WithoutTellingHimWhatToDo', () => {
        const [l] = stageLinesFor(['nitrogen'], grapesDay(44, { stageName: 'फुलोरा' }), 'en');
        expect(l.warn).toBe(true);
        expect(l.sources).toEqual(['NRCG']);
        expect(l.text).toContain('risk of kooj');
        expect(l.text).not.toMatch(/do not|don't/i);
    });

    it('Stage_Nitrogen_FloweringStartsWithinFiveDays_Warns_ButNotSixOrMore', () => {
        expect(stageLinesFor(['nitrogen'], grapesDay(38, { nextStage: { name: 'फुलोरा', inDays: 3 } }), 'mr')).toHaveLength(1);
        expect(stageLinesFor(['nitrogen'], grapesDay(33, { nextStage: { name: 'फुलोरा', inDays: 8 } }), 'mr')).toHaveLength(0);
    });

    it('Stage_Nitrogen_ElsewhereInTheSeason_SaysNothing', () => {
        expect(stageLinesFor(['nitrogen'], grapesDay(20, { stageName: 'शेंडा वाढ' }), 'mr')).toEqual([]);
    });

    it('Stage_OnlySpeaksForTheRightCropAndTheRightKindOfSchedule', () => {
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(2, { cropName: 'Tomato' }), 'mr')).toEqual([]);
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(2, { refType: 'PLANTING' }), 'mr')).toEqual([]);
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(2, { refType: null }), 'mr')).toEqual([]);
        expect(stageLinesFor(['hydrogencyanamide'], null, 'mr')).toEqual([]);
    });

    it('Stage_GrapesInMarathi_AreMatched', () => {
        expect(stageLinesFor(['hydrogencyanamide'], grapesDay(2, { cropName: 'द्राक्ष' }), 'mr')).toHaveLength(1);
    });
});
