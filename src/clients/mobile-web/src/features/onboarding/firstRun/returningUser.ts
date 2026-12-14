/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B2; review finding 01) - a returning person goes straight in.
 *
 * The first-run marks live only on the phone (uiPrefs in the person's own database), and the server has no "onboarding done"
 * mark, so on a fresh device someone who already has a farm used to get the farm-ready card, the role welcome and the welcome
 * story again. After a fresh sign-in, the first farm list the server answers settles it: an ACTIVE seat that was not made in this
 * sign-in means he has been here before, and the three marks are written for him before the list is shown. A waiting or paused
 * seat, a farm made during this sign-in, or no fresh sign-in: nothing is written, and the first run is as before.
 */
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { FIRST_RECORD_CARD_KEY } from './firstRecord';

/** The router's three once-only first-run keys (`AppRouter.tsx`): the welcome, the welcome story, the first-record card. */
export const FIRST_RUN_SEEN_KEYS = ['shramsafal_welcome_seen', 'shramsafal_welcome_voice_v1_seen', FIRST_RECORD_CARD_KEY] as const;

export function isReturningPerson(input: { freshSignIn: boolean; activeSeats: number; justCreatedFarmId: string | null }): boolean {
    return input.freshSignIn && input.activeSeats > 0 && !input.justCreatedFarmId;
}

const listeners = new Set<() => void>();

/**
 * Tells a reader of the marks (the router's `useUiPref`) that they were just written, so it reads them again; a read taken
 * before the write would otherwise keep showing the first run. Returns the unsubscribe.
 */
export function onFirstRunMarked(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/**
 * Writes the three marks as seen into the signed-in person's database (`getDatabase()`: the app opens his own database before any
 * screen of his mounts, never the pre-login one), then tells the readers. A failed write is swallowed: the first run then shows as
 * before, which is the old behaviour, never a lost record.
 */
export async function markFirstRunSeen(): Promise<void> {
    try {
        await getDatabase().uiPrefs.bulkPut(FIRST_RUN_SEEN_KEYS.map(key => ({ key, value: true })));
    } catch {
        return;
    }
    listeners.forEach(listener => listener());
}
