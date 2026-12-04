// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * THE FAULT: the phone's own records were read only after a whole sync round had finished, so on a slow or
 * hanging network the farmer's entries stayed off the screen for as long as the round ran.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup, act, configure } from '@testing-library/react';

configure({ asyncUtilTimeout: 8000 });

let finishSync: () => void = () => undefined;
const triggerNow = vi.fn(() => new Promise<void>(resolve => { finishSync = resolve; }));
const logsGetAll = vi.fn(async () => []);

const dataSource = {
    crops: { getAll: vi.fn(async () => [{ id: 'c1', name: 'द्राक्ष', plots: [] }]), save: vi.fn(async () => undefined) },
    profile: { get: vi.fn(async () => null) },
    logs: { getAll: logsGetAll },
};

vi.mock('../../providers/DataSourceProvider', () => ({
    useDataSource: () => ({ dataSource, auditPort: {}, isDemoMode: false, setDemoMode: async () => undefined, isLoading: false }),
}));
vi.mock('../../providers/AuthProvider', () => ({
    useAuth: () => ({ isAuthenticated: true, session: { userId: 'u1', accessToken: 't' } }),
}));
vi.mock('../../../infrastructure/sync/BackgroundSyncWorker', () => ({
    backgroundSyncWorker: { triggerNow: () => triggerNow() },
}));

import { useAppData } from '../useAppData';

afterEach(() => cleanup());

describe('useAppData - the phone\'s records do not wait for the network', () => {
    it('shows what is stored while the sync round is still running, then reads again when it ends', async () => {
        const { result } = renderHook(() => useAppData({}));

        await waitFor(() => expect(result.current.dataLoaded).toBe(true));
        expect(result.current.crops.map(c => c.id)).toEqual(['c1']);
        expect(triggerNow).toHaveBeenCalledTimes(1);
        const readsBeforeSyncEnded = logsGetAll.mock.calls.length;

        await act(async () => { finishSync(); });
        await waitFor(() => expect(logsGetAll.mock.calls.length).toBeGreaterThan(readsBeforeSyncEnded));
    });
});
