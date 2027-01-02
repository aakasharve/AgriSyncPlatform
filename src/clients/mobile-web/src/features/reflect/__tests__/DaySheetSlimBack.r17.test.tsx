// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "more room" option B, founder 17 Dec 2026) - the full-screen pages with their own मागे
 * (आजचा आढावा, a plot's day) never lose मागे: scrolled down, the big मागे bar becomes a slim 48 px bar with ← and the title.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../i18n/LanguageContext', async (importActual) => ({
    ...(await importActual<typeof import('../../../i18n/LanguageContext')>()),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }) }));

import { Sheet } from '../day/DaySheets';
import { reflectCopy } from '../reflectCopy';

afterEach(cleanup);

const scrollTo = (el: HTMLElement, top: number) => {
    Object.defineProperty(el, 'scrollTop', { configurable: true, value: top });
    fireEvent.scroll(el);
};
const sheet = (onBack = vi.fn()) => render(
    <Sheet testId="rf-feed" label="आजचा आढावा" z="z-[55]" onBack={onBack} slimTitle="आजचा आढावा" slimDate="बुध, १६ डिसें"><div style={{ height: 2000 }}>x</div></Sheet>,
);

describe('R18 W10 (was R17 more room B) - the sheet keeps one मागे, on the strip at the bottom; its name slims in the band when scrolled', () => {
    it('one मागे at the bottom (the strip), the name and the day in the middle of the band', () => {
        const onBack = vi.fn();
        sheet(onBack);
        const backs = screen.getAllByTestId('rf-feed-back');
        expect(backs).toHaveLength(1);
        expect(backs[0]).toHaveTextContent(reflectCopy('mr').back);
        expect(screen.getByTestId('rf-feed-title')).toHaveTextContent('आजचा आढावा');
        expect(screen.getByTestId('rf-feed-title-sub')).toHaveTextContent('बुध, १६ डिसें');
        fireEvent.click(backs[0]);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('scrolled down the band slims (the name stays); back at the top it is full again; मागे never moves', () => {
        sheet();
        const body = screen.getByTestId('rf-feed-body');
        scrollTo(body, 120);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-scrolled', 'yes');
        expect(screen.getByTestId('rf-feed-title')).toHaveTextContent('आजचा आढावा');
        expect(screen.getAllByTestId('rf-feed-back')).toHaveLength(1);
        scrollTo(body, 0);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-scrolled', 'no');
        expect(screen.getByTestId('rf-feed-back')).toHaveTextContent(reflectCopy('mr').back);
    });

    it('a sheet with no slim title keeps its full band however far it is scrolled', () => {
        render(<Sheet testId="rf-x" label="x" z="z-50" onBack={vi.fn()}><div>y</div></Sheet>);
        scrollTo(screen.getByTestId('rf-x-body'), 300);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-scrolled', 'no');
        expect(screen.getByTestId('rf-x-back')).toBeInTheDocument();
    });
});
