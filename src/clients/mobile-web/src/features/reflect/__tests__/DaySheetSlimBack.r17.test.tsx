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
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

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

describe('R17 more room B - the sheet\'s मागे bar slims down when the page is scrolled', () => {
    it('at the top the big मागे bar stays as it is', () => {
        sheet();
        const back = screen.getByTestId('rf-feed-back');
        expect(back).toHaveTextContent(reflectCopy('mr').back);
        expect(back.className).toContain('min-h-[52px]');
        expect(screen.queryByTestId('rf-feed-slimbar')).toBeNull();
    });

    it('scrolled down it becomes a 48 px bar with ← and the title, मागे still one tap away', () => {
        const onBack = vi.fn();
        sheet(onBack);
        scrollTo(screen.getByTestId('rf-feed-body'), 120);
        const bar = screen.getByTestId('rf-feed-slimbar');
        expect(bar.className).toContain('h-12');
        expect(bar).toHaveTextContent('आजचा आढावा');
        expect(bar).toHaveTextContent('बुध, १६ डिसें');
        // exactly one back button on screen, 48 px to touch, the same test id and the same word for a screen reader
        const backs = screen.getAllByTestId('rf-feed-back');
        expect(backs).toHaveLength(1);
        expect(within(bar).getByTestId('rf-feed-back')).toBe(backs[0]);
        expect(backs[0].className).toContain('min-h-[48px]');
        expect(backs[0].className).toContain('min-w-[48px]');
        expect(backs[0]).toHaveAttribute('aria-label', reflectCopy('mr').back);
        expect(backs[0].querySelector('svg')).not.toBeNull();
        fireEvent.click(backs[0]);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('back at the top the big bar returns', () => {
        sheet();
        const body = screen.getByTestId('rf-feed-body');
        scrollTo(body, 120);
        expect(screen.getByTestId('rf-feed-slimbar')).toBeInTheDocument();
        scrollTo(body, 0);
        expect(screen.queryByTestId('rf-feed-slimbar')).toBeNull();
        expect(screen.getByTestId('rf-feed-back')).toHaveTextContent(reflectCopy('mr').back);
    });

    it('a sheet with no title to show keeps its big bar however far it is scrolled', () => {
        render(<Sheet testId="rf-x" label="x" z="z-50" onBack={vi.fn()}><div>y</div></Sheet>);
        scrollTo(screen.getByTestId('rf-x-body'), 300);
        expect(screen.queryByTestId('rf-x-slimbar')).toBeNull();
        expect(screen.getByTestId('rf-x-back')).toBeInTheDocument();
    });
});
