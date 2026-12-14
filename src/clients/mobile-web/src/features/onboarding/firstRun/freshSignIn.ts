/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B2) - "he has just signed in", handed from a sign-in door to the first
 * farm list read after it. The two doors (the OTP form; "होय" to the new-phone question in AuthProvider) note it right after the
 * session is stored; `useFarmContextState` takes it once, on the first farm list the server answers. sessionStorage: it ends with
 * the app session, and it holds one flag - never a number, a name or an id.
 */
const KEY = 'shramsafal_fresh_sign_in_v1'; // gitleaks:allow (a storage name, not a secret)

const session = (): Storage | null => {
    try {
        return typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
        return null;
    }
};

export function noteFreshSignIn(): void {
    try {
        session()?.setItem(KEY, '1');
    } catch {
        /* storage blocked: the first run simply shows as before */
    }
}

/** True once after `noteFreshSignIn`; the take clears it. */
export function takeFreshSignIn(): boolean {
    try {
        const store = session();
        if (!store || store.getItem(KEY) === null) return false;
        store.removeItem(KEY);
        return true;
    } catch {
        return false;
    }
}
