// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P7) - the experiment page: missed days stay missed and never count, every record keeps its author,
// an offline observation reaches "तपासायची नोंद" once Sathi read it, a seat that only sees its own records gets no review buttons, and the finish
// deck queues one close however often it is pressed.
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
vi.mock('../../../../shared/hooks/useUiPref', () => ({ useUiPref: (_k: string, d: unknown) => [d, vi.fn()] as const }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { recordObservationForSathi } from '../../data/experimentCommands';
import { getLocalExperiment } from '../../data/experimentsLocal';
import { runFisPending, type FisPendingApi } from '../../data/fisPendingWorker';
import { AT, EXP, FARM, HASH, reading } from '../../data/__tests__/fisFixtures';
import { ExperimentPage } from '../ExperimentPage';
import { MUK, PageHarness, WLOG, freshDb, queued, seed, workLogObservation } from './p7Harness';

afterEach(cleanup);
beforeEach(freshDb);

describe('ExperimentPage', () => {
    it('missed day shows "राहिलं · नोंद नाही" and readiness ignores it', async () => {
        const e = await seed({ startDate: '2026-11-20' }, '2026-11-30');
        render(<ExperimentPage experiment={e} today="2026-11-30" farmRole="PrimaryOwner" onBack={vi.fn()} onObserve={vi.fn()} onChanged={vi.fn()} />);
        expect(screen.getByTestId('experiment-missed-p1')).toHaveTextContent('राहिलं · नोंद नाही');
        expect(screen.getByTestId('experiment-missed-p2')).toHaveTextContent('राहिलं · नोंद नाही');
        expect(screen.getByTestId('experiment-missed-notice')).toHaveTextContent('साथी भरून काढत नाही');
        expect(screen.getByTestId('experiment-readiness')).toHaveTextContent('कल्पना नोंदली');
    });

    it('mukadam\'s observation shows his name', async () => {
        const e = await seed({
            observations: [{ ...workLogObservation(), id: '99999999-9999-4999-8999-999999999991', source: 'Farmer', dailyLogId: null, reviewedAtRecord: true, outcome: 'base', planItemId: 'p1', dayNumber: 0 }],
        });
        render(<ExperimentPage experiment={e} today="2026-11-30" farmRole="PrimaryOwner" onBack={vi.fn()} onObserve={vi.fn()} onChanged={vi.fn()}
            nameOf={id => (id === MUK ? 'शंकर' : null)} />);
        expect(screen.getByTestId('experiment-journey')).toHaveTextContent('शंकर यांनी नोंदवलं');
    });

    it('offline observation is unreviewed and shows in तपासायची नोंद after structuring', async () => {
        await seed();
        const db = getDatabase();
        await recordObservationForSathi(db, {
            experimentId: EXP, farmId: FARM, planItemId: 'p1', dayNumber: 0, recordedAtUtc: AT, said: 'तीनशे बारा ग्रॅम', saidMode: 'typed', outcome: 'base',
            followUp: null, audio: null, language: 'mr',
        });
        const before = (await getLocalExperiment(db, EXP, '2026-11-30'))!;
        expect(before.observations[0].reviewed).toBe(false);
        const api: FisPendingApi = {
            fisQuestions: vi.fn(), fisDraft: vi.fn(),
            fisObservation: vi.fn().mockResolvedValue({ reading, source: 'sathi', promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }),
        };
        await runFisPending(db, api, { isOnline: () => true });
        const after = (await getLocalExperiment(db, EXP, '2026-11-30'))!;
        render(<ExperimentPage experiment={after} today="2026-11-30" farmRole="PrimaryOwner" onBack={vi.fn()} onObserve={vi.fn()} onChanged={vi.fn()} />);
        const review = screen.getByTestId('worklog-review');
        expect(review).toHaveTextContent('तपासायची नोंद');
        expect(review).toHaveTextContent('साथीने समजून घेतलं — तपासा');
        expect(review).toHaveTextContent('तीनशे बारा ग्रॅम');
    });

    it('own-records-only seat sees the plan, his own observations, and no review buttons', async () => {
        const e = await seed({ observations: [workLogObservation()] });
        render(<ExperimentPage experiment={e} today="2026-11-30" farmRole="Worker" onBack={vi.fn()} onObserve={vi.fn()} onChanged={vi.fn()} />);
        expect(screen.getByTestId('experiment-plan')).toHaveTextContent('निरीक्षण आणि पुरावा योजना');
        expect(screen.getByTestId(`review-pending-${WLOG}`)).toHaveTextContent('तपासायचं बाकी');
        expect(screen.queryByTestId(`review-keep-${WLOG}`)).toBeNull();
        expect(screen.queryByTestId(`review-not-${WLOG}`)).toBeNull();
    });

    it('finish twice queues one close', async () => {
        const e = await seed();
        render(<PageHarness start={e} today="2026-11-30" />);
        fireEvent.click(screen.getByTestId('experiment-finish'));
        fireEvent.click(await screen.findByTestId('finish-kind-done'));
        fireEvent.click(screen.getByRole('button', { name: 'लिहून सांगा' }));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'फरक दिसला पण थोडाच' } });
        fireEvent.click(screen.getByRole('button', { name: 'हे ठेवा' }));
        fireEvent.click(await screen.findByTestId('finish-outcome-up'));
        await act(async () => {
            fireEvent.click(screen.getByTestId('finish-save'));
            fireEvent.click(screen.getByTestId('finish-save'));
        });
        await waitFor(async () => expect(await queued(SyncMutationName.ExperimentClose)).toHaveLength(1));
        const close = (await queued(SyncMutationName.ExperimentClose))[0].payload as Record<string, unknown>;
        expect(close).toMatchObject({ experimentId: EXP, kind: 'done', conclusion: 'फरक दिसला पण थोडाच', conclusionMode: 'typed', outcome: 'up' });
        expect(await screen.findByTestId('finish-saved')).toHaveTextContent('प्रयोग पूर्ण');
    });
});
