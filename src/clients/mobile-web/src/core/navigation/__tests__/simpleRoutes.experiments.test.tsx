// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P5 / P6) - the route 'experiments' hands its place the three real screens, the creation deck among them.
// spec: r18-build-plan-2026-12-31 (W4.1, D-242) - and a कामगार with प्रयोग switched off who reaches the route goes back to main.
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

import type { AppRouterContext } from '../routeContext';
import { renderExperimentsRoute } from '../simpleRoutes';
import { CreationDeck } from '../../../features/experiments/screens/CreationDeck';
import { ExperimentPage } from '../../../features/experiments/screens/ExperimentPage';
import { ObservationDeck } from '../../../features/experiments/screens/ObservationDeck';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { fisMayStartKey } from '../../../features/sync/pull/reconcilers/experimentsReconciler';

const ctx = {
    currentRoute: 'experiments', setCurrentRoute: vi.fn(), goBackOr: vi.fn(), crops: [], farmerProfile: { operators: [] }, activeFarmId: 'farm-1',
} as unknown as AppRouterContext;

describe('the experiments route', () => {
    it('hands the place the creation deck, the experiment page and the observation deck', () => {
        const node = renderExperimentsRoute(ctx) as React.ReactElement<{ children: React.ReactElement<Record<string, unknown>> }>;
        const props = node.props.children.props;
        expect(props.CreationDeck).toBe(CreationDeck);
        expect(props.ExperimentPage).toBe(ExperimentPage);
        expect(props.ObservationDeck).toBe(ObservationDeck);
    });
});

describe('the experiments route for a worker (D-242)', () => {
    it('worker opening the route goes back to main, and nothing of the place is drawn', async () => {
        await resetDatabase();
        await getDatabase().appMeta.put({ key: fisMayStartKey('farm-1'), value: false, updatedAt: '2026-12-31T00:00:00Z' });
        const goBackOr = vi.fn();
        const worker = { ...ctx, farmRole: 'Worker', goBackOr } as unknown as AppRouterContext;
        render(<>{renderExperimentsRoute(worker)}</>);
        await waitFor(() => expect(goBackOr).toHaveBeenCalledWith('main'));
        expect(screen.queryByTestId('experiments-place')).toBeNull();
        cleanup();
    });
});
