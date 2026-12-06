/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D10; doctrine P4) — the server no longer invents a confidence of 0.75 when the
 * model gave none. The DFES question reader must read that absence as "no opinion": not 0, not 0.75, not "low", not "high".
 * What the question then does is its old rule for a parse it cannot vouch for: the neutral wording (both old paths — the
 * phone's `|| 0` and the server's 0.75 — sat below the 0.80 threshold). A manual entry and a stated confidence are unchanged.
 */
import { describe, it, expect } from 'vitest';
import {
    selectDailyQuestion, isWorkRecognitionConfident, readParseConfidence, type DailyQuestionInputs,
} from '../dfesQuestionEngine';
import type { VlogScore } from '../../../../domain/types/log.types';

const scoreWithGap = (dim: string): VlogScore => ({
    score: 40, outcome: 'SCORED',
    dimensions: [{ dimension: dim, applicable: true, weight: 20, coverage: 0, confidenceFactor: 1, contribution: 0 }],
});

const base = (o: Partial<DailyQuestionInputs> = {}): DailyQuestionInputs => ({
    crop: 'grapes',
    todayLocalDate: '2026-12-06',
    score: scoreWithGap('DOSE'),
    engagement: { totalRichDays: 0, unlockStatus: 'locked' },
    recentEvents: [],
    todayWork: { activityMr: 'फवारणी' },
    ...o,
});

describe('D10 — the DFES reader with an answer that has no confidence at all', () => {
    it('reads a model parse with no confidence as no opinion (not manual, not a number)', () => {
        expect(readParseConfidence({ parsedByModel: true })).toEqual({ kind: 'noOpinion' });
        expect(readParseConfidence({ parsedByModel: true, parseConfidence: undefined })).toEqual({ kind: 'noOpinion' });
    });

    it('a value that is not a real number is no opinion too, never a score', () => {
        expect(readParseConfidence({ parsedByModel: true, parseConfidence: Number.NaN })).toEqual({ kind: 'noOpinion' });
        expect(readParseConfidence({ parseConfidence: Number.POSITIVE_INFINITY })).toEqual({ kind: 'noOpinion' });
    });

    it('a stated confidence is read as stated, exactly the number given', () => {
        expect(readParseConfidence({ parsedByModel: true, parseConfidence: 0.92 })).toEqual({ kind: 'stated', score: 0.92 });
        expect(readParseConfidence({ parsedByModel: true, parseConfidence: 0 })).toEqual({ kind: 'stated', score: 0 });
    });

    it('no score and not a model parse is still the manual case', () => {
        expect(readParseConfidence({})).toEqual({ kind: 'manual' });
        expect(readParseConfidence({ parsedByModel: false })).toEqual({ kind: 'manual' });
    });

    it('a model parse with no confidence never names the guessed work: the neutral question, word for word', () => {
        const inputs = base({ parsedByModel: true });
        expect(isWorkRecognitionConfident(inputs)).toBe(false);
        const picked = selectDailyQuestion(inputs);
        expect(picked!.resolvedPromptMr).toBe('किती मात्रा (डोस) वापरली?');
        expect(picked!.resolvedPromptMr).not.toContain('फवारणी');
    });

    it('the same parse WITH a stated high confidence names the work, as before', () => {
        const picked = selectDailyQuestion(base({ parsedByModel: true, parseConfidence: 0.92 }));
        expect(picked!.resolvedPromptMr).toContain('फवारणी');
    });

    it('a stated low confidence still asks neutrally, as before', () => {
        expect(isWorkRecognitionConfident(base({ parsedByModel: true, parseConfidence: 0.65 }))).toBe(false);
    });

    it('a manual entry (no score, not a model parse) still names the work, as before', () => {
        expect(isWorkRecognitionConfident(base({ todayWork: { activityMr: 'छाटणी' } }))).toBe(true);
        expect(selectDailyQuestion(base({ score: scoreWithGap('COST'), todayWork: { activityMr: 'छाटणी' } }))!.resolvedPromptMr).toContain('छाटणी');
    });
});
