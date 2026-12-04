// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-211b, D-211c) - every way into शेतीतील प्रयोग:
//   - zero experiments: the card opens the app's own CTX-1 crop -> plot wizard (CropSelector stepper, unchanged), then the creation deck;
//   - one or more: the card opens STRAIGHT to the list (even with one), with no crop or plot picker drawn;
//   - "+ नवीन प्रयोग" on the list: the wizard, then the creation deck;
//   - a reminder tap (experimentId + deck 'observation'): that experiment's observation deck; an unknown id: the list.
// The decks are handed in (the creation deck is lane P-b's), so here they are small stand-ins that show what they were given.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ language: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: h.language }),
}));
vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { ExperimentsPlace, type ExperimentsPlaceProps } from '../ExperimentsPlace';
import { CreationDeck as RealCreationDeck } from '../CreationDeck';
import { requestExperimentsOpen, takeExperimentsRequest } from '../../experimentsNav';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileExperiments, fisMayStartKey } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { EXP, FARM, PLOT, serverExperiment } from '../../data/__tests__/fisFixtures';
import type { CropProfile } from '../../../../types';

const PLOT_B = '66666666-6666-4666-8666-666666666666';
const crops = [
    { id: 'grape', name: 'द्राक्ष', iconName: 'Grape', color: 'bg-violet-500', plots: [{ id: PLOT, name: 'प्लॉट १' }, { id: PLOT_B, name: 'प्लॉट २' }] },
] as unknown as CropProfile[];

const Creation: NonNullable<ExperimentsPlaceProps['CreationDeck']> = ({ farmId, plotId }) => (
    <div data-testid="creation-deck" data-farm={farmId} data-plot={plotId} />
);
const Observation: NonNullable<ExperimentsPlaceProps['ObservationDeck']> = ({ experiment }) => (
    <div data-testid="observation-deck" data-id={experiment.id} />
);
const Page: NonNullable<ExperimentsPlaceProps['ExperimentPage']> = ({ experiment }) => <div data-testid="experiment-page" data-id={experiment.id} />;

const place = (extra: Partial<ExperimentsPlaceProps> = {}) => render(
    <ExperimentsPlace farmId={FARM} crops={crops} farmRole="PrimaryOwner" onBack={() => {}}
        CreationDeck={Creation} ObservationDeck={Observation} ExperimentPage={Page} {...extra} />,
);

const seedOne = async () => {
    await reconcileExperiments(getDatabase(), { experiments: [serverExperiment()] } as unknown as SyncPullResponse);
};

const pickPlot = (id: string) => {
    if (!screen.queryByTestId('flow-step-plot')) fireEvent.click(screen.getByTestId('flow-crop-grape'));
    fireEvent.click(screen.getByTestId(`flow-plot-${id}`));
};

afterEach(cleanup);
beforeEach(async () => {
    h.language = 'mr';
    takeExperimentsRequest();
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([
        db.experiments.clear(), db.experimentVersions.clear(), db.experimentObservations.clear(), db.mutationQueue.clear(), db.appMeta.clear(),
        db.fisPendingAi.clear(), db.fisDrafts.clear(),
    ]);
});

describe('entry into शेतीतील प्रयोग (D-211c)', () => {
    it('first visit with no experiment: card -> CropSelector stepper -> creation deck', async () => {
        place();
        await screen.findByTestId('flow-step-crop');
        expect(screen.queryByTestId('experiment-list')).toBeNull();
        expect(screen.getByTestId('fis-place-lead')).toHaveTextContent('कोणत्या पिकात प्रयोग?');
        pickPlot(PLOT);
        fireEvent.click(screen.getByTestId('fis-place-choose'));
        const deck = await screen.findByTestId('creation-deck');
        expect(deck).toHaveAttribute('data-plot', PLOT);
        expect(deck).toHaveAttribute('data-farm', FARM);
    });

    it('the real creation deck opens with a working back button that returns to the crop and plot pick', async () => {
        place({ CreationDeck: RealCreationDeck });
        await screen.findByTestId('flow-step-crop');
        pickPlot(PLOT);
        fireEvent.click(screen.getByTestId('fis-place-choose'));
        await screen.findByTestId('creation-deck');
        await screen.findByTestId('creation-story');
        fireEvent.click(screen.getByTestId('page-back'));
        await screen.findByTestId('flow-step-crop');
        expect(screen.queryByTestId('creation-deck')).toBeNull();
    });

    it('second visit with one experiment: card -> list, no crop/plot picker rendered', async () => {
        await seedOne();
        place();
        await screen.findByTestId('experiment-list');
        expect(screen.queryByTestId('flow-step-crop')).toBeNull();
        expect(screen.queryByTestId('flow-step-plot')).toBeNull();
        const row = screen.getByTestId(`experiment-row-${EXP}`);
        expect(row).toHaveTextContent('प्रयोग ०१');
        expect(row).toHaveTextContent('आंबवलेल्या सोयाबीनचा परिणाम');
        expect(row).toHaveTextContent('सुरू आहे');
        expect(row).toHaveTextContent(/पुढचं निरीक्षण|आज निरीक्षण/);
        fireEvent.click(screen.getByTestId(`experiment-open-${EXP}`));
        expect(await screen.findByTestId('experiment-page')).toHaveAttribute('data-id', EXP);
    });

    it('list "+ नवीन प्रयोग" -> CropSelector stepper -> creation deck', async () => {
        await seedOne();
        place();
        fireEvent.click(await screen.findByTestId('experiment-new'));
        await screen.findByTestId('flow-step-crop');
        pickPlot(PLOT_B);
        fireEvent.click(screen.getByTestId('fis-place-choose'));
        expect(await screen.findByTestId('creation-deck')).toHaveAttribute('data-plot', PLOT_B);
    });

    it('reminder request opens that experiment\'s observation deck', async () => {
        await seedOne();
        requestExperimentsOpen({ experimentId: EXP, deck: 'observation' });
        place();
        expect(await screen.findByTestId('observation-deck')).toHaveAttribute('data-id', EXP);
        expect(screen.queryByTestId('experiment-list')).toBeNull();
    });

    it('reminder request while the place is open moves it to the observation deck', async () => {
        await seedOne();
        place();
        await screen.findByTestId('experiment-list');
        requestExperimentsOpen({ experimentId: EXP, deck: 'observation' });
        expect(await screen.findByTestId('observation-deck')).toHaveAttribute('data-id', EXP);
    });

    it('reminder request for unknown id opens the list', async () => {
        await seedOne();
        requestExperimentsOpen({ experimentId: '99999999-9999-4999-8999-999999999999', deck: 'observation' });
        place();
        await screen.findByTestId('experiment-list');
        expect(screen.queryByTestId('observation-deck')).toBeNull();
    });

    it('two plots chosen keeps the button disabled', async () => {
        place();
        await screen.findByTestId('flow-step-crop');
        pickPlot(PLOT);
        expect(screen.getByTestId('fis-place-choose')).not.toBeDisabled();
        fireEvent.click(screen.getByTestId(`flow-plot-${PLOT_B}`));
        expect(screen.getByTestId('fis-place-choose')).toBeDisabled();
        expect(screen.getByTestId('fis-place-one-plot')).toHaveTextContent('एकाच प्लॉटवर एक प्रयोग');
    });

    it('seat that may not start sees a greyed "+ नवीन प्रयोग" and the owner line', async () => {
        await seedOne();
        await getDatabase().appMeta.put({ key: fisMayStartKey(FARM), value: false, updatedAt: new Date().toISOString() });
        place({ farmRole: 'Worker' });
        const button = await screen.findByTestId('experiment-new');
        expect(button).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(button);
        expect(screen.getByTestId('experiment-may-not-start')).toHaveTextContent('मालकांनी "प्रयोग" चालू केल्यावर तुम्ही नवीन प्रयोग सुरू करू शकता');
        expect(screen.queryByTestId('flow-step-crop')).toBeNull();
    });

    it('zero experiments and may not start: the owner line instead of the wizard', async () => {
        await getDatabase().appMeta.put({ key: fisMayStartKey(FARM), value: false, updatedAt: new Date().toISOString() });
        place({ farmRole: 'Worker' });
        await screen.findByTestId('experiment-may-not-start');
        expect(screen.queryByTestId('flow-step-crop')).toBeNull();
    });

    it('English mode shows English only', async () => {
        h.language = 'en';
        await seedOne();
        place();
        const list = await screen.findByTestId('experiment-list');
        const own = Array.from(list.querySelectorAll('[data-words="page"]')).map(n => n.textContent ?? '').join(' ');
        expect(own).toContain('Experiment 01');
        expect(own).toContain('+ New experiment');
        expect(own).not.toMatch(/[ऀ-ॿ]/);
    });
});
