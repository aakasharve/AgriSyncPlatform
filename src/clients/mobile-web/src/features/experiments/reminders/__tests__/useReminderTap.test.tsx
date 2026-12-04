// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - a tap on a reminder opens that experiment's observation deck; an experiment this
// phone does not know opens the list.
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    listener: null as null | ((a: unknown) => void),
    known: new Set<string>(),
    pending: [] as unknown[],
    cancel: vi.fn(async (_o: unknown) => undefined),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: {
        addListener: async (_e: string, fn: (a: unknown) => void) => {
            h.listener = fn;
            return { remove: async () => { h.listener = null; } };
        },
        checkPermissions: async () => ({ display: 'denied' }),
        getPending: async () => ({ notifications: h.pending }),
        cancel: (o: unknown) => h.cancel(o),
    },
}));
vi.mock('../../data/experimentsLocal', () => ({
    getLocalExperiments: async () => [],
    getLocalExperiment: async (_db: unknown, id: string) => (h.known.has(id) ? { id } : null),
}));
vi.mock('../../../../infrastructure/storage/DexieDatabase', () => ({ getDatabase: () => ({}) }));

import { takeExperimentsRequest } from '../../experimentsNav';
import { useReminderTap } from '../useReminderTap';

const tap = (extra: unknown) => h.listener?.({ actionId: 'tap', notification: { id: 1, title: 't', body: 'b', extra } });
const tick = () => new Promise(r => setTimeout(r, 10));

beforeEach(() => {
    h.listener = null;
    h.known = new Set(['exp-1']);
    h.pending = [];
    h.cancel.mockClear();
    takeExperimentsRequest();
});

describe('useReminderTap', () => {
    it('tap opens the observation deck of that experiment', async () => {
        const setCurrentRoute = vi.fn();
        renderHook(() => useReminderTap({ setCurrentRoute, enabled: true }));
        await waitFor(() => expect(h.listener).not.toBeNull());
        tap({ kind: 'fis-observation', experimentId: 'exp-1', planItemId: 'p2' });
        await waitFor(() => expect(setCurrentRoute).toHaveBeenCalledWith('experiments'));
        expect(takeExperimentsRequest()).toEqual({ experimentId: 'exp-1', deck: 'observation' });
    });

    it('tap for an unknown experiment opens the list', async () => {
        const setCurrentRoute = vi.fn();
        renderHook(() => useReminderTap({ setCurrentRoute, enabled: true }));
        await waitFor(() => expect(h.listener).not.toBeNull());
        tap({ kind: 'fis-observation', experimentId: 'gone', planItemId: 'p2' });
        await waitFor(() => expect(setCurrentRoute).toHaveBeenCalledWith('experiments'));
        expect(takeExperimentsRequest()).toEqual({});
    });

    it('a build with the switch off takes the old reminders off the phone', async () => {
        h.pending = [{ id: 22, extra: { kind: 'fis-observation' } }, { id: 33, extra: { kind: 'other' } }];
        renderHook(() => useReminderTap({ setCurrentRoute: vi.fn(), enabled: false }));
        await waitFor(() => expect(h.cancel).toHaveBeenCalledWith({ notifications: [{ id: 22 }] }));
        expect(h.listener).toBeNull();
    });

    it('ignores other notifications, and listens for no tap when the switch is off', async () => {
        const setCurrentRoute = vi.fn();
        const { unmount } = renderHook(() => useReminderTap({ setCurrentRoute, enabled: true }));
        await waitFor(() => expect(h.listener).not.toBeNull());
        tap({ kind: 'other' });
        await tick();
        expect(setCurrentRoute).not.toHaveBeenCalled();
        unmount();
        await waitFor(() => expect(h.listener).toBeNull());
        renderHook(() => useReminderTap({ setCurrentRoute, enabled: false }));
        await tick();
        expect(h.listener).toBeNull();
    });
});
