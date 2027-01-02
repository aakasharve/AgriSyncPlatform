// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.3b; approved picture group 5 "New, owner's view"; P4)
 *
 * The opened note, said truthfully: his role beside his name and his own words, ONLY when the server sends them (two extra optional keys,
 * never an enum value); the money part is the cost he STATED, "सांगितलेला खर्च ₹X" in his digits, never "अंदाज", and never the picture's
 * "मंजूर केल्यावरच हिशोबात धरला जाईल" (the totals count a stated cost before approval). No cost = "सांगितलं नाही", never 0.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ReviewNote } from '../ReviewNote';
import { approvalWords } from '../../../approval/approvalWords';
import { mapReview, type LabourReviewItemDto } from '../../data/labourClient';
import type { ReviewItem } from '../../labour.types';

const SAID = 'आज प्लॉट एकला पाच मजूर होते. पूर्ण दिवस छाटणी केली.';
const item = (extra: Partial<ReviewItem> = {}): ReviewItem => ({
    id: 'l1', who: 'शंकर', initial: 'श', tone: 'amber' as ReviewItem['tone'], detail: '2026-12-31', status: 'Draft',
    plot: 'द्राक्ष प्लॉट १', points: { count: 5, task: 'छाटणी', amount: 2500, names: [] }, ...extra,
});
const draw = (it: ReviewItem, maySeeMoney = true) =>
    render(<ReviewNote item={it} words={approvalWords('mr')} language="mr" mayPlay={false} maySeeMoney={maySeeMoney} onHeard={() => undefined} />);

afterEach(cleanup);

describe('the opened note: role, his words and the stated cost', () => {
    it('shows his role and his own words when the server sends them', () => {
        draw(item({ whoRole: 'mukadam', spokenText: SAID }));
        expect(screen.getByTestId('review-note-role-l1').textContent).toBe('मुकादम');
        const said = screen.getByTestId('review-note-said-l1');
        expect(said.textContent).toContain('शंकरने काय सांगितलं');
        expect(said.textContent).toContain(`“${SAID}”`);
    });

    it('the money part is the stated cost in his digits, never an estimate', () => {
        const { container } = draw(item());
        expect(screen.getByTestId('review-fact-amount-l1').textContent).toContain('सांगितलेला खर्च ₹२,५००');
        expect(container.textContent).not.toContain('अंदाज');
        expect(container.textContent).not.toContain('मंजूर केल्यावरच हिशोबात धरला जाईल');
    });

    it('absent keys draw nothing; no cost says सांगितलं नाही, never 0', () => {
        const { container } = draw(item({ points: { count: 5, task: 'छाटणी', names: [] } }));
        expect(screen.queryByTestId('review-note-role-l1')).toBeNull();
        expect(screen.queryByTestId('review-note-said-l1')).toBeNull();
        expect(screen.queryByTestId('review-fact-amount-l1')).toBeNull();
        expect(screen.getByTestId('review-not-said-l1').textContent).toBe('सांगितलं नाही: खर्च');
        expect(container.textContent).not.toMatch(/₹|(^|[^0-9०-९])[0०]([^0-9०-९]|$)/);
    });

    // R18 (3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it").
    it('a seat that may not see money: no cost row, no ₹, no amount - and the cost is not called "not said" either', () => {
        const { container } = draw(item({ points: { count: 5, task: 'छाटणी', amount: 2500, names: [] } }), false);
        expect(screen.queryByTestId('review-fact-amount-l1')).toBeNull();
        expect(container.textContent).not.toMatch(/₹|2,?500|२,?५००/);
        expect(screen.queryByTestId('review-not-said-l1')).toBeNull();
        expect(screen.getByTestId('review-fact-count-l1').textContent).toContain('५');
        const none = draw(item({ id: 'l2', points: { count: 5, names: [] } }), false);
        expect(none.getByTestId('review-not-said-l2').textContent).toBe('सांगितलं नाही: काम');
    });

    it('the wire: only the two known role words are read; his words trimmed; null or missing stays absent', () => {
        const wire = (extra: Partial<LabourReviewItemDto>): LabourReviewItemDto => ({
            id: 'l1', who: 'शंकर', initial: 'श', tone: 'amber', detail: '2026-12-31', status: 'Draft',
            points: { count: null, shift: null, task: null, amount: null, names: [] }, plot: null, plotScope: 'Plot', ...extra,
        });
        expect(mapReview(wire({ whoRole: 'mukadam', spokenText: `  ${SAID} ` }))).toMatchObject({ whoRole: 'mukadam', spokenText: SAID });
        expect(mapReview(wire({ whoRole: 'worker' })).whoRole).toBe('worker');
        const none = mapReview(wire({ whoRole: 'owner', spokenText: '   ' }));
        expect('whoRole' in none).toBe(false);
        expect('spokenText' in none).toBe(false);
        const older = mapReview(wire({}));
        expect('whoRole' in older || 'spokenText' in older).toBe(false);
    });
});
