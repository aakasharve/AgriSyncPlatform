/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Can Google's map be shown at all? It cannot with no key, with no network, or when Google refuses the key on this address.
 * In the last case Google draws its own English "Oops! Something went wrong" box inside the map, so the screen must take
 * the whole map away. Google says so once per page load, through the global `gm_authFailure`, so the answer is remembered
 * here and every later screen starts without the map.
 */
import { useSyncExternalStore } from 'react';

type MapsWindow = Window & { gm_authFailure?: () => void };

let refused = false;
const listeners = new Set<() => void>();

export function reportMapsRefused(): void {
    if (refused) return;
    refused = true;
    listeners.forEach(listener => listener());
}

/** Must be in place before Google's script runs; safe to call again. */
export function watchMapsAuthFailure(): void {
    if (typeof window !== 'undefined') (window as MapsWindow).gm_authFailure = reportMapsRefused;
}

watchMapsAuthFailure();

const subscribeRefused = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const useMapsRefused = (): boolean => useSyncExternalStore(subscribeRefused, () => refused, () => false);

const subscribeOnline = (listener: () => void) => {
    window.addEventListener('online', listener);
    window.addEventListener('offline', listener);
    return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
    };
};

const onlineNow = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, onlineNow, () => true);

export function resetMapsRefusedForTests(): void {
    refused = false;
}
