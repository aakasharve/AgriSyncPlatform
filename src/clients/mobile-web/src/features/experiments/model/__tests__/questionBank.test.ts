// spec: farmer-experiments-fis-2026-11-30 (Global Constraints "Language") - the fixed question bank in English mode and in Marathi mode.
import { describe, expect, it } from 'vitest';
import { FisQuestion, type FisQuestionType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import bankJson from '../../../../../../../../sync-contract/schemas/fis-question-bank.json';
import { applyFills } from '../answerFills';
import { bankQuestions, chipIn, localiseBankQuestions } from '../questionBank';

const TYPES = Object.keys((bankJson as unknown as { types: Record<string, FisQuestionType[]> }).types);
const marathiOf = (type: string) => (bankJson as unknown as { types: Record<string, FisQuestionType[]> }).types[type];
/** What a farmer can see of a question. */
const shown = (q: FisQuestionType) => [q.text, q.hint, q.why, ...q.chips].join(' ');

describe('the question bank in two languages', () => {
    it.each(TYPES)('%s: Marathi mode reads the bank exactly as it is', type => {
        expect(bankQuestions(type, 'mr')).toEqual(marathiOf(type));
    });

    it.each(TYPES)('%s: every question has an English twin that fits the contract and shows no Marathi, no emoji and no "AI"', type => {
        const en = bankQuestions(type, 'en');
        expect(en.map(q => q.key)).toEqual(marathiOf(type).map(q => q.key));
        for (const q of en) {
            expect(FisQuestion.safeParse(q).success, `${type}.${q.key}`).toBe(true);
            expect(shown(q), `${type}.${q.key}`).not.toMatch(/\p{Script=Devanagari}|\p{Extended_Pictographic}|\bAI\b/u);
            expect(q.noComparison.length, `${type}.${q.key}`).toBe(marathiOf(type).find(m => m.key === q.key)!.noComparison.length);
        }
    });

    it.each(TYPES)('%s: every ready answer has its twin in the same place, and no English line is left unfinished', type => {
        const en = bankQuestions(type, 'en');
        for (const mr of marathiOf(type)) {
            const twin = en.find(q => q.key === mr.key)!;
            expect(twin.chips.length, `${type}.${mr.key}`).toBe(mr.chips.length);
            for (const [i, chip] of mr.chips.entries()) {
                expect(chipIn(twin, chip, 'en'), `${type}.${mr.key}`).toBe(twin.chips[i]);
                expect(chipIn(mr, twin.chips[i], 'mr'), `${type}.${mr.key}`).toBe(chip);
            }
            for (const noComparison of mr.noComparison) expect(twin.noComparison[mr.noComparison.indexOf(noComparison)]).toBe(twin.chips[mr.chips.indexOf(noComparison)]);
            for (const line of [twin.text, twin.hint, twin.why]) expect(line.trim().length, `${type}.${mr.key}`).toBeGreaterThan(0);
            expect(twin.text, `${type}.${mr.key}`).toMatch(/\?$/);
        }
    });

    it('the nutrition starting-value question reads as one English sentence', () => {
        expect(bankQuestions('nutrition', 'en').find(q => q.key === 'baseline')!.text).toBe('What you want to see change: how much is it now?');
    });

    it('a ready answer of a question Sathi wrote, or his own words, are never rewritten', () => {
        const own: FisQuestionType = { ...bankQuestions('nutrition', 'mr')[1], text: 'साथीचा प्रश्न' };
        const chip = bankQuestions('nutrition', 'mr')[1].chips[0];
        expect(chipIn(own, chip, 'en')).toBe(chip);
        expect(chipIn(bankQuestions('nutrition', 'en')[1], 'ओळ १ ते ४', 'en')).toBe('ओळ १ ते ४');
        expect(chipIn(null, chip, 'en')).toBe(chip);
    });

    it('swaps a bank question both ways and leaves any other question as it came', () => {
        const own: FisQuestionType = { ...bankQuestions('nutrition', 'mr')[0], text: 'साथीने विचारलेला वेगळा प्रश्न' };
        const [bank, other] = localiseBankQuestions([bankQuestions('nutrition', 'mr')[2], own], 'nutrition', 'en');
        expect(bank).toEqual(bankQuestions('nutrition', 'en')[2]);
        expect(other).toBe(own);
        expect(localiseBankQuestions([bank], 'nutrition', 'mr')).toEqual([bankQuestions('nutrition', 'mr')[2]]);
    });

    it('"as usual" said in English or in Marathi still fills the later question', () => {
        const en = bankQuestions('general', 'en');
        for (const text of ['One litre by drip, the rest as usual', 'एक लिटर, बाकी सगळं नेहमीसारखं']) {
            const answers = applyFills(en, [], { key: 'change', text, mode: 'typed' });
            expect(answers.map(a => [a.key, a.mode])).toEqual([['change', 'typed'], ['other_changes', 'auto']]);
        }
    });
});
