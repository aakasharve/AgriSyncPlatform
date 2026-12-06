// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: S5 lane R fix round 1 (review test gap b; B13, P4) — the ledger defaults `useAppData` hands to every screen on a new
 * farmer's first render carry NO machine money. On the base commit this read `machinery: { defaultRentalCost: 1000,
 * defaultFuelCost: 100 }`, so this test fails there. Providers and the sync worker are stubbed as in
 * `useAppData.dataLoaded.test.ts`; Dexie is the real thing on fake-indexeddb.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

const dataSource = {
    crops: { getAll: vi.fn(async () => []), save: vi.fn(async () => { }) },
    profile: { get: vi.fn(async () => null) },
    logs: { getAll: vi.fn(async () => []) },
};

vi.mock('../../providers/DataSourceProvider', () => ({
    useDataSource: () => ({ dataSource, auditPort: {}, isDemoMode: false, setDemoMode: async () => { }, isLoading: false }),
}));
vi.mock('../../providers/AuthProvider', () => ({ useAuth: () => ({ isAuthenticated: false, session: null }) }));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn(async () => { }) } }));

import { useAppData } from '../useAppData';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('B13 — useAppData starts with no machine money', () => {
    it('the first render\'s ledger defaults have no machinery key and no 1000 / 100', () => {
        const { result } = renderHook(() => useAppData());
        const defaults = result.current.ledgerDefaults;
        expect(defaults).not.toHaveProperty('machinery');
        expect(JSON.stringify(defaults)).not.toMatch(/defaultRentalCost|defaultFuelCost/);
        // What a farmer's own setup still starts with is unchanged.
        expect(defaults).toEqual({
            irrigation: { method: 'Drip', source: 'Well', defaultDuration: 60 },
            labour: { defaultHours: 8, shifts: [] },
        });
    });
});
