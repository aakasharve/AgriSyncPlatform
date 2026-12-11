/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the two doors the farm-ready home opens (lane B1 draws the
 * buttons, this lane makes them work): "तुमच्या शेतातला खरा प्लॉट जोडा" -> `openAddPlot()`, "नमुना पहा" -> `startSampleTour()`. A third door,
 * `requestDrawBoundary`, is the stop sheet's "हद्द आखा".
 *
 * They are plain functions with no arguments to thread (the buttons sit far from the screens they open): each leaves a request and tells the one
 * `PlotsHost` (mounted in the app router) with a window event. A request made BEFORE the host has mounted (a door tapped during start-up) is kept
 * and taken by the host the moment it mounts, never lost. Nothing here reads or writes a record.
 */

export const PLOTS_DOOR_EVENT = 'agrisync:plots-door';

export type PlotsDoor =
    | { kind: 'addPlot' }
    | { kind: 'sample' }
    | { kind: 'drawBoundary'; cropId: string; plotId: string };

let waiting: PlotsDoor | null = null;

function ask(door: PlotsDoor): void {
    waiting = door;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<PlotsDoor>(PLOTS_DOOR_EVENT, { detail: door }));
}

/** "तुमच्या शेतातला खरा प्लॉट जोडा": the add-plot cards (farm land, crop, boundary, charge, plot details). */
export function openAddPlot(): void {
    ask({ kind: 'addPlot' });
}

/** "नमुना पहा": the two marked sample plots and the way to speak on them. */
export function startSampleTour(): void {
    ask({ kind: 'sample' });
}

/** The once-read key `ProfilePage` takes to open the structure tab on this plot's boundary walk (the pattern of `hub_open_tab` and `open_farm_boundary`). */
export const DRAW_BOUNDARY_KEY = 'plots_draw_boundary';

/**
 * The stop sheet's "हद्द आखा": the boundary walk of this plot. It is done on the setup page's own plot card (the walk, the save and the
 * "may this seat edit the farm" rule are all there), so this leaves the plot for that page and asks the router to open it.
 */
export function requestDrawBoundary(cropId: string, plotId: string): void {
    try {
        if (typeof window !== 'undefined') window.sessionStorage.setItem(DRAW_BOUNDARY_KEY, JSON.stringify({ cropId, plotId }));
    } catch (error) {
        // A blocked sessionStorage still opens the setup page (its plot card has the same button), never nothing.
        console.warn('plotDoors: the plot to draw could not be left for the setup page', error);
    }
    ask({ kind: 'drawBoundary', cropId, plotId });
}

/** The setup page's side: the plot left for it, read ONCE (the key is removed). `null` = nothing was asked. */
export function takeDrawBoundaryRequest(): { cropId: string; plotId: string } | null {
    if (typeof window === 'undefined') return null;
    try {
        const raw = window.sessionStorage.getItem(DRAW_BOUNDARY_KEY);
        window.sessionStorage.removeItem(DRAW_BOUNDARY_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { cropId?: unknown; plotId?: unknown };
        return typeof parsed.cropId === 'string' && typeof parsed.plotId === 'string' ? { cropId: parsed.cropId, plotId: parsed.plotId } : null;
    } catch {
        return null;
    }
}

/** The host answered the event: the request is no longer waiting. */
export function settleDoor(): void {
    waiting = null;
}

/** The host's side at mount: a request made before it existed, once. */
export function takeWaitingDoor(): PlotsDoor | null {
    const door = waiting;
    waiting = null;
    return door;
}
