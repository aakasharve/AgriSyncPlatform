// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - end to end on the phone's own store: a change queued here (confirm, plan change) moves
// the reminders at once, without waiting for a pull. Real Dexie, real commands, real local overlay; only the plugin is a stand-in.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    schedule: vi.fn(async (_o: unknown) => ({ notifications: [] })),
    cancel: vi.fn(async (_o: unknown) => undefined),
}));

vi.mock('@capacitor/core', async importOriginal => {
    const real = await importOriginal<typeof import('@capacitor/core')>();
    return { ...real, Capacitor: { ...real.Capacitor, isNativePlatform: () => true } };
});
vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: {
        checkPermissions: async () => ({ display: 'granted' }),
        schedule: (o: unknown) => h.schedule(o),
        cancel: (o: unknown) => h.cancel(o),
        getPending: async () => ({ notifications: [] }),
    },
}));

import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { reconcileExperiments } from '../../../sync/pull/reconcilers/experimentsReconciler';
import { confirmExperiment, createExperiment, updatePlan } from '../../data/experimentCommands';
import { localToday } from '../../data/experimentsLocal';
import { draft, EXP, FARM, PLOT, serverExperiment } from '../../data/__tests__/fisFixtures';
import { fisReminderId } from '../reminderPlan';
import { startReminderRebuilds } from '../reminderScheduler';

type Sent = { notifications: { id: number; schedule: { at: Date } }[] };
/** When reminder `id` was last scheduled for, or null. */
const lastAt = (id: number): number | null => {
    const sent = (h.schedule.mock.calls.at(-1)?.[0] as Sent | undefined)?.notifications ?? [];
    return sent.find(n => n.id === id)?.schedule.at.getTime() ?? null;
};
/** 08:00 local, `days` after today. */
const morning = (days: number): number => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 8, 0, 0, 0).getTime();
};
const until = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 25 });

beforeEach(async () => {
    await resetDatabase();
    const db = getDatabase();
    await Promise.all([
        db.mutationQueue.clear(), db.fisDrafts.clear(), db.experiments.clear(), db.experimentVersions.clear(),
        db.experimentObservations.clear(), db.appMeta.clear(),
    ]);
    h.schedule.mockClear();
    h.cancel.mockClear();
});

describe('reminders follow what is queued on this phone', () => {
    it('a plan day changed here moves the reminder without a pull', async () => {
        await reconcileExperiments(getDatabase(), { experiments: [serverExperiment({ startDate: localToday() })] } as unknown as SyncPullResponse);
        startReminderRebuilds(getDatabase, true);
        const id = fisReminderId(EXP, 'p2');
        await until(() => expect(lastAt(id)).toBe(morning(7)));

        await updatePlan({ experimentId: EXP, baseVersionNo: 1, plan: [draft.plan[0], { ...draft.plan[1], day: 10 }], changeNote: '' });

        await until(() => expect(lastAt(id)).toBe(morning(10)));
        expect((h.cancel.mock.calls.at(-1)?.[0] as Sent).notifications.map(n => n.id)).toContain(id);
    });

    it('a confirm queued here schedules without a pull, on the next sign-in\'s database too', async () => {
        const db = getDatabase();
        startReminderRebuilds(getDatabase, true);
        const experimentId = await createExperiment(db, { farmId: FARM, plotId: PLOT, cropCycleId: null, ideaText: 'कल्पना', ideaMode: 'typed', startKind: 'now' });
        await confirmExperiment(db, { experimentId, draft, startDate: localToday(), remindersOn: true, stamp: null });

        await until(() => expect(lastAt(fisReminderId(experimentId, 'p2'))).toBe(morning(7)));
    });
});
