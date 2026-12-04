// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Register S10 (4 Dec) - the Marathi तपासणी review list never shows a stored English code. The work words below are the ones the
 * sorter writes on a labour row ("irrigation", "fertilizer_application", "Trellising", "Topping" ...); the server joins them with
 * " · " as they are. A word the app cannot name reads "इतर काम"; the server's stand-in person "Worker" reads "अज्ञात".
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../application/usecases/sync/VerifyLogCommand', () => ({ VerifyLogCommand: { enqueue: vi.fn() } }));
vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import ReviewSheet from '../ReviewSheet';
import { reviewTaskIn } from '../ReviewCardParts';
import { EMPTY_LABOUR_DATA } from '../../labourMock';
import type { LabourData, ReviewItem } from '../../labourMock';

afterEach(cleanup);

/** Every work word the sorter is known to write (its dictionary, its fallback reader and its examples). */
const SORTER_WORDS = [
    'irrigation', 'fertilizer_application', 'spraying', 'Spray', 'pruning', 'weeding', 'tillage', 'leaf_removal', 'Leaf Removal',
    'defoliation', 'paste', 'earthing-up', 'Earthing-up', 'Trellising', 'Topping', 'Tying', 'Canopy management', 'Fertigation', 'Harvesting',
];

const mount = (item: Partial<ReviewItem>, language: 'mr' | 'en' = 'mr') => {
    const review: ReviewItem[] = [{
        id: 'r1', who: 'धनाजी', initial: 'ध', tone: 'em', detail: '2026-12-04', status: 'Confirmed', points: {}, ...item,
    }];
    const data: LabourData = { ...EMPTY_LABOUR_DATA, dashboard: { ...EMPTY_LABOUR_DATA.dashboard, pending: 1 }, review };
    render(<ReviewSheet open data={data} onClose={vi.fn()} onToast={vi.fn()} language={language} />);
    return within(screen.getByTestId('review-card-r1'));
};

describe('the Marathi review list shows no stored English code', () => {
    it('every work word the sorter writes has its own Marathi name', () => {
        for (const code of SORTER_WORDS) {
            const shown = reviewTaskIn(code, 'mr');
            expect(shown, code).not.toMatch(/[A-Za-z_]/);
            expect(shown, code).not.toBe('');
            expect(shown, code).not.toBe('इतर काम');
        }
    });

    it('the two cards seen on the test stack read in Marathi', () => {
        expect(reviewTaskIn('irrigation · fertilizer_application', 'mr')).toBe('पाणी देणे · खत देणे');
        expect(reviewTaskIn('Trellising · Topping', 'mr')).toBe('वेल बांधणी · शेंडा मारणे');
    });

    it('a code the app cannot name reads "इतर काम" on the card - never the code, and never "—" (which says no work was stated)', () => {
        const card = mount({ points: { count: 2, task: 'irrigation · some_new_code · another_new_code' } });
        const fact = card.getByTestId('review-fact-task-r1');
        expect(fact).toHaveTextContent('पाणी देणे · इतर काम');
        expect(fact.textContent).not.toMatch(/[A-Za-z_—]/);
    });

    it("the server's stand-in person is said in Marathi; no English word is left on the card's name line", () => {
        const card = mount({ who: 'Worker', initial: 'W' });
        expect(card.getByText('अज्ञात')).toBeInTheDocument();
        expect(card.queryByText('Worker')).toBeNull();
        expect(card.queryByText('W')).toBeNull();
    });

    it('a real name is shown as entered', () => {
        const card = mount({ who: 'Ctx Owner', initial: 'C' });
        expect(card.getByText('Ctx Owner')).toBeInTheDocument();
    });
});
