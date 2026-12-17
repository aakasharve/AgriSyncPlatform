// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "more room" option B, founder 17 Dec 2026).
 * The three big cards are ONE slim row of tabs that stays at the top; the name board and the red line scroll away with the page. While the red line is out
 * of sight the bottom bar carries its number (`redLineVisibility.ts`). The header in the scrolling page draws no box of its own around the tabs (a sticky
 * element only sticks inside its parent), so the tab row's parent is the scrolling page itself.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import React from 'react';

import { t as translate, type Language } from '../../../../i18n/translations';
import { isRedLineOutOfSight, resetRedLineVisibilityForTests } from '../../../oversight/redLineVisibility';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr' as Language, setLanguage: () => { }, t: (key: string) => translate(key, 'mr') }),
}));
vi.mock('../../../sync', () => ({
    useSyncQueueStatus: () => ({
        pendingCount: 0, failedCount: 0, stuckMutations: [], syncedCount: 0, pendingUploads: 0, failedUploads: 0, pendingAiJobs: 0,
        isOnline: true, lastSyncAt: null, hasLoaded: true,
    }),
    useUnqueueableLogCount: () => 0,
    SyncStatusDrawer: () => null,
}));

import AppHeader from '../AppHeader';

const farmContext = {
    farms: [{ farmId: 'farm-1', name: 'Arve Farm', role: 'PrimaryOwner', farmCode: 'ABC123', subscription: null }],
    currentFarmId: 'farm-1', onSwitchFarm: vi.fn(), onCreateFarm: vi.fn(), onJoinViaQr: vi.fn(),
};

const renderHeader = (over: Partial<React.ComponentProps<typeof AppHeader>> = {}) => render(
    <AppHeader currentRoute="main" currentView="reflect" onNavigate={vi.fn()} onViewChange={vi.fn()} farmContext={farmContext} navCardsOnlyOnMain scrollsWithPage {...over} />,
);

type Entry = Pick<IntersectionObserverEntry, 'isIntersecting' | 'target'>;
let observers: Array<{ cb: (e: Entry[]) => void; targets: Element[]; disconnected: boolean; options?: IntersectionObserverInit }> = [];
class FakeIO {
    rec: (typeof observers)[number];
    constructor(cb: (e: Entry[]) => void, options?: IntersectionObserverInit) { this.rec = { cb, targets: [], disconnected: false, options }; observers.push(this.rec); }
    observe(el: Element) { this.rec.targets.push(el); }
    unobserve() { /* unused */ }
    disconnect() { this.rec.disconnected = true; }
    takeRecords() { return []; }
}
const see = (visible: boolean) => act(() => {
    for (const o of observers) if (!o.disconnected) o.cb(o.targets.map(target => ({ isIntersecting: visible, target })));
});

beforeEach(() => { localStorage.clear(); observers = []; resetRedLineVisibilityForTests(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetRedLineVisibilityForTests(); });

describe('R17 more room B - the header in the scrolling page', () => {
    it('the tab row is sticky at the very top; the board and the red line are not (they scroll away)', async () => {
        await act(async () => { renderHeader(); });
        const tabs = screen.getByTestId('app-header-tabs');
        expect(tabs.style.position).toBe('sticky');
        expect(tabs.style.top).toBe('0px');
        expect(tabs).toContainElement(screen.getByTestId('oversight-nav-cards'));
        const board = screen.getByTestId('farm-nameboard');
        const red = screen.getByTestId('app-header-redline');
        expect(tabs).not.toContainElement(board);
        expect(tabs).not.toContainElement(red);
        expect(red).toContainElement(screen.getByTestId('strip-signals'));
        // the picture's order: board, tabs, red line
        expect(board.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(tabs.compareDocumentPosition(red) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // nothing around the tabs makes a box that would hold the sticking in: the header itself draws none
        const header = document.querySelector('header')!;
        expect(header.className).not.toMatch(/\bsticky\b/);
        expect(header.style.display).toBe('contents');
        expect(tabs.parentElement).toBe(header);
    });

    it('the three big cards are gone: one slim row, 48 px tabs, the same Marathi words', async () => {
        await act(async () => { renderHeader(); });
        const row = screen.getByTestId('oversight-nav-cards');
        expect(row.className).not.toMatch(/gap-2\b/);
        expect(row).toHaveTextContent('आजची कामे');
        expect(row).toHaveTextContent('पूर्ण शेतीचा आढावा');
        expect(row).toHaveTextContent('तुलना');
        expect(screen.getByTestId('oversight-nav-card-log').className).toContain('min-h-[48px]');
    });

    it('a place with no tabs keeps the old header: sticky as a whole, no tab row', async () => {
        await act(async () => { renderHeader({ currentRoute: 'procurement', scrollsWithPage: false }); });
        expect(screen.queryByTestId('app-header-tabs')).toBeNull();
        expect(screen.getByTestId('farm-nameboard')).toBeInTheDocument();
        expect(document.querySelector('header')!.className).toMatch(/\bsticky\b/);
    });

    it('outside the scrolling page (the preview) the tabs stay in the sticky header', async () => {
        await act(async () => { renderHeader({ scrollsWithPage: false }); });
        const header = document.querySelector('header')!;
        expect(header.className).toMatch(/\bsticky\b/);
        expect(header).toContainElement(screen.getByTestId('oversight-nav-cards'));
        expect(screen.queryByTestId('app-header-redline')).toBeNull();
    });

    it('the red line is watched: out of sight -> the bar is told, in sight -> told again, gone with the header', async () => {
        vi.stubGlobal('IntersectionObserver', FakeIO);
        const { unmount } = renderHeader();
        await act(async () => { /* effects */ });
        expect(observers.length).toBeGreaterThan(0);
        expect(observers.some(o => o.targets.includes(screen.getByTestId('app-header-redline')))).toBe(true);
        expect(isRedLineOutOfSight()).toBe(false);
        see(false);
        expect(isRedLineOutOfSight()).toBe(true);
        see(true);
        expect(isRedLineOutOfSight()).toBe(false);
        see(false);
        expect(isRedLineOutOfSight()).toBe(true);
        unmount();
        expect(isRedLineOutOfSight()).toBe(false);
        expect(observers.every(o => o.disconnected)).toBe(true);
    });

    it('the line hides behind the tabs: the watch box starts under the tab row', async () => {
        vi.stubGlobal('IntersectionObserver', FakeIO);
        renderHeader();
        await act(async () => { /* effects */ });
        const o = observers.find(x => x.targets.length > 0)!;
        expect(o.options?.rootMargin).toMatch(/^-\d+px 0px 0px 0px$/);
    });

    it('with no IntersectionObserver (an old webview, jsdom) the line is simply taken as in sight', async () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        await act(async () => { renderHeader(); });
        expect(isRedLineOutOfSight()).toBe(false);
        expect(screen.getByTestId('app-header-redline')).toBeInTheDocument();
    });
});
