// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Review round 2 (H1) - the tanks he said are drawn on the WATER line of the release's box, and the product row beside it shows no
 * amount (its dose was not said). Through the real box of the result screen.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../../types';
import { productBoxesOf } from '../productModel';
import { ProductBoxCard } from '../ProductRows';

afterEach(cleanup);

const log = (row: Record<string, unknown>): DailyLog => ({
    id: 'L1', date: '2026-11-30', irrigation: [], labour: [], cropActivities: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [],
    fullTranscript: 'आज ट्रॅक्टरने द्राक्षात मॅन्कोझेब फवारलं, दोन टाक्या मारल्या, एक टाकी चारशे लिटरची', inputs: [row],
}) as unknown as DailyLog;
const ROW_4 = { id: 'ev-4', productName: 'Mancozeb', rawProductName: 'मॅन्कोझेब', method: 'Spray', tankVolume: 400, tankUnit: 'L', tankCount: 2, provenanceVerified: true };

describe('the release box of the result screen', () => {
    it('case 4: the water line holds "२ टाक्या · ४०० लि प्रत्येकी"; nowhere "800"', () => {
        render(<ProductBoxCard box={productBoxesOf(log(ROW_4))[0]} />);
        const water = screen.getByTestId('vr-product-water');
        expect(water.textContent?.endsWith(': २ टाक्या · ४०० लि प्रत्येकी')).toBe(true);
        expect(document.body.textContent).toContain('मॅन्कोझेब');
        expect(document.body.textContent).not.toMatch(/800|८००/);
        // The tanks are written once, on the water line - not a second time as the product's amount.
        expect(document.body.textContent?.split('टाक्या')).toHaveLength(2);
    });

    it('a row with no tank facts has no water line (nothing is made up)', () => {
        render(<ProductBoxCard box={productBoxesOf(log({ ...ROW_4, tankCount: undefined, tankVolume: undefined, tankUnit: undefined }))[0]} />);
        expect(screen.queryByTestId('vr-product-water')).toBeNull();
    });
});
