// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the plot doors land in ONE host: "तुमच्या शेतातला खरा प्लॉट
 * जोडा" opens the cards, "नमुना पहा" the sample plots, the stop sheet's "हद्द आखा" the setup page, and a door tapped before the host existed is
 * not lost. The cards and the sample screen are stood in for (they have their own tests); what is proved here is the wiring.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
}));
vi.mock('../../profile/farmSetup/useFarmSetup', () => ({ useFarmSetup: () => undefined }));
vi.mock('../../profile/hooks/useCropPlotState', () => ({ useCropPlotState: () => ({ handleSaveMap: async () => true }) }));
vi.mock('../../../infrastructure/storage/SessionStore', () => ({ SessionStore: { getCurrentFarmId: () => 'farm-1' } }));

const commit = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../commitMadePlot', () => ({ commitMadePlot: commit, realCommitDeps: (d: unknown) => d }));
const startFirstRecord = vi.hoisted(() => vi.fn(() => 'wholeFarm'));
vi.mock('../../../core/navigation/firstRecordStart', () => ({ startFirstRecord }));

vi.mock('../PlotCardsDeck', () => ({
    PlotCardsDeck: (p: { onCreate: (m: unknown) => void; onCancel: () => void; onSpeak?: () => void; onSetup?: () => void; farmId: string | null }) => (
        <div data-testid="deck-stub" data-farm={p.farmId}>
            <button type="button" data-testid="stub-create" onClick={() => p.onCreate({ crop: { id: 'c', name: 'N', isNew: false }, plot: { id: 'p' } })}>create</button>
            <button type="button" data-testid="stub-speak" onClick={p.onSpeak}>speak</button>
            <button type="button" data-testid="stub-setup" onClick={p.onSetup}>setup</button>
            <button type="button" data-testid="stub-cancel" onClick={p.onCancel}>cancel</button>
        </div>
    ),
}));
vi.mock('../SampleTour', () => ({
    SampleTour: (p: { onSpeak: () => void; onAddReal: () => void; onClose: () => void }) => (
        <div data-testid="sample-stub">
            <button type="button" data-testid="stub-sample-speak" onClick={p.onSpeak}>speak</button>
            <button type="button" data-testid="stub-sample-real" onClick={p.onAddReal}>real</button>
            <button type="button" data-testid="stub-sample-close" onClick={p.onClose}>close</button>
        </div>
    ),
}));

import { PlotsHost, type PlotsHostCtx } from '../PlotsHost';
import { openAddPlot, requestDrawBoundary, settleDoor, startSampleTour, takeDrawBoundaryRequest } from '../plotDoors';
import { announceBoundaryStop, clearBoundaryStop } from '../boundaryStop';

const makeCtx = () => ({ crops: [], farmerProfile: {}, handleUpdateCrops: vi.fn(), setCurrentRoute: vi.fn(), currentRoute: 'main' } as unknown as PlotsHostCtx);
const byId = (id: string) => screen.getByTestId(id);

beforeEach(() => { vi.clearAllMocks(); settleDoor(); clearBoundaryStop(); window.sessionStorage.clear(); });
afterEach(() => cleanup());

describe('PlotsHost', () => {
    it('shows nothing until a door is tapped', () => {
        render(<PlotsHost ctx={makeCtx()} />);
        expect(screen.queryByTestId('deck-stub')).toBeNull();
        expect(screen.queryByTestId('sample-stub')).toBeNull();
    });

    it('openAddPlot() opens the cards on this farm', () => {
        render(<PlotsHost ctx={makeCtx()} />);
        act(() => openAddPlot());
        expect(byId('deck-stub')).toHaveAttribute('data-farm', 'farm-1');
    });

    it('startSampleTour() opens the sample plots', () => {
        render(<PlotsHost ctx={makeCtx()} />);
        act(() => startSampleTour());
        expect(byId('sample-stub')).toBeInTheDocument();
    });

    it('a door tapped BEFORE the host mounted is not lost', () => {
        openAddPlot();
        render(<PlotsHost ctx={makeCtx()} />);
        expect(byId('deck-stub')).toBeInTheDocument();
    });

    it('the plot the cards make is committed with the farm\'s own list and farm', () => {
        const ctx = makeCtx();
        render(<PlotsHost ctx={ctx} />);
        act(() => openAddPlot());
        fireEvent.click(byId('stub-create'));
        expect(commit).toHaveBeenCalledTimes(1);
        const [made, deps] = commit.mock.calls[0] as unknown as [{ plot: { id: string } }, { farmId: string; crops: unknown[]; onUpdateCrops: unknown }];
        expect(made.plot.id).toBe('p');
        expect(deps).toMatchObject({ farmId: 'farm-1', crops: ctx.crops, onUpdateCrops: ctx.handleUpdateCrops });
    });

    it('"बोलायला सुरुवात करा" (cards or sample) opens the recorder on the WHOLE FARM and closes the screen', () => {
        const ctx = makeCtx();
        render(<PlotsHost ctx={ctx} />);
        act(() => startSampleTour());
        fireEvent.click(byId('stub-sample-speak'));
        expect(startFirstRecord).toHaveBeenCalledWith(ctx, { cropCount: 0, wholeFarmOffered: true });
        expect(screen.queryByTestId('sample-stub')).toBeNull();
    });

    it('"तुमच्या शेतातला खरा प्लॉट जोडा" on the sample screen goes on to the cards', () => {
        render(<PlotsHost ctx={makeCtx()} />);
        act(() => startSampleTour());
        fireEvent.click(byId('stub-sample-real'));
        expect(screen.queryByTestId('sample-stub')).toBeNull();
        expect(byId('deck-stub')).toBeInTheDocument();
    });

    it('"मांडणीत पाहा" opens the setup page', () => {
        const ctx = makeCtx();
        render(<PlotsHost ctx={ctx} />);
        act(() => openAddPlot());
        fireEvent.click(byId('stub-setup'));
        expect(ctx.setCurrentRoute).toHaveBeenCalledWith('profile');
        expect(screen.queryByTestId('deck-stub')).toBeNull();
    });

    it('the stop sheet\'s "हद्द आखा" opens the setup page, and leaves the plot for it exactly once', () => {
        const ctx = makeCtx();
        render(<PlotsHost ctx={ctx} />);
        act(() => announceBoundaryStop({ plots: [{ cropId: 'c1', plotId: 'p2', plotName: 'G2' }], saveOnWholeFarm: async () => true }));
        fireEvent.click(byId('boundary-stop-draw'));
        expect(ctx.setCurrentRoute).toHaveBeenCalledWith('profile');
        expect(takeDrawBoundaryRequest()).toEqual({ cropId: 'c1', plotId: 'p2' });
        expect(takeDrawBoundaryRequest()).toBeNull();
    });

    it('the stop sheet is mounted here (it shows over any screen)', () => {
        render(<PlotsHost ctx={makeCtx()} />);
        expect(screen.queryByTestId('boundary-stop')).toBeNull();
        act(() => requestDrawBoundary('c', 'p'));
        act(() => announceBoundaryStop({ plots: [{ cropId: 'c', plotId: 'p', plotName: 'G2' }], saveOnWholeFarm: async () => true }));
        expect(byId('boundary-stop')).toBeInTheDocument();
    });
});
