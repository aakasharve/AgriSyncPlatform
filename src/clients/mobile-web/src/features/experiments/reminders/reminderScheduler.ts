// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - puts the planned reminders (`planReminders`) on the phone.
//
// `rebuildReminders(db)`: on a native phone whose notification permission is granted, it reads and plans first (a store that cannot be read leaves
// the phone as it is), cancels the experiment reminders the phone holds (the ids stored last time in appMeta['fis.reminderIds'], and any pending one
// marked as ours: another sign-in on this phone, or a run that stopped before storing), schedules the new plan and stores its ids. Day-level and
// INEXACT (`isExactNotification: false`): a reminder may come a little after 08:00, and the phone never opens the "Alarms & reminders" settings
// screen. So one set for 08:00 today whose item is still open is NOT cancelled after 08:00: its alarm may still be on its way, and the pull runs
// every few seconds. On the web, or without the permission, it does nothing. With his reminder switch off (`reminderWish() === false`) it schedules
// nothing and cancels what the phone holds. Rebuilds and cancels run one at a time, in order.
//
// When it runs (`startReminderRebuilds`, called by `useReminderTap` with VITE_FIS_EXPERIMENTS on):
//   - at app start (each time the signed-in app mounts);
//   - after every pull (`subscribeExperimentsReconciled`), which also drops a stopped or finished experiment's reminders;
//   - after this phone queues a confirm, a plan change, an observation or a close (a Dexie hook on the mutation queue, so the commands of the
//     data layer need no change);
//   - when he allows notifications (the confirm is queued while the phone's question is still open).
// A session that ends takes every experiment reminder off the phone (`onFarmerSessionEnded`).
// `cancelAllFisReminders()` does the same on demand; a build with the switch off (rollback) calls it at app start (`useReminderTap`).
import { Capacitor } from '@capacitor/core';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { onFarmerSessionEnded } from '../../../infrastructure/storage/endFarmerSession';
import { FEATURE_FLAGS } from '../../../app/featureFlags';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { getLocalExperiments } from '../data/experimentsLocal';
import { subscribeExperimentsReconciled } from '../data/experimentsEvents';
import { FIS_REMINDER_KIND, planReminders, remindersDueEarlierToday, type PlannedReminder } from './reminderPlan';
import { reminderPermissionState, reminderWish, subscribeReminderPermissionGranted } from './reminderPermission';
import { reminderNotificationWords } from './reminderWords';

export const FIS_REMINDER_IDS_KEY = 'fis.reminderIds';
/** The moment each stored id was last set for (reminder id -> epoch ms). */
export const FIS_REMINDER_TIMES_KEY = 'fis.reminderTimes';

/** The queued changes after which the reminders are rebuilt at once (the pull covers everything else). */
const REBUILD_AFTER = new Set<string>([
    SyncMutationName.ExperimentConfirm,
    SyncMutationName.ExperimentPlanUpdate,
    SyncMutationName.ExperimentObservationAdd,
    SyncMutationName.ExperimentClose,
]);
const QUEUE_SETTLE_MS = 400;

type ReminderDb = Pick<AgriLogDatabase, 'appMeta'>;

// Only the MODULE is awaited: Capacitor's plugin object answers `then` too, so a promise resolved with it never settles (see reminderPermission).
const load = () => import('@capacitor/local-notifications');
type Notifications = Awaited<ReturnType<typeof load>>['LocalNotifications'];

let language: string | null | undefined;
/** The app's language for the reminder words (set by `useReminderTap`). */
export function setReminderLanguage(next: string | null | undefined): void {
    language = next;
}

async function storedIds(db: ReminderDb): Promise<number[]> {
    const value = (await db.appMeta.get(FIS_REMINDER_IDS_KEY))?.value;
    return Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id)) : [];
}

async function storedTimes(db: ReminderDb): Promise<Record<string, number>> {
    const value = (await db.appMeta.get(FIS_REMINDER_TIMES_KEY))?.value;
    return value && typeof value === 'object' ? value as Record<string, number> : {};
}

async function storeScheduled(db: ReminderDb, scheduled: ReadonlyMap<number, number>): Promise<void> {
    const updatedAt = new Date().toISOString();
    await db.appMeta.put({ key: FIS_REMINDER_IDS_KEY, value: [...scheduled.keys()], updatedAt });
    await db.appMeta.put({ key: FIS_REMINDER_TIMES_KEY, value: Object.fromEntries(scheduled), updatedAt });
}

/** The notifications this phone holds that are marked as experiment reminders. */
async function markedIds(notifications: Notifications): Promise<number[]> {
    try {
        return (await notifications.getPending()).notifications
            .filter(n => (n.extra as { kind?: unknown } | undefined)?.kind === FIS_REMINDER_KIND)
            .map(n => n.id);
    } catch {
        return [];
    }
}

async function cancelIds(notifications: Notifications, ids: Iterable<number>): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length > 0) await notifications.cancel({ notifications: unique.map(id => ({ id })) });
}

// TEST seam only (VITE_FIS_REMINDER_SOON): the "2 minutes from now" moment a reminder first got. Later rebuilds keep it, or the pull would push it
// away for ever; once it has come, that reminder is left alone.
const soonTimes = new Map<number, number>();

function holdSoonTime(plan: PlannedReminder[], now: Date, leave: Map<number, number>): PlannedReminder[] {
    const [next, ...rest] = plan;
    if (!next) return plan;
    const at = soonTimes.get(next.id) ?? next.at.getTime();
    soonTimes.set(next.id, at);
    if (at > now.getTime()) return [{ ...next, at: new Date(at) }, ...rest];
    leave.set(next.id, at);
    return rest;
}

async function rebuildNow(db: ReminderDb, now: Date): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    // His switch is off: a switch he sees must not lie. Never set (null), the experiment flow decides.
    if (reminderWish() === false) return cancelNow(db);
    if ((await reminderPermissionState()) !== 'granted') return;
    const { LocalNotifications } = await load();
    const experiments = await getLocalExperiments(db as AgriLogDatabase);
    const soon = FEATURE_FLAGS.fisReminderSoon === true;
    let plan = planReminders(experiments, now, reminderNotificationWords(language), { soon });
    const times = await storedTimes(db);
    // Left alone: set for exactly today's 08:00, that moment is here, the item is still open.
    const leave = new Map([...remindersDueEarlierToday(experiments, now)].filter(([id, at]) => times[id] === at));
    if (soon) plan = holdSoonTime(plan, now, leave);
    const held = [...await storedIds(db), ...await markedIds(LocalNotifications)];
    await cancelIds(LocalNotifications, held.filter(id => !leave.has(id)));
    if (plan.length > 0) {
        await LocalNotifications.schedule({
            notifications: plan.map(r => ({
                id: r.id,
                title: r.title,
                body: r.body,
                extra: r.extra,
                schedule: { at: r.at, allowWhileIdle: true },
                isExactNotification: false,
            })),
        });
    }
    await storeScheduled(db, new Map([...leave, ...plan.map(r => [r.id, r.at.getTime()] as const)]));
}

/** Everything off: the marked ones, and the ids stored in `db` when one is given. Other notifications stay. */
async function cancelNow(db: ReminderDb | null): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    const { LocalNotifications } = await load();
    const stored = db ? await storedIds(db).catch(() => [] as number[]) : [];
    await cancelIds(LocalNotifications, [...stored, ...await markedIds(LocalNotifications)]);
    if (db && stored.length > 0) await storeScheduled(db, new Map());
}

let chain: Promise<void> = Promise.resolve();
/** One at a time, in order; a failure never reaches the caller and waits for the next rebuild. */
function inTurn(work: () => Promise<void>): Promise<void> {
    chain = chain.then(work).catch(() => undefined);
    return chain;
}

/** Rebuilds the phone's experiment reminders. Never throws. */
export function rebuildReminders(db: ReminderDb, now: Date = new Date()): Promise<void> {
    return inTurn(() => rebuildNow(db, now));
}

/** Takes every experiment reminder off the phone. Never throws. */
export async function cancelAllFisReminders(db?: ReminderDb): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    const store = db ?? (await import('../../../infrastructure/storage/DexieDatabase')).getDatabase();
    await inTurn(() => cancelNow(store));
}

let subscribed = false;
const hooked = new WeakSet<object>();

/**
 * Starts the rebuilds, only with the experiments switch on: the subscriptions once per app run, the queue hook once per database (another sign-in on
 * this phone opens another one), and one rebuild now.
 */
export function startReminderRebuilds(getDb: () => AgriLogDatabase, enabled: boolean): void {
    if (!enabled) return;
    if (!subscribed) {
        subscribed = true;
        subscribeExperimentsReconciled(pulled => rebuildReminders(pulled));
        subscribeReminderPermissionGranted(() => { void rebuildReminders(getDb()); });
        // The next person on a shared phone never reads them. Routing has already left that farmer's database, so none is read here.
        onFarmerSessionEnded(() => { void inTurn(() => cancelNow(null)); });
    }
    const db = getDb();
    if (!hooked.has(db)) {
        hooked.add(db);
        let settle: ReturnType<typeof setTimeout> | null = null;
        try {
            db.mutationQueue?.hook('creating', (_key, row) => {
                if (!REBUILD_AFTER.has(row.mutationType)) return;
                if (settle) clearTimeout(settle);
                settle = setTimeout(() => { settle = null; void rebuildReminders(getDb()); }, QUEUE_SETTLE_MS);
            });
        } catch {
            // no queue hook: the pull still rebuilds
        }
    }
    void rebuildReminders(db);
}
