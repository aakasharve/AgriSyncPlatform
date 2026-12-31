// @vitest-environment jsdom
// spec: r18-build-plan-2026-12-31 (W4.1, D-242) - a कामगार sees the Home's शेतीतील प्रयोग section only while प्रयोग is switched on for him
// (what the server last told this phone, `appMeta['fis.mayStart.<farmId>']`); a मुकादम sees it as before.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));

import { ExperimentHomeDoor } from '../ExperimentHomeCard';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { fisMayStartKey } from '../../../sync/pull/reconcilers/experimentsReconciler';

const FARM = 'farm-w4';
const switchIs = (on: boolean) => getDatabase().appMeta.put({ key: fisMayStartKey(FARM), value: on, updatedAt: '2026-12-31T00:00:00Z' });
/** Long enough for the door's one read of the phone's store to land. */
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

afterEach(cleanup);
beforeEach(async () => {
    await resetDatabase();
    await Promise.all([getDatabase().appMeta.clear(), getDatabase().experiments.clear()]);
});

describe('the Home experiments section by seat (D-242)', () => {
    it('worker with switch off: no home section', async () => {
        await switchIs(false);
        render(<ExperimentHomeDoor farmId={FARM} farmRole="Worker" onOpen={() => {}} />);
        await settle();
        expect(screen.queryByTestId('home-experiments-section')).toBeNull();
    });

    it('worker the phone was told nothing about: still no section (never shown by guess)', async () => {
        render(<ExperimentHomeDoor farmId={FARM} farmRole="Worker" onOpen={() => {}} />);
        await settle();
        expect(screen.queryByTestId('home-experiments-section')).toBeNull();
    });

    it('worker with switch on: section shown', async () => {
        await switchIs(true);
        render(<ExperimentHomeDoor farmId={FARM} farmRole="Worker" onOpen={() => {}} />);
        await waitFor(() => expect(screen.getByTestId('home-experiments-section')).toBeTruthy());
    });

    it('mukadam unchanged: shown with the switch off', async () => {
        await switchIs(false);
        render(<ExperimentHomeDoor farmId={FARM} farmRole="Mukadam" onOpen={() => {}} />);
        expect(screen.getByTestId('home-experiments-section')).toBeTruthy();
    });
});
