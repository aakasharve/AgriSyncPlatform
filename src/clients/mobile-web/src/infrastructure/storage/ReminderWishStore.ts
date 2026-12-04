/**
 * ReminderWishStore
 *
 * spec: farmer-experiments-fis-2026-11-30 (Task R1, D-207). His choice on the permissions page's reminder switch, kept
 * on this phone. A synchronous localStorage adapter: the choice is made before sign-in, so it belongs to no farmer's
 * database. Raw storage stays isolated here (check:storage-discipline).
 */

const WISH_KEY = 'shramsafal_fis_reminder_wish';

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
