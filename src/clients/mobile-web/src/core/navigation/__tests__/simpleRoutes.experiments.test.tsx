// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P5 / P6) - the route 'experiments' hands its place the three real screens, the creation deck among them.
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AppRouterContext } from '../routeContext';
import { renderExperimentsRoute } from '../simpleRoutes';
import { CreationDeck } from '../../../features/experiments/screens/CreationDeck';
import { ExperimentPage } from '../../../features/experiments/screens/ExperimentPage';
import { ObservationDeck } from '../../../features/experiments/screens/ObservationDeck';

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
