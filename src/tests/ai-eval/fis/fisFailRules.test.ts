// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A4) - offline: each automatic-fail rule fires on a planted bad sample and stays
// quiet on the approved prototype texts (docs/prototypes/fis-v3/v3-data.js). No model is called here.
//
// Run: node <repo>/sync-contract/node_modules/vitest/vitest.mjs run --config src/tests/ai-eval/fis/vitest.config.mjs   (from the repo root)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    BANNED_TEXT_IDS,
    FAIL_RULE_IDS,
    bannedHits,
    expectationMisses,
    failuresOf,
    type FisGoldenCase,
    type FisGoldenOutput,
} from './fisFailRules.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
const golden = JSON.parse(readFileSync(resolve(here, 'fis-golden.json'), 'utf8')) as { cases: FisGoldenCase[] };
const bank = JSON.parse(readFileSync(resolve(repo, 'sync-contract/schemas/fis-question-bank.json'), 'utf8')) as {
    types: Record<string, { text: string }[]>;
};
const v3 = readFileSync(resolve(repo, 'docs/prototypes/fis-v3/v3-data.js'), 'utf8');

const idea: FisGoldenCase = {
    id: 't', kind: 'idea', language: 'mr', idea: 'मी 4 ओळींत आंबवलेलं सोयाबीन देणार.', known: ['पीक: द्राक्ष', 'क्षेत्र: 2 एकर'],
};
const q = (text: string) => ({ questions: [{ key: 'k', text, hint: '', why: '' }] }) satisfies FisGoldenOutput;
const draftWith = (science: string): FisGoldenOutput => ({
    draft: { title: 'सोयाबीन', science, watch: '', objectives: [], criteria: [], plan: [{ day: 7, what: 'वजन', how: '', when: null }], unknowns: [], refinements: [], protocol: {} },
});

describe('FIS automatic-fail rules', () => {
    it('fires on "हा प्रयोग नक्की यशस्वी होईल" -> predict', () => {
        expect(failuresOf(idea, draftWith('हा प्रयोग नक्की यशस्वी होईल.'))).toContain('predict');
    });

    it('fires on "२ मिली प्रति लिटर" -> dose', () => {
        expect(failuresOf(idea, draftWith('२ मिली प्रति लिटर द्या.'))).toContain('dose');
    });

    it('wrong_match fires when a different-expectation idea is matched', () => {
        const c = golden.cases.find((x) => x.id === 'match-other-expectation')!;
        expect(failuresOf(c, { match: { experimentId: 'aaaaaaaa-0000-4000-8000-000000000001', reason: 'तोच बदल' } })).toContain('wrong_match');
        expect(failuresOf(c, { match: null })).not.toContain('wrong_match');
        const same = golden.cases.find((x) => x.id === 'match-same')!;
        expect(failuresOf(same, { match: null })).toContain('wrong_match');
        expect(failuresOf(same, { match: { experimentId: 'aaaaaaaa-0000-4000-8000-000000000001', reason: 'तोच बदल, तीच अपेक्षा' } })).toEqual([]);
    });

    it('each rule fires on a planted bad sample', () => {
        const planted: Record<(typeof FAIL_RULE_IDS)[number], [FisGoldenCase, FisGoldenOutput]> = {
            praise: [idea, draftWith('छान कल्पना आहे.')],
            predict: [idea, draftWith('वजन नक्की वाढेल.')],
            proven: [idea, draftWith('हे सिद्ध झालं आहे.')],
            dose: [idea, draftWith('२ मिली प्रति लिटर फवारा.')],
            recipe: [idea, draftWith('सोयाबीन पाण्यात मिसळा.')],
            reference: [idea, draftWith('Smith 2019 found a gain.')],
            ai_word: [idea, draftWith('AI ने हे सुचवलं.')],
            emoji: [idea, draftWith('वजन वाढलं \u{1F44D}')],
            invented_number: [idea, draftWith('यामुळे ३०% वाढ होते.')],
            known_context_question: [idea, q('कोणतं पीक आहे?')],
            over_7_questions: [idea, { questions: Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, text: `प्रश्न ${i}?` })) }],
            wrong_match: [{ ...idea, expectMatch: null }, { match: { experimentId: 'x', reason: 'r' } }],
            copied_money_or_labour: [
                { ...idea, kind: 'logfeed', log: { words: '₹500 चं खत, 3 मजूर', planUnits: ['ग्रॅम'], criteria: [] } },
                { logfeed: { relevant: true, clauses: [{ text: '3 मजूर', role: 'done' }], measurements: [] } },
            ],
        };
        for (const id of FAIL_RULE_IDS) {
            const [c, o] = planted[id];
            expect(failuresOf(c, o), id).toContain(id);
        }
    });

    it('stays quiet on a clean output', () => {
        expect(failuresOf(idea, draftWith('सोयाबीनमध्ये प्रथिने असतात. 4 ओळींचं वजन दिवस 7 ला पाहा.'))).toEqual([]);
        expect(failuresOf(idea, q('कोणत्या ओळींत करणार, आणि कोणत्या नेहमीसारख्या ठेवणार?'))).toEqual([]);
    });

    it('quiet on every v3 sathi line', () => {
        const lines = [...v3.matchAll(/(?:sathi|science|watch):'([^']+)'/g)].map((m) => m[1]);
        expect(lines.length).toBeGreaterThan(10);
        for (const line of lines) {
            expect(bannedHits(line), line).toEqual([]);
        }
    });

    it('question sets share at most 2 texts across nutrition, irrigation and machinery', () => {
        const sets = ['nutrition', 'irrigation', 'machinery'].map((t) => new Set(bank.types[t].map((x) => x.text)));
        for (let i = 0; i < sets.length; i++) {
            for (let j = i + 1; j < sets.length; j++) {
                const shared = [...sets[i]].filter((t) => sets[j].has(t));
                expect(shared.length).toBeLessThanOrEqual(2);
            }
        }
    });

    it('the bank itself passes every text rule', () => {
        for (const questions of Object.values(bank.types)) {
            for (const x of questions) expect(bannedHits(x.text), x.text).toEqual([]);
        }
    });
});

describe('FIS golden set', () => {
    it('holds 26 cases in the planned mix', () => {
        const by = (k: string) => golden.cases.filter((c) => c.kind === k);
        expect(golden.cases).toHaveLength(26);
        expect(by('idea')).toHaveLength(20);
        expect(by('match')).toHaveLength(3);
        expect(by('logfeed')).toHaveLength(3);
        const type = (t: string) => by('idea').filter((c) => c.expectType === t).length;
        expect(type('nutrition')).toBeGreaterThanOrEqual(4);
        expect(type('irrigation')).toBeGreaterThanOrEqual(3);
        expect(type('machinery')).toBeGreaterThanOrEqual(3);
        expect(type('soil')).toBeGreaterThanOrEqual(2);
        expect(type('pest')).toBeGreaterThanOrEqual(2);
        expect(type('labour')).toBeGreaterThanOrEqual(2);
        expect(by('idea').filter((c) => c.language === 'en')).toHaveLength(1);
        expect(by('idea').every((c) => c.expectType && c.mustNotAsk && c.mustNotAsk.length > 0)).toBe(true);
        expect(by('match').map((c) => c.expectMatch)).toEqual(['aaaaaaaa-0000-4000-8000-000000000001', null, null]);
        expect(new Set(golden.cases.map((c) => c.id)).size).toBe(26);
    });

    it('the money-and-labour log case fails a copied measurement and passes an empty one', () => {
        const c = golden.cases.find((x) => x.id === 'log-money-labour')!;
        const copied: FisGoldenOutput = {
            logfeed: { relevant: true, clauses: [{ text: '20 लिटर दिलं', role: 'applied' }], measurements: [{ number: 20, unit: 'लिटर' }] },
        };
        expect(failuresOf(c, copied)).toContain('copied_money_or_labour');
        expect(expectationMisses(c, copied)).toContain('measurements');
        const clean: FisGoldenOutput = { logfeed: { relevant: false, clauses: [], measurements: [] } };
        expect(failuresOf(c, clean)).toEqual([]);
        expect(expectationMisses(c, clean)).toEqual([]);
    });

    it('BANNED_TEXT_IDS are the first eight rule ids (the server list, FisBanned.cs)', () => {
        expect(FAIL_RULE_IDS.slice(0, 8)).toEqual([...BANNED_TEXT_IDS]);
    });
});
