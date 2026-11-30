/**
 * spec: farmer-experiments-fis-2026-11-30 (Task P3) - one answer can also answer a later question: when a cue of the answered question's `fills` is
 * in the farmer's words, the named question is filled `auto` (आधीच्या उत्तरातून) WITH HIS OWN WORDS - nothing is invented. "माहीत नाही" and "सोडा"
 * never fill, and an answer he gave himself is never overwritten.
 */
import { describe, expect, it } from 'vitest';
import type { FisAnswerType, FisQuestionType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { applyFills, nextUnanswered } from '../answerFills';

const q = (key: string, fills: FisQuestionType['fills'] = []): FisQuestionType => ({
    key, group: 'understanding', text: key, hint: '', why: '', purpose: '', chips: [], noComparison: [], fills,
});

const questions = [
    q('change', [{ key: 'others_same', cues: ['नेहमीसारखं', 'तेच'] }]),
    q('others_same'),
    q('how_much'),
];

const said = (key: string, text: string, mode: FisAnswerType['mode'] = 'voice'): FisAnswerType => ({ key, text, mode });

describe('applyFills', () => {
    it('fills auto from "बाकी खत-पाणी नेहमीसारखं"', () => {
        const answered = said('change', 'आंबवलेलं सोयाबीन देणार, बाकी खत-पाणी नेहमीसारखं');
        const out = applyFills(questions, [], answered);
        expect(out).toEqual([answered, { key: 'others_same', text: answered.text, mode: 'auto', fromKey: 'change' }]);
        expect(nextUnanswered(questions, out)?.key).toBe('how_much');
    });

    it('"माहीत नाही" never fills', () => {
        expect(applyFills(questions, [], said('change', 'माहीत नाही', 'unknown'))).toHaveLength(1);
        expect(applyFills(questions, [], said('change', 'नेहमीसारखं', 'skip'))).toHaveLength(1);
    });

    it('no cue, no fill; his own answer is never overwritten, an auto one is refreshed', () => {
        expect(applyFills(questions, [], said('change', 'सोयाबीन देणार'))).toHaveLength(1);
        const own = said('others_same', 'नाही, पाणी कमी');
        const kept = applyFills(questions, [own], said('change', 'बाकी नेहमीसारखं'));
        expect(kept.find(a => a.key === 'others_same')).toEqual(own);
        const auto: FisAnswerType = { key: 'others_same', text: 'जुनं', mode: 'auto', fromKey: 'change' };
        const refreshed = applyFills(questions, [auto], said('change', 'तेच सगळं'));
        expect(refreshed.find(a => a.key === 'others_same')?.text).toBe('तेच सगळं');
    });

    it('an edit replaces the earlier answer of the same question', () => {
        const out = applyFills(questions, [said('how_much', 'एक')], said('how_much', 'दोन'));
        expect(out.filter(a => a.key === 'how_much').map(a => a.text)).toEqual(['दोन']);
    });
});
