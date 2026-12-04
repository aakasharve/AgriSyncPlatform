// spec: farmer-experiments-fis-2026-11-30 (register S2; approved prototype v3-app.js protocol(); doctrine P4) - the English research sheet: the
// prototype's sections in its order, from recorded data only; what is not recorded says so; nothing from the prototype's sample is carried over.
import { describe, expect, it } from 'vitest';
import type { LocalObservation } from '../../data/experimentsLocal';
import { draft } from '../../data/__tests__/fisFixtures';
import { NOT_READABLE, NOT_RECORDED, protocolSections, type ProtocolAnswer, type ProtocolSource } from '../protocolDoc';
import { bankQuestions } from '../questionBank';

const HEADINGS = [
    'Title', 'Contributor and attribution', 'Study type', 'Origin of hypothesis', 'Research question', 'Hypotheses', 'Intervention', 'Comparator and unit',
    'Baseline / method', 'Outcome measures', 'Minimum meaningful effect (farmer)', 'Evaluation criteria', 'Evidence plan', 'Confounders',
    'Falsification / decision rule (farmer)', 'Safety', 'Limitations', 'Sathi’s suggestions (optional)', 'Research readiness', 'Data integrity', 'Literature',
];

const bank = bankQuestions('nutrition', 'mr');
const answer = (key: string, text: string, extra: Partial<ProtocolAnswer> = {}): ProtocolAnswer => ({
    key, text, mode: 'typed', question: bank.find(q => q.key === key) ?? null, atUtc: '2026-11-30T06:00:00.000Z', ...extra,
});
const source = (over: Partial<ProtocolSource> = {}): ProtocolSource => ({
    ideaText: 'आंबवलेलं सोयाबीन', draft, versionNo: 1, startKind: 'now', status: 'running', startDate: '2026-11-30', today: '2026-12-07', answers: [],
    observations: [], contributor: 'सुनील', ...over,
});
const observation = (extra: Partial<LocalObservation>): LocalObservation => ({
    id: 'o', experimentId: 'e', source: 'farmer', dailyLogId: null, planItemId: 'p1', dayNumber: 0, byUserId: null, recordedAtUtc: '2026-11-30T06:00:00.000Z',
    said: 'x', saidMode: 'typed', outcome: 'base', reading: null, reviewedAtRecord: true, latestReview: null, reviewed: true, pending: false,
    waitingForSathi: false, ...extra,
});
const part = (s: ProtocolSource, id: string) => protocolSections(s).find(x => x.id === id)!;
const textOf = (s: ProtocolSource, id: string) => part(s, id).lines.map(l => `${l.label ? `${l.label}: ` : ''}${l.text}`).join(' | ');
const everything = (s: ProtocolSource) => JSON.stringify(protocolSections(s));

describe('the research sheet', () => {
    it('has the approved prototype\'s sections in its order', () => {
        expect(protocolSections(source()).map(s => s.heading)).toEqual(HEADINGS);
    });

    it('with nothing drafted or answered, says "Not recorded yet." and invents nothing', () => {
        const empty = source({ draft: null, versionNo: 0, status: 'idea', startDate: null, contributor: null });
        expect(protocolSections(empty).map(s => s.heading)).toEqual(HEADINGS);
        for (const id of ['title', 'question', 'intervention', 'comparator', 'baseline', 'outcomes', 'effect', 'criteria', 'evidence', 'confounders', 'falsification', 'safety', 'limitations', 'refinements']) {
            expect(textOf(empty, id), id).toContain(NOT_RECORDED);
        }
        expect(textOf(empty, 'hypotheses')).toBe(`H1 (farmer): ${NOT_RECORDED} | H0: ${NOT_RECORDED}`);
        expect(textOf(empty, 'contributor')).toContain('name not available on this phone');
        expect(textOf(empty, 'integrity')).toContain('Version 1 is not locked yet');
        expect(textOf(empty, 'literature')).toBe('Not checked. No references claimed.');
        expect(part(empty, 'criteria').table).toBeUndefined();
    });

    it('carries only what is recorded: Sathi\'s protocol and his answers, each as it was said', () => {
        const s = source({
            answers: [
                answer('change', 'एक लिटर ठिबकने'), answer('comparison', 'ओळ ५ ते ८ नेहमीसारख्या'), answer('baseline', '', { mode: 'unknown' }),
                answer('min_effect', 'More than 10%', { mode: 'chip', question: bankQuestions('nutrition', 'en')[3] }), answer('stop_rule', '', { mode: 'skip' }),
            ],
        });
        expect(textOf(s, 'title')).toBe('आंबवलेल्या सोयाबीनचा परिणाम (Crop nutrition)');
        expect(textOf(s, 'contributor')).toContain('Idea recorded by: सुनील');
        expect(textOf(s, 'study')).toContain('Prospective on-farm investigation');
        expect(textOf(s, 'study')).toContain('Comparative, non-randomised, paired.');
        expect(textOf(s, 'intervention')).toBe('i | Farmer’s description: “एक लिटर ठिबकने”');
        expect(textOf(s, 'comparator')).toBe('c | Trial part: ओळ १ ते ४ | Part kept as usual: ओळ ५ ते ८ | Unit: rows | Farmer: “ओळ ५ ते ८ नेहमीसारख्या”');
        expect(textOf(s, 'baseline')).toBe('Farmer: not known');
        expect(textOf(s, 'effect')).toBe('Farmer: “More than 10%”');
        expect(textOf(s, 'falsification')).toBe('Farmer: not answered');
        // never asked, so never filled in
        expect(textOf(s, 'origin')).toBe(`Idea as told: “आंबवलेलं सोयाबीन” | Where it came from: ${NOT_RECORDED}`);
        expect(textOf(s, 'refinements')).toBe('None proposed.');
        expect(part(s, 'criteria').table!.rows).toEqual([['C1', 'वजन']]);
        expect(everything(s)).not.toMatch(/Patil|adjacent|Super Sonaka|\bAI\b/);
        expect(everything(s)).not.toMatch(/\p{Extended_Pictographic}/u);
    });

    it('a chip tapped in Marathi on a bank question reads in English; his own words are never rewritten', () => {
        const mrChip = bank[3].chips[0];
        expect(textOf(source({ answers: [answer('min_effect', mrChip, { mode: 'chip' })] }), 'effect')).toBe(`Farmer: “${bankQuestions('nutrition', 'en')[3].chips[0]}”`);
        expect(textOf(source({ answers: [answer('min_effect', mrChip, { mode: 'typed' })] }), 'effect')).toBe(`Farmer: “${mrChip}”`);
    });

    it('takes the latest answer of a question, and a voice answer still waiting over the older one', () => {
        const old = answer('change', 'जुनं', { atUtc: '2026-11-30T06:00:00.000Z' });
        const newer = answer('change', 'नवं', { atUtc: '2026-12-01T06:00:00.000Z' });
        expect(textOf(source({ answers: [newer, old] }), 'intervention')).toBe('i | Farmer’s description: “नवं”');
        expect(textOf(source({ answers: [newer, answer('change', '', { mode: 'voiceKept', atUtc: '' })] }), 'intervention'))
            .toBe('i | Farmer’s description: voice kept on the phone, not yet written down');
    });

    it('places a question Sathi keyed its own way by its purpose, and keeps any other answer under "Other recorded answers"', () => {
        const q = (key: string, purpose: string) => ({ ...bank[0], key, purpose, text: `${key}?` });
        const s = source({ answers: [answer('start_weight', '३१२ ग्रॅम', { question: q('start_weight', 'Baseline') }), answer('shade', 'सावली', { question: q('shade', 'Shade in the afternoon') })] });
        expect(textOf(s, 'baseline')).toBe('Farmer: “३१२ ग्रॅम”');
        expect(protocolSections(s).at(-1)).toMatchObject({ heading: 'Other recorded answers', lines: [{ label: 'shade?', text: '“सावली”' }] });
    });

    it('an access that may not read the answers is told that, never "not recorded", and never that a day was missed', () => {
        const s = source({ answers: null });
        expect(textOf(s, 'effect')).toBe(`Farmer: ${NOT_READABLE}`);
        expect(part(s, 'evidence').table!.rows.map(r => r.at(-1))).toEqual(['no record visible to this access', 'no record visible to this access']);
    });

    it('the evidence plan says where each point really stands', () => {
        const status = (over: Partial<ProtocolSource>) => part(source(over), 'evidence').table!.rows.map(r => r.at(-1));
        expect(status({})).toEqual(['missed', 'due today']);
        expect(status({ today: '2026-12-01', observations: [observation({})] })).toEqual(['done', 'due']);
        expect(status({ observations: [observation({ reviewed: false })] })).toEqual(['recorded, not yet reviewed', 'due today']);
        expect(status({ observations: [observation({ reviewed: false, voiceKept: true })] })).toEqual(['voice kept, not yet written down', 'due today']);
        expect(status({ status: 'done' })).toEqual(['not recorded', 'not recorded']);
        expect(status({ versionNo: 0, status: 'idea', startDate: null })).toEqual(['not started', 'not started']);
    });
});
