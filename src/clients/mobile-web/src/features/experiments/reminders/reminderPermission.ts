// spec: FIS R1 (D-207) - the ONE place the app touches the phone's notification permission.
//
// His WISH and the PHONE'S PERMISSION are two different things:
//   - the wish is his latest choice, kept on this phone (`setReminderWish`, in `infrastructure/storage/ReminderWishStore`):
//     the permissions page's third switch sets it before sign-in, and the in-flow ask sets it on. While it is off the
//     scheduler holds no reminder; never set, the experiment flow decides. It is not a server switch and is never
//     written with the held consent switches;
//   - the phone's permission is asked only by `askReminderPermission`, called from the experiment flow (Task R2) when he
//     turns reminders on or confirms with them on, never from the permissions page. It asks the OS at most once per app
//     run; a phone that already said no is not asked again (Android would not show the dialog anyway). The web has no OS
//     prompt: it answers 'web'. A 'granted' answer is told to `subscribeReminderPermissionGranted` (the scheduler
//     rebuilds then).
//
// The plugin is imported lazily so that a phone without it never crashes: any plugin failure reads as 'denied'.
// Only the MODULE is awaited, and the plugin is taken out of it. Never return or await the plugin object itself:
// Capacitor's plugin is a proxy that answers every property, `then` included, so such a promise never settles.

import { Capacitor } from '@capacitor/core';
import { reminderWish, setReminderWish } from '../../../infrastructure/storage/ReminderWishStore';

export { reminderWish, setReminderWish };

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

/** He chose reminders in the experiment flow: keeps that as his wish, then asks the OS for the permission, once. Never call this from the permissions page. */
export function askReminderPermission(): Promise<ReminderPermissionAnswer> {
    setReminderWish(true);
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
