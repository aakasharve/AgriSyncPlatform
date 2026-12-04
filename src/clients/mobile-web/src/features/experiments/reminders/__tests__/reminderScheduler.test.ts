// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - the scheduler: cancels the ids it stored last time, schedules the new plan (inexact,
// day level) and stores the new ids; does nothing on the web or without the phone's permission; rebuilds after every pull.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draft, EXP } from '../../data/__tests__/fisFixtures';
import type { ReminderExperiment } from '../reminderPlan';

const h = vi.hoisted(() => ({
    native: true,
    display: 'granted',
    soon: false,
    unreadable: false,
    schedule: vi.fn(async (_o: unknown) => ({ notifications: [] })),
    cancel: vi.fn(async (_o: unknown) => undefined),
    getPending: vi.fn(async () => ({ notifications: [] as unknown[] })),
    experiments: [] as ReminderExperiment[],
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => h.native } }));
vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: {
        checkPermissions: async () => ({ display: h.display }),
        requestPermissions: async () => { h.display = 'granted'; return { display: 'granted' }; },
        schedule: (o: unknown) => h.schedule(o),
        cancel: (o: unknown) => h.cancel(o),
        getPending: () => h.getPending(),
    },
}));
vi.mock('../../data/experimentsLocal', () => ({
    getLocalExperiments: async () => {
        if (h.unreadable) throw new Error('store closed');
        return h.experiments;
    },
}));
vi.mock('../../../../app/featureFlags', async importOriginal => {
    const real = await importOriginal<typeof import('../../../../app/featureFlags')>();
    return { ...real, FEATURE_FLAGS: { ...real.FEATURE_FLAGS, get fisReminderSoon() { return h.soon; } } };
});

import { notifyFarmerSessionEnded } from '../../../../infrastructure/storage/endFarmerSession';
import { onExperimentsReconciled } from '../../data/experimentsEvents';
import { __resetReminderPermissionForTests, askReminderPermission, reminderWish, setReminderWish } from '../reminderPermission';
import { fisReminderId } from '../reminderPlan';
import { cancelAllFisReminders, FIS_REMINDER_IDS_KEY, rebuildReminders, startReminderRebuilds } from '../reminderScheduler';

type MetaRow = { key: string; value: unknown; updatedAt: string };
const fakeDb = () => {
    const meta = new Map<string, MetaRow>();
    return { meta, appMeta: { get: async (k: string) => meta.get(k), put: async (row: MetaRow) => { meta.set(row.key, row); } } };
};
type Db = import('../../../../infrastructure/storage/DexieDatabase').AgriLogDatabase;
const asDb = (d: ReturnType<typeof fakeDb>) => d as unknown as Db;

const exp = (extra: Partial<ReminderExperiment> = {}): ReminderExperiment => ({
    id: EXP, displayNo: 1, status: 'running', remindersOn: true, startDate: '2026-11-30', version: draft, observations: [], ...extra,
});
const NOW = new Date(2026, 10, 30, 9, 0, 0);
type Sent = { notifications: { id: number; schedule: { at: Date }; isExactNotification?: boolean }[] };
const scheduled = () => (h.schedule.mock.calls.at(-1)?.[0] as Sent).notifications;
const cancelled = () => h.cancel.mock.calls.flatMap(c => (c[0] as Sent).notifications.map(n => n.id));
const observed = (planItemId: string) => ({ planItemId, latestReview: null }) as unknown as ReminderExperiment['observations'][number];
const p1 = fisReminderId(EXP, 'p1'); // day 0 = 2026-11-30
const p2 = fisReminderId(EXP, 'p2'); // day 7

beforeEach(() => {
    h.native = true;
    h.display = 'granted';
    h.soon = false;
    h.unreadable = false;
    h.schedule.mockClear();
    h.cancel.mockClear();
    h.getPending.mockClear();
    h.experiments = [exp()];
    __resetReminderPermissionForTests();
    localStorage.clear();
});

describe('his reminder switch (the stored wish)', () => {
    it('wish off cancels what is scheduled and schedules nothing', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        h.schedule.mockClear();
        h.cancel.mockClear();
        setReminderWish(false);
        h.getPending.mockResolvedValueOnce({ notifications: [{ id: 22, extra: { kind: 'fis-observation' } }, { id: 33, extra: { kind: 'other' } }] });
        await rebuildReminders(asDb(db), NOW);
        expect(cancelled()).toEqual([p2, 22]);
        expect(h.schedule).not.toHaveBeenCalled();
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([]);
    });

    it('reminders turned on in the experiment flow override an earlier off', async () => {
        setReminderWish(false);
        h.display = 'prompt';
        await expect(askReminderPermission()).resolves.toBe('granted');
        expect(reminderWish()).toBe(true);
        await rebuildReminders(asDb(fakeDb()), NOW);
        expect(scheduled().map(n => n.id)).toEqual([p2]);
    });

    it('with no wish ever set, the in-flow choice decides, as before', async () => {
        await rebuildReminders(asDb(fakeDb()), NOW);
        expect(scheduled().map(n => n.id)).toEqual([p2]);
        expect(reminderWish()).toBeNull();
    });
});

describe('rebuildReminders', () => {
    it('schedules the plan inexact and stores the ids', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        const n = scheduled();
        expect(n.map(x => x.id)).toEqual([fisReminderId(EXP, 'p2')]);
        expect(n[0].schedule.at.getTime()).toBe(new Date(2026, 11, 7, 8, 0, 0).getTime());
        expect(n[0].isExactNotification).toBe(false);
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([fisReminderId(EXP, 'p2')]);
    });

    it('rebuild after plan change moves the reminder', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        const moved = { ...draft, plan: [draft.plan[0], { ...draft.plan[1], day: 10 }] };
        h.experiments = [exp({ version: moved })];
        await rebuildReminders(asDb(db), NOW);
        expect(h.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: fisReminderId(EXP, 'p2') }] });
        expect(scheduled()[0].schedule.at.getTime()).toBe(new Date(2026, 11, 10, 8, 0, 0).getTime());
    });

    it('rebuild after pull cancels reminders of a stopped experiment', async () => {
        const db = fakeDb();
        startReminderRebuilds(() => asDb(db), true);
        await rebuildReminders(asDb(db), NOW);
        h.cancel.mockClear();
        h.schedule.mockClear();
        h.experiments = [exp({ status: 'stopped' })];
        await onExperimentsReconciled(asDb(db));
        expect(h.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: fisReminderId(EXP, 'p2') }] });
        expect(h.schedule).not.toHaveBeenCalled();
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([]);
    });

    it('does nothing on the web or without permission', async () => {
        const db = fakeDb();
        h.native = false;
        await rebuildReminders(asDb(db), NOW);
        h.native = true;
        h.display = 'denied';
        await rebuildReminders(asDb(db), NOW);
        expect(h.schedule).not.toHaveBeenCalled();
        expect(h.cancel).not.toHaveBeenCalled();
    });

    it('a rebuild just after 08:00 leaves today\'s reminder, whose alarm may still be on its way', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), new Date(2026, 10, 30, 7, 0, 0));
        h.cancel.mockClear();
        await rebuildReminders(asDb(db), new Date(2026, 10, 30, 8, 0, 20));
        expect(cancelled()).not.toContain(p1);
        expect(scheduled().map(n => n.id)).toEqual([p2]);
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([p1, p2]);

        h.experiments = [exp({ observations: [observed('p1')] })]; // recorded: now it goes
        await rebuildReminders(asDb(db), new Date(2026, 10, 30, 8, 5, 0));
        expect(cancelled()).toContain(p1);
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([p2]);
    });

    it('a day moved to today after 08:00 still cancels the reminder set for the old day', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        h.cancel.mockClear();
        h.schedule.mockClear();
        h.experiments = [exp({ version: { ...draft, plan: [draft.plan[0], { ...draft.plan[1], day: 0 }] } })];
        await rebuildReminders(asDb(db), NOW);
        expect(cancelled()).toEqual([p2]);
        expect(h.schedule).not.toHaveBeenCalled();
    });

    it('takes off a reminder this database never stored (another sign-in), and leaves other notifications', async () => {
        h.getPending.mockResolvedValueOnce({ notifications: [{ id: 22, extra: { kind: 'fis-observation' } }, { id: 33, extra: { kind: 'other' } }] });
        await rebuildReminders(asDb(fakeDb()), NOW);
        expect(cancelled()).toEqual([22]);
    });

    it('a store that cannot be read leaves the phone\'s reminders as they are', async () => {
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        h.cancel.mockClear();
        h.unreadable = true;
        await rebuildReminders(asDb(db), NOW);
        expect(h.cancel).not.toHaveBeenCalled();
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([p2]);
    });

    it('the TEST seam keeps its 2 minutes through later pulls, then leaves that alarm alone', async () => {
        h.soon = true;
        const db = fakeDb();
        await rebuildReminders(asDb(db), NOW);
        const first = NOW.getTime() + 2 * 60_000;
        expect(scheduled()[0].schedule.at.getTime()).toBe(first);
        await rebuildReminders(asDb(db), new Date(NOW.getTime() + 15_000));
        expect(scheduled()[0].schedule.at.getTime()).toBe(first);
        h.cancel.mockClear();
        h.schedule.mockClear();
        await rebuildReminders(asDb(db), new Date(first + 15_000));
        expect(cancelled()).not.toContain(p2);
        expect(h.schedule).not.toHaveBeenCalled();
    });
});

describe('startReminderRebuilds', () => {
    it('allowing notifications after the change was queued schedules at once', async () => {
        h.display = 'prompt';
        startReminderRebuilds(() => asDb(fakeDb()), true);
        await rebuildReminders(asDb(fakeDb()), NOW);
        expect(h.schedule).not.toHaveBeenCalled();
        h.experiments = [exp({ startDate: '2099-01-01' })]; // the listener rebuilds with the real clock
        await askReminderPermission();
        await vi.waitFor(() => expect(h.schedule).toHaveBeenCalled());
    });

    it('a session that ends takes the experiment reminders off the phone', async () => {
        h.experiments = [];
        startReminderRebuilds(() => asDb(fakeDb()), true);
        await rebuildReminders(asDb(fakeDb()), NOW);
        h.cancel.mockClear();
        h.getPending.mockResolvedValueOnce({ notifications: [{ id: 22, extra: { kind: 'fis-observation' } }, { id: 33, extra: { kind: 'other' } }] });
        notifyFarmerSessionEnded();
        await vi.waitFor(() => expect(cancelled()).toEqual([22]));
    });
});

describe('cancelAllFisReminders', () => {
    it('cancels the stored ids and every pending FIS reminder, and leaves other notifications', async () => {
        const db = fakeDb();
        db.meta.set(FIS_REMINDER_IDS_KEY, { key: FIS_REMINDER_IDS_KEY, value: [11], updatedAt: '' });
        h.getPending.mockResolvedValueOnce({ notifications: [
            { id: 22, extra: { kind: 'fis-observation' } },
            { id: 33, extra: { kind: 'other' } },
        ] });
        await cancelAllFisReminders(asDb(db));
        expect(h.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }, { id: 22 }] });
        expect(db.meta.get(FIS_REMINDER_IDS_KEY)?.value).toEqual([]);
    });
});
