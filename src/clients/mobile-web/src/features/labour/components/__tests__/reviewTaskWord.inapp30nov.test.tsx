// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 5) - the approval card printed the sorter's English work word ("weeding") in Marathi mode. The card now
 * shows it through the app's one work-word table; the stored value stays as the server sent it.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { approvalWords } from '../../../approval/approvalWords';
import { workTypeNameIn } from '../../../../shared/names/namesIn';
import type { ReviewItem } from '../../labour.types';
import { changedFactLines, reviewTaskIn, ReviewFacts } from '../ReviewCardParts';

afterEach(cleanup);

const item = (task: string | undefined): ReviewItem => ({
    id: 'r1', who: 'Ctx Owner', initial: 'C', tone: 'em', detail: 'आज', status: 'pending',
    points: { count: 5, task, names: [] }, plot: 'द्राक्ष 1', plotScope: 'Plot',
}) as unknown as ReviewItem;

describe('the work word of an approval card', () => {
    it('"weeding" is "खुरपणी" in Marathi and "Weeding" in English', () => {
        expect(reviewTaskIn('weeding', 'mr')).toBe('खुरपणी');
        expect(reviewTaskIn('weeding', 'en')).toBe('Weeding');
        expect(reviewTaskIn('weeding', undefined)).toBe('खुरपणी');
    });

    it('several works joined by " · " are each mapped, said once; a Marathi word he said stays; an unknown English word is never shown in Marathi', () => {
        expect(reviewTaskIn('weeding · Spraying · hoeing', 'mr')).toBe('खुरपणी · फवारणी');
        expect(reviewTaskIn('माती लावणे · weeding', 'mr')).toBe('माती लावणे · खुरपणी');
        // Register S10: an unknown word is said as "other work" - not shown as the code, and not dropped (which read "no work said").
        expect(reviewTaskIn('desuckering', 'mr')).toBe('इतर काम');
        expect(reviewTaskIn('desuckering', 'en')).toBe('desuckering');
        expect(reviewTaskIn(null, 'mr')).toBe('');
    });

    it('the card shows "खुरपणी", never "weeding", in Marathi mode', () => {
        render(<ReviewFacts item={item('weeding')} words={approvalWords('mr')} language="mr" />);
        const fact = screen.getByTestId('review-fact-task-r1');
        expect(fact).toHaveTextContent('खुरपणी');
        expect(fact.textContent).not.toMatch(/weeding/i);
    });

    it('"what changed" compares the stored words (not moved by the language) and shows them in the language', () => {
        const words = approvalWords('mr');
        const seen = { version: 1, count: 5, task: 'weeding', plot: 'द्राक्ष 1', amount: null };
        expect(changedFactLines(seen, item('weeding'), words, 'mr')).toEqual([]);
        const lines = changedFactLines(seen, item('spraying'), words, 'mr');
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('खुरपणी → फवारणी');
        expect(lines[0]).not.toMatch(/[A-Za-z]/);
    });

    it('review round 2: no work line when both words would read the same here (two unknown English words, or two spellings of one work)', () => {
        const words = approvalWords('mr');
        const seen = (task: string) => ({ version: 1, count: 5, task, plot: 'द्राक्ष 1', amount: null });
        expect(changedFactLines(seen('desuckering'), item('girdling'), words, 'mr')).toEqual([]);
        expect(changedFactLines(seen('weeding'), item('hoeing'), words, 'mr')).toEqual([]);
        // In English both words are readable, so the change is said.
        expect(changedFactLines(seen('desuckering'), item('girdling'), approvalWords('en'), 'en')).toHaveLength(1);
        // One readable side is still a change worth saying.
        expect(changedFactLines(seen('desuckering'), item('weeding'), words, 'mr')).toHaveLength(1);
    });

    it('the Home attendance card maps the same word the same way (`TodayAttendanceCard` reads the names through this call)', () => {
        expect(workTypeNameIn('weeding', 'mr', { strict: true })).toBe('खुरपणी');
    });
});
