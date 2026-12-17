// @vitest-environment jsdom
// spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L2) - the founder's PC test 8: "the mic isn't responding" in an experiment note.
// Cause: the story deck's wrapper (`.fis-deckwrap`) is `flex: 1` with an absolutely placed scroller, so it only has a height when its parent is a
// fixed-height flex column (the creation deck makes one). The observation, finish and objective decks put it in a plain block: the wrapper is 0 px
// high, the scroller is clipped to nothing, the mic is invisible and the page behind it takes every tap. jsdom has no layout, so the test pins
// the parent: a flex column with a viewport height, the same as the creation deck.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../shared/hooks/useUiPref', async () => {
    const react = await import('react');
    return { useUiPref: (_k: string, d: unknown) => react.useState(d) };
});

import { FinishDeck } from '../FinishDeck';
import { ObjectiveDeck } from '../ObjectiveDeck';
import { ObservationDeck } from '../ObservationDeck';
import { freshDb, seed } from './p7Harness';

afterEach(cleanup);
beforeEach(freshDb);

const hasHeightedColumn = (el: HTMLElement) => {
    const cls = el.className.split(/\s+/);
    return cls.includes('flex') && cls.includes('flex-col') && cls.some(c => /^h-\[100d?vh\]$/.test(c) || c === 'h-screen');
};

describe('R16 L2: a deck that holds the story wrapper gives it a height', () => {
    it.each([
        ['observation', 'observation-deck'],
        ['finish', 'finish-deck'],
        ['objective', 'objective-deck'],
    ])('%s deck root is a viewport-high flex column and the story sits directly in it', async (which, testId) => {
        const e = await seed({}, '2026-12-03');
        const noop = vi.fn();
        if (which === 'observation') render(<ObservationDeck experiment={e} today="2026-12-03" onDone={noop} onClose={noop} />);
        else if (which === 'finish') render(<FinishDeck experiment={e} onDone={noop} onClose={noop} />);
        else render(<ObjectiveDeck experiment={e} today="2026-12-03" onDone={noop} onClose={noop} />);
        const root = screen.getByTestId(testId);
        expect(hasHeightedColumn(root)).toBe(true);
        const wrap = root.querySelector('.fis-deckwrap') as HTMLElement;
        expect(wrap.parentElement).toBe(root);
    });
});
