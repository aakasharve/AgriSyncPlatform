// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 * The plot card says how its boundary was made and, plainly, when the server does not have it.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { getDatabase, resetDatabase, type MutationQueueStatus } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import type { CropProfile, Plot, PlotGeoData } from '../../../domain/types/farm.types';
import { boundaryWords } from '../../mapping/boundary/boundaryWords';
import StructureSection from '../sections/StructureSection';

const words = boundaryWords('mr');
const shape: PlotGeoData = { boundary: [], center: { lat: 20, lng: 74 }, calculatedAreaAcres: 1.44, drawnAt: '2026-12-07T04:00:00.000Z', source: 'gps_walk' };

const crops = (geoData?: PlotGeoData): CropProfile[] => [{
    id: 'c1', name: 'Grapes', iconName: 'Grape', color: 'bg-purple-500', activeScheduleId: null,
    supportedTasks: ['General'], workflow: [], createdAt: '2026-01-01',
    plots: [{ id: 'p1', name: 'P1', variety: '', startDate: '2026-01-01', createdAt: '2026-01-01', baseline: { totalArea: 2, unit: 'Acre' }, geoData } as Plot],
} as CropProfile];

const show = (geoData?: PlotGeoData, canAddPlot = true) => render(
    <StructureSection
        crops={crops(geoData)} isAddingCrop={false} setIsAddingCrop={vi.fn()} newCropData={{}} setNewCropData={vi.fn()}
        cropNameError="" setCropNameError={vi.fn()} normalizeCropName={n => n} normalizedNewCropName="" isDuplicateCropName={false}
        handleAddCrop={vi.fn()} setMappingPlotId={vi.fn()} deletePlot={vi.fn()} setWizardCropId={vi.fn()} onOpenScheduleLibrary={vi.fn()}
        canAddPlot={canAddPlot}
    />,
);

const queue = (status: MutationQueueStatus) => getDatabase().mutationQueue.add({
    deviceId: 'd', clientRequestId: 'r1', clientCommandId: 'r1', mutationType: SyncMutationName.SetPlotBoundary,
    payload: { plotId: 'p1' }, status, createdAt: shape.drawnAt, updatedAt: shape.drawnAt, retryCount: 0,
});

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* none */ }
    await resetDatabase();
});
afterEach(() => cleanup());

describe('the plot card and its boundary', () => {
    it('names a walked boundary with its area, and says nothing more once the server holds it', () => {
        show({ ...shape, serverVersion: 1 });
        expect(screen.getByTestId('plot-boundary-chip')).toHaveTextContent(words.cardWalked(1.44));
        expect(screen.queryByTestId('plot-boundary-status')).not.toBeInTheDocument();
    });

    it.each([
        ['PENDING' as const, words.cardWaiting],
        ['REJECTED_USER_REVIEW' as const, words.cardRefused],
    ])('says where a %s save stands', async (status, line) => {
        await queue(status);
        show({ ...shape, clientRequestId: 'r1' });
        await waitFor(() => expect(screen.getByTestId('plot-boundary-status')).toHaveTextContent(line));
    });

    it('says a boundary that never left this phone is only here', () => {
        show(shape);
        expect(screen.getByTestId('plot-boundary-status')).toHaveTextContent(words.cardLocalOnly);
    });

    it('lets a seat without the farm-setup authority look, never make', () => {
        const view = show({ ...shape, serverVersion: 1 }, false);
        expect(screen.getByTestId('plot-map-p1')).toHaveTextContent(words.cardSee);
        view.unmount();
        show(undefined, false);
        expect(screen.queryByTestId('plot-map-p1')).not.toBeInTheDocument();
    });
});
