// spec: FIS R1 (D-207) - the ONE place the app touches the phone's notification permission.
//
// His WISH (the permissions page's third switch) and the PHONE'S PERMISSION are two different things:
//   - the wish is kept on this phone (`setReminderWish`, in `infrastructure/storage/ReminderWishStore`), set by the
//     permissions page before sign-in. It is not a server switch and is never written with the held consent switches;
//   - the phone's permission is asked only by `askReminderPermission`, called from the experiment flow (Task R2), never
//     from the permissions page. It asks the OS at most once per app run; a phone that already said no is not asked
//     again (Android would not show the dialog anyway). The web has no OS prompt: it answers 'web'.
//     A 'granted' answer is told to `subscribeReminderPermissionGranted` (the scheduler rebuilds then).
//
// The plugin is imported lazily so that a phone without it never crashes: any plugin failure reads as 'denied'.
// Only the MODULE is awaited, and the plugin is taken out of it. Never return or await the plugin object itself:
// Capacitor's plugin is a proxy that answers every property, `then` included, so such a promise never settles.

import { Capacitor } from '@capacitor/core';

export { reminderWish, setReminderWish } from '../../../infrastructure/storage/ReminderWishStore';

export type ReminderPermissionAnswer = 'granted' | 'denied' | 'web';
export type ReminderPermissionState = ReminderPermissionAnswer | 'prompt';

let inFlight: Promise<ReminderPermissionAnswer> | null = null;
let askedThisRun = false;
const grantedListeners = new Set<() => void>();

const load = () => import('@capacitor/local-notifications');

const toState = (display: string | undefined): Exclude<ReminderPermissionState, 'web'> => {
    if (display === 'granted') return 'granted';
    if (display === 'prompt' || display === 'prompt-with-rationale') return 'prompt';
    return 'denied';
};

/** The phone's notification permission as it stands, without asking. */
export async function reminderPermissionState(): Promise<ReminderPermissionState> {
    if (!Capacitor.isNativePlatform()) return 'web';
    try {
        const { LocalNotifications } = await load();
        return toState((await LocalNotifications.checkPermissions()).display);
    } catch {
        return 'denied';
    }
}

/** Told each time an ask ends in 'granted'. Returns the unsubscribe. */
export function subscribeReminderPermissionGranted(listener: () => void): () => void {
    grantedListeners.add(listener);
    return () => { grantedListeners.delete(listener); };
}

/** Asks the OS for the notification permission, once. Never call this from the permissions page. */
export function askReminderPermission(): Promise<ReminderPermissionAnswer> {
    if (!Capacitor.isNativePlatform()) return Promise.resolve('web');
    if (inFlight) return inFlight;
    inFlight = (async (): Promise<ReminderPermissionAnswer> => {
        try {
            const { LocalNotifications } = await load();
            let state = toState((await LocalNotifications.checkPermissions()).display);
            if (state === 'prompt' && !askedThisRun) {
                askedThisRun = true;
                state = toState((await LocalNotifications.requestPermissions()).display);
            }
            if (state !== 'granted') return 'denied';
            for (const listener of [...grantedListeners]) listener();
            return 'granted';
        } catch {
            return 'denied';
        }
    })().finally(() => { inFlight = null; });
    return inFlight;
}

export function __resetReminderPermissionForTests(): void {
    inFlight = null;
    askedThisRun = false;
}
