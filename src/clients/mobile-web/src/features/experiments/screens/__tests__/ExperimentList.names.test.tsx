// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (register S2; founder language rule: Marathi mode Marathi only, names included) - the crop's name on the
// experiments list and on a waiting idea's row is said in the language he reads; the plot's name is his own text.
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import type { LocalExperiment } from '../../data/experimentsLocal';
import { ExperimentList } from '../ExperimentList';

const experiment = (cropName: string): LocalExperiment => ({
    id: 'e1', displayNo: 1, farmId: 'f', plotId: 'p', cropCycleId: null, cropName, plotName: 'विहिरीजवळ', status: 'running', ideaText: 'कल्पना', ideaMode: 'typed',
    startKind: 'now', startDate: '2026-11-30', remindersOn: false, version: null, versionNo: 0, answers: [], answersReadable: true, observations: [], logLinks: [],
    close: null, createdByUserId: null, createdAtUtc: '2026-11-30T06:00:00.000Z', pending: false, sathiPending: false, draftReady: false, nextDue: null,
});
const list = (cropName: string) => render(
    <ExperimentList experiments={[experiment(cropName)]} today="2026-11-30" mayStart onOpen={vi.fn()} onNew={vi.fn()} onBack={vi.fn()}
        ideas={[{ id: 'i1', farmId: 'f', plotId: 'p', cropCycleId: null, cropName, plotName: 'विहिरीजवळ', words: null }]} />,
);

afterEach(cleanup);

describe('crop names on the experiments list', () => {
    it('Marathi mode shows the crop in Marathi', () => {
        h.language = 'mr';
        list('Grapes');
        for (const id of ['experiment-row-e1', 'idea-row-i1']) {
            expect(screen.getByTestId(id)).toHaveTextContent('द्राक्ष');
            expect(screen.getByTestId(id)).not.toHaveTextContent(/grape/i);
        }
    });

    it('English mode shows it in English', () => {
        h.language = 'en';
        list('द्राक्ष');
        for (const id of ['experiment-row-e1', 'idea-row-i1']) expect(screen.getByTestId(id)).toHaveTextContent(/grape.* · विहिरीजवळ/i);
    });
});
