// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G57 - a record shared by several plots makes ONE warning per plot, all in the same words
 * (`RecordWarningPlaces`). Without the plot's name the cards are identical and he cannot tell which plot is which.
 */
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, configure, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../core/session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: 'farm-57' }) }));
vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({ getAuthSession: () => ({ accessToken: 'token' }) }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import ComplianceSignalsPage from '../ComplianceSignalsPage';

configure({ asyncUtilTimeout: 5000 });

const SENTENCE = 'ही अनेक प्लॉटची एकच नोंद आहे.';
const warning = (id: string, plotId: string) => ({
    id, farmId: 'farm-57', plotId, ruleCode: 'WRONG_MIX', severity: 'NeedsAttention', suggestedAction: 'OpenPlot',
    titleEn: 'Mix to check', titleMr: 'मिश्रण तपासा', descriptionEn: 'One record over several plots.', descriptionMr: SENTENCE,
    payloadJson: '{}', firstSeenAtUtc: '2026-12-04T04:00:00Z', lastSeenAtUtc: '2026-12-04T04:00:00Z', isOpen: true,
});

beforeEach(async () => {
    const db = getDatabase();
    await db.open();
    await Promise.all(db.tables.map(t => t.clear()));
    await db.plots.bulkPut([
        { id: 'p-1', farmId: 'farm-57', payload: { id: 'p-1', name: 'वरचा मळा' } },
        { id: 'p-2', farmId: 'farm-57', payload: { id: 'p-2', name: 'खालचा मळा' } },
    ] as never[]);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const serve = (signals: unknown[]) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => signals })));

describe('G57 - each warning card names its plot', () => {
    it('two warnings of one shared record are told apart by the plot', async () => {
        serve([warning('sig-a', 'p-1'), warning('sig-b', 'p-2')]);

        render(<ComplianceSignalsPage />);

        await waitFor(() => expect(screen.getAllByTestId('signal-plot-name')).toHaveLength(2));
        expect(screen.getAllByTestId('signal-plot-name').map(n => n.textContent).sort()).toEqual(['खालचा मळा', 'वरचा मळा']);
        expect(screen.getAllByText(SENTENCE)).toHaveLength(2);
    });

    it('a plot this phone does not know is not named, and no id is shown in its place', async () => {
        serve([warning('sig-c', '9f9f9f9f-0000-4000-8000-000000000057')]);

        render(<ComplianceSignalsPage />);

        await waitFor(() => expect(screen.getByText(SENTENCE)).toBeInTheDocument());
        expect(screen.queryByTestId('signal-plot-name')).toBeNull();
        expect(document.body.textContent).not.toContain('9f9f9f9f');
    });
});
