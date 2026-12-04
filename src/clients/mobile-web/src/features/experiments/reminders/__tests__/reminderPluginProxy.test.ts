// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - the plugin as it really is: a Capacitor proxy that answers EVERY property, `then`
// included. A promise resolved with that object never settles, so the permission and the scheduler must never await or return the object itself.
// The other reminder tests stand a plain object in for the plugin and cannot see this.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draft, EXP } from '../../data/__tests__/fisFixtures';

const h = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('@capacitor/core', async importOriginal => {
    const real = await importOriginal<typeof import('@capacitor/core')>();
    return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true } };
});
vi.mock('@capacitor/local-notifications', async () => {
    const { registerPlugin } = await vi.importActual<typeof import('@capacitor/core')>('@capacitor/core');
    const answer = <T,>(name: string, value: T) => async () => { h.calls.push(name); return value; };
    const web = {
        checkPermissions: answer('check', { display: 'granted' }),
        requestPermissions: answer('request', { display: 'granted' }),
        schedule: answer('schedule', { notifications: [] }),
        cancel: answer('cancel', undefined),
        getPending: answer('getPending', { notifications: [] }),
    };
    return { LocalNotifications: registerPlugin('FisProxyProbe', { web }) };
});
vi.mock('../../data/experimentsLocal', () => ({
    getLocalExperiments: async () => [
        { id: EXP, displayNo: 1, status: 'running', remindersOn: true, startDate: '2026-11-30', version: draft, observations: [] },
    ],
}));

import { askReminderPermission, reminderPermissionState } from '../reminderPermission';
import { cancelAllFisReminders, rebuildReminders } from '../reminderScheduler';

const within = <T,>(promise: Promise<T>): Promise<T> => Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error('never settled')), 1000)),
]);

const fakeDb = () => {
    const meta = new Map<string, { key: string; value: unknown }>();
    const db = { appMeta: { get: async (k: string) => meta.get(k), put: async (row: { key: string; value: unknown }) => { meta.set(row.key, row); } } };
    return db as unknown as import('../../../../infrastructure/storage/DexieDatabase').AgriLogDatabase;
};

beforeEach(() => { h.calls.length = 0; });

describe('with the plugin as Capacitor really builds it', () => {
    it('reading and asking the permission both answer', async () => {
        await expect(within(reminderPermissionState())).resolves.toBe('granted');
        await expect(within(askReminderPermission())).resolves.toBe('granted');
    });

    it('a rebuild schedules and the cancel of everything finishes', async () => {
        const db = fakeDb();
        await within(rebuildReminders(db, new Date(2026, 10, 30, 9, 0, 0)));
        expect(h.calls).toContain('schedule');
        await within(cancelAllFisReminders(db));
        expect(h.calls).toContain('cancel');
    });
});
