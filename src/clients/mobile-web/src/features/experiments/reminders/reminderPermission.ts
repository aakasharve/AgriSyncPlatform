// spec: FIS R1 (D-207) - the ONE place the app touches the phone's notification permission.
//
// His WISH (the permissions page's third switch) and the PHONE'S PERMISSION are two different things:
//   - the wish is kept on this phone (`setReminderWish`), set by the permissions page before sign-in. It is not a server
//     switch and is never written with the held consent switches;
//   - the phone's permission is asked only by `askReminderPermission`, called from the experiment flow (Task R2), never
//     from the permissions page. It asks the OS at most once per app run; a phone that already said no is not asked
//     again (Android would not show the dialog anyway). The web has no OS prompt: it answers 'web'.
//
// The plugin is imported lazily so that nothing outside this file depends on it, and a phone without it never crashes:
// any plugin failure reads as 'denied'.

import { Capacitor } from '@capacitor/core';

export type ReminderPermissionAnswer = 'granted' | 'denied' | 'web';
export type ReminderPermissionState = ReminderPermissionAnswer | 'prompt';

const WISH_KEY = 'shramsafal_fis_reminder_wish';

let inFlight: Promise<ReminderPermissionAnswer> | null = null;
let askedThisRun = false;

const plugin = async () => (await import('@capacitor/local-notifications')).LocalNotifications;

const toState = (display: string | undefined): Exclude<ReminderPermissionState, 'web'> => {
    if (display === 'granted') return 'granted';
    if (display === 'prompt' || display === 'prompt-with-rationale') return 'prompt';
    return 'denied';
};

/** The phone's notification permission as it stands, without asking. */
export async function reminderPermissionState(): Promise<ReminderPermissionState> {
    if (!Capacitor.isNativePlatform()) return 'web';
    try {
        return toState((await (await plugin()).checkPermissions()).display);
    } catch {
        return 'denied';
    }
}

/** Asks the OS for the notification permission, once. Never call this from the permissions page. */
export function askReminderPermission(): Promise<ReminderPermissionAnswer> {
    if (!Capacitor.isNativePlatform()) return Promise.resolve('web');
    if (inFlight) return inFlight;
    inFlight = (async (): Promise<ReminderPermissionAnswer> => {
        try {
            const notifications = await plugin();
            const now = toState((await notifications.checkPermissions()).display);
            if (now !== 'prompt' || askedThisRun) return now === 'granted' ? 'granted' : 'denied';
            askedThisRun = true;
            return toState((await notifications.requestPermissions()).display) === 'granted' ? 'granted' : 'denied';
        } catch {
            return 'denied';
        }
    })().finally(() => { inFlight = null; });
    return inFlight;
}

/** Keeps his choice from the permissions page on this phone. */
export function setReminderWish(on: boolean): void {
    try {
        localStorage.setItem(WISH_KEY, on ? '1' : '0');
    } catch {
        // storage blocked: the experiment flow asks him again (Task R2)
    }
}

/** His choice from the permissions page; null when he has not made one on this phone. */
export function reminderWish(): boolean | null {
    try {
        const v = localStorage.getItem(WISH_KEY);
        return v === '1' ? true : v === '0' ? false : null;
    } catch {
        return null;
    }
}

export function __resetReminderPermissionForTests(): void {
    inFlight = null;
    askedThisRun = false;
}
