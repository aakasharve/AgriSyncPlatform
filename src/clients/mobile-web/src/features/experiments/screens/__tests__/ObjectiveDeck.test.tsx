// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P7 Step 6, cut line) - a new objective: "याच प्रयोगात" adds it as a NEW dated version (its own fresh
// versionId; the earlier version is never changed); the page's "नवीन उद्दिष्ट सांगा" opens the deck.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../shared/hooks/useUiPref', async () => {
    const react = await import('react');
    return { useUiPref: (_k: string, d: unknown) => react.useState(d) };
});

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { getLocalExperiment } from '../../data/experimentsLocal';
import { EXP } from '../../data/__tests__/fisFixtures';
import { ObjectiveDeck } from '../ObjectiveDeck';
import { PageHarness, freshDb, queued, seed } from './p7Harness';

const tell = (text: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'लिहून सांगा' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' }));
};

afterEach(cleanup);
beforeEach(freshDb);

describe('ObjectiveDeck', () => {
    it('objective "same" bumps the version number with a fresh versionId', async () => {
        const e = await seed({}, '2026-12-03');
        expect(e.versionNo).toBe(1);
        render(<ObjectiveDeck experiment={e} today="2026-12-03" onDone={vi.fn()} onClose={vi.fn()} />);
        tell('गोडवा पण वाढतो का ते बघायचंय');
        fireEvent.click(screen.getByTestId('objective-choice-same'));
        expect(screen.getByTestId('objective-note')).toHaveTextContent('दिवस ३ ला जोडलं');
        await act(async () => { fireEvent.click(screen.getByTestId('objective-save')); fireEvent.click(screen.getByTestId('objective-save')); });
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentObjectiveAdd)).toHaveLength(1));
        const added = (await queued(SyncMutationName.ExperimentObjectiveAdd))[0].payload as Record<string, unknown>;
        expect(added).toMatchObject({ experimentId: EXP, baseVersionNo: 1, placement: 'same', saidText: 'गोडवा पण वाढतो का ते बघायचंय', objective: { id: 'O2', text: 'गोडवा पण वाढतो का ते बघायचंय' } });
        expect(added.versionId).not.toBe('55555555-5555-4555-8555-555555555555');
        expect((await getLocalExperiment(getDatabase(), EXP, '2026-12-03'))!.versionNo).toBe(2);
        expect(await screen.findByTestId('objective-saved')).toBeInTheDocument();
    });

    it('the page offers "नवीन उद्दिष्ट सांगा" and opens the deck', async () => {
        const e = await seed();
        render(<PageHarness start={e} today="2026-11-30" />);
        fireEvent.click(screen.getByText('उद्दिष्टं आणि निकष'));
        fireEvent.click(screen.getByTestId('experiment-new-objective'));
        expect(await screen.findByTestId('objective-deck')).toBeInTheDocument();
    });
});
