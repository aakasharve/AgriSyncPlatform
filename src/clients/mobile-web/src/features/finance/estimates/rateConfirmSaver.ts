/**
 * S5 stage 1 - what a confirm saves through: the app router's ONE edit path (`correctionSave`: `LogCommandService.updateLog`, the app's record
 * list, the profile), handed over the same way the router hands the task in force to the save (`setTaskBeingDoneProvider`). The router sets it
 * while it is mounted; with none set (a screen drawn outside the app, a test, or the first paint before the router's effect ran), no confirm
 * button is drawn and nothing is said - never a button that cannot save. Review B004: screens read it through `useRateConfirmSaver`, which
 * draws again the moment the router sets it.
 */
import { useSyncExternalStore } from 'react';
import type { SaveCorrectionDeps } from '../../logs/components/correction/saveCorrection';

export type RateConfirmSaver = Omit<SaveCorrectionDeps, 'language'>;

let saver: RateConfirmSaver | null = null;
const listeners = new Set<() => void>();

export function setRateConfirmSaver(next: RateConfirmSaver | null): void {
    saver = next;
    listeners.forEach(listener => listener());
}

export function rateConfirmSaver(): RateConfirmSaver | null {
    return saver;
}

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** The saver, live: `null` until the router has set it (then the screen draws again). */
export function useRateConfirmSaver(): RateConfirmSaver | null {
    return useSyncExternalStore(subscribe, rateConfirmSaver, rateConfirmSaver);
}
