// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (register S2; approved prototype v3-app.js r-tech card and sheet) - where the research sheet opens: the
// experiment page's button and the creation deck's review card; with the farm's and the person's names as this phone holds them.
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../shared/hooks/useUiPref', () => ({ useUiPref: (_k: string, d: unknown) => [d, vi.fn()] as const }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { FARM, HASH, PLOT, USER, draft, question } from '../../data/__tests__/fisFixtures';
import type { FisQuestionsResponseType } from '../../../../../../../../sync-contract/schemas/fis-api.zod';
import { CreationDeck, type CreationDeps } from '../CreationDeck';
import { PageHarness, freshDb, seed } from './p7Harness';

configure({ asyncUtilTimeout: 15000 });
vi.setConfig({ testTimeout: 60000 });

const farmRow = () => getDatabase().farms.put({ id: FARM, payload: { id: FARM, name: 'पाटील मळा' } } as never);
async function click(testId: string) {
    const target = await screen.findByTestId(testId);
    await act(async () => { fireEvent.click(target); });
}
async function typeInto(text: string) {
    const open = await screen.findByRole('button', { name: 'लिहून सांगा' });
    await act(async () => { fireEvent.click(open); });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' })); });
}

beforeEach(async () => {
    h.language = 'mr';
    vi.stubGlobal('matchMedia', (m: string) => ({ matches: m.includes('reduce'), media: m, addEventListener() {}, removeEventListener() {} }));
    await freshDb();
    await getDatabase().farms.clear();
    await farmRow();
});
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 300)); }); cleanup(); vi.unstubAllGlobals(); });

describe('the research sheet on the experiment page', () => {
    it('opens from "संशोधन आराखडा (तांत्रिक)" with the note, the recorded data and the real names, and closes', async () => {
        const e = await seed({
            answers: [{ id: '66666666-6666-4666-8666-666666666669', question: question('change'), answer: { key: 'change', text: 'एक लिटर ठिबकने', mode: 'voice' }, questionSource: 'sathi', byUserId: USER, answeredAtUtc: '2026-11-30T06:00:00.000Z' }],
        });
        render(<PageHarness start={e} today="2026-11-30" nameOf={id => (id === USER ? 'सुनील' : null)} />);
        expect(screen.queryByTestId('protocol-sheet')).toBeNull();
        expect(screen.getByTestId('experiment-protocol')).toHaveTextContent('संशोधन आराखडा (तांत्रिक)');
        await click('experiment-protocol');
        const sheet = screen.getByTestId('protocol-sheet');
        expect(within(sheet).getByTestId('protocol-notice')).toHaveTextContent('शेतकऱ्याला भरायचं नसतं');
        await waitFor(() => expect(within(sheet).getByTestId('protocol-contributor')).toHaveTextContent('Farm: पाटील मळा'));
        expect(within(sheet).getByTestId('protocol-contributor')).toHaveTextContent('Idea recorded by: सुनील');
        expect(within(sheet).getByTestId('protocol-intervention')).toHaveTextContent('एक लिटर ठिबकने');
        expect(within(sheet).getByTestId('protocol-effect')).toHaveTextContent('Not recorded yet.');
        expect(within(sheet).getByTestId('protocol-literature')).toHaveTextContent('Not checked. No references claimed.');
        expect(sheet.textContent).not.toMatch(/\bAI\b/);
        await click('protocol-close');
        expect(screen.queryByTestId('protocol-sheet')).toBeNull();
    });

    it('in English mode the page button and the sheet\'s own words are English', async () => {
        h.language = 'en';
        const e = await seed();
        render(<PageHarness start={e} today="2026-11-30" />);
        await click('experiment-protocol');
        expect(screen.getByTestId('protocol-sheet')).toHaveAttribute('aria-label', 'Research sheet');
        expect(screen.getByTestId('protocol-notice').textContent).not.toMatch(/\p{Script=Devanagari}/u);
    });
});

describe('the research sheet on the review card', () => {
    const asked: FisQuestionsResponseType = {
        experimentType: 'nutrition', typeLabel: 'पीक पोषण', typeEn: 'Crop nutrition', understood: { change: 'सोयाबीनचं पाणी', expectation: 'मणी मोठे' },
        known: [], match: null, matchChecked: true, questions: [{ ...question('change'), text: 'नेमकं काय देणार?' }], source: 'sathi',
        promptVersion: 'fis-questions.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite',
    };
    const deps = (): CreationDeps => ({
        db: getDatabase(),
        api: { fisQuestions: vi.fn().mockResolvedValue(asked), fisDraft: vi.fn().mockResolvedValue({ draft, source: 'sathi', retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }) },
        isOnline: () => true, transcribe: vi.fn().mockResolvedValue(null), askReminderPermission: vi.fn(), language: 'mr',
    });

    it('sums up the design, hypothesis, unit and readiness, and opens the whole sheet before anything is confirmed', async () => {
        render(<CreationDeck farmId={FARM} plotId={PLOT} cropCycleId={null} onDone={vi.fn()} onOpenExisting={vi.fn()} authorName="सुनील" deps={deps()} />);
        await typeInto('नवी कल्पना');
        await screen.findByTestId('q-change-mic-btn');
        await typeInto('एक लिटर');
        const summary = await screen.findByTestId('creation-tech-summary');
        expect(summary).toHaveTextContent('Comparative, non-randomised paired');
        expect(summary).toHaveTextContent('h1');
        expect(summary).toHaveTextContent('rows');
        expect(summary).toHaveTextContent('Idea documented');
        await click('creation-open-sheet');
        const sheet = screen.getByTestId('protocol-sheet');
        expect(within(sheet).getByTestId('protocol-contributor')).toHaveTextContent('Idea recorded by: सुनील');
        expect(within(sheet).getByTestId('protocol-intervention')).toHaveTextContent('एक लिटर');
        expect(within(sheet).getByTestId('protocol-integrity')).toHaveTextContent('not confirmed');
        expect(within(sheet).getByTestId('protocol-evidence')).toHaveTextContent('not started');
    });
});
