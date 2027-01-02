// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W8.1, approved picture group 6 "New chooser")
 *
 * The तुलना chooser in the log page's look: the crop tiles carry the crop's own colour (the same accent marker the stepper's shared-look test
 * pins), while compare's own flags (no "संपूर्ण शेत", no add-crop, calm rings) keep working. The tray "निवडलेले प्लॉट · ३" / "तुलना बघा" stays.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
}));
vi.mock('../../../core/session/FarmContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../core/session/FarmContext')>()),
    useOptionalFarmContext: () => ({ currentFarmId: 'farm-1' }),
}));
vi.mock('../data/compareClient', () => ({ useFarmCompare: () => undefined }));

import { ComparePage } from '../ComparePage';

const CROPS = [
    { id: 'grape', name: 'द्राक्ष', iconName: 'Grape', color: 'bg-purple-500', plots: [{ id: 'g1', name: 'प्लॉट १' }, { id: 'g2', name: 'प्लॉट २' }, { id: 'g3', name: 'प्लॉट ३' }, { id: 'g4', name: 'प्लॉट ४' }] },
    { id: 'cane', name: 'ऊस', iconName: 'Sugarcane', color: 'bg-pink-500', plots: [{ id: 'c1', name: 'ऊस १' }] },
] as never;

const part = (el: HTMLElement, name: string) => el.querySelector(`[data-part="${name}"]`);

afterEach(cleanup);

describe('the compare chooser', () => {
    it('compare chooser draws the shared look', () => {
        render(<ComparePage crops={CROPS} />);
        expect(part(screen.getByTestId('flow-crop-grape'), 'accent')?.className).toContain('bg-purple-500');
        expect(part(screen.getByTestId('flow-crop-cane'), 'accent')?.className).toContain('bg-pink-500');
        // compare's own flags still hold in the shared look
        expect(screen.queryByTestId('flow-crop-whole-farm')).toBeNull();

        fireEvent.click(screen.getByTestId('flow-crop-grape'));
        ['g1', 'g2', 'g3'].forEach(id => fireEvent.click(screen.getByTestId(`flow-plot-${id}`)));
        const tray = screen.getByTestId('compare-tray');
        expect(within(tray).getByText('निवडलेले प्लॉट · ३')).toBeInTheDocument();
        expect(within(tray).getByTestId('compare-tray-go').textContent).toContain('तुलना बघा');
    });
});
