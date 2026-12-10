/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; doctrine P9: never lose a record)
 *
 * The STOP of a voice save on a plot with no measured boundary. The voice save has already refused (`BoundaryPendingError`), and his
 * recording and his parse are ALREADY on the phone (the parse is kept as an understood note in आवाज नोंदी, which names the clip): only then
 * is the stop announced here. The stop sheet (`BoundaryStopSheet`) reads it and offers two ways on:
 *   (a) "हद्द आखा"   - go and walk the plot's boundary (`requestDrawBoundary`), then say it again or save the kept note;
 *   (b) "आत्ता शेतात नाही · संपूर्ण शेतावर बोला" - `saveOnWholeFarm`: the SAME parse saved under the whole farm in one tap.
 * A small phone-wide store (no React state to thread through the recorder): the voice save is deep in the hooks, the sheet sits at the router.
 */
import { useSyncExternalStore } from 'react';
import type { PendingPlotRef } from './boundaryPending';

export interface BoundaryStop {
    /** Changes with every announcement, so a sheet that was closed shows again for the next stop. */
    id: number;
    /** The chosen plots that have no measured boundary (never empty). */
    plots: PendingPlotRef[];
    /** (b) Saves what he said under the whole farm; true when the record was written. Never throws. */
    saveOnWholeFarm: () => Promise<boolean>;
}

let current: BoundaryStop | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

/** Show the stop. A newer stop replaces an older one. */
export function announceBoundaryStop(stop: Omit<BoundaryStop, 'id'>): void {
    current = { ...stop, id: nextId++ };
    notify();
}

export function currentBoundaryStop(): BoundaryStop | null {
    return current;
}

/** Close the stop (his "मागे", or the way on was taken). */
export function clearBoundaryStop(): void {
    if (current === null) return;
    current = null;
    notify();
}

export function subscribeBoundaryStop(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function useBoundaryStop(): BoundaryStop | null {
    return useSyncExternalStore(subscribeBoundaryStop, currentBoundaryStop, currentBoundaryStop);
}
