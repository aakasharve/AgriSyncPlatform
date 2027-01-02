// spec: 2026-08-25-prod-cutover-waves — Android hardware Back.
//
// Minimal overlay registry. A sheet, drawer or modal that is open registers a
// dismiss function (usually through `useBackDismiss`); the hardware-Back
// handler closes the TOPMOST one before it touches screen navigation. There
// was no central overlay stack before this, so this is deliberately tiny and
// opt-in: an overlay that never registers simply behaves as it did.

import { isMicOpen } from '../../shared/utils/recordingPathBusy';

type Dismiss = () => void;

const stack: Dismiss[] = [];

export function registerBackDismiss(dismiss: Dismiss): () => void {
    stack.push(dismiss);
    return () => {
        const idx = stack.lastIndexOf(dismiss);
        if (idx >= 0) stack.splice(idx, 1);
    };
}

/**
 * Closes the newest open overlay. Returns true if one was closed.
 * While a recorder holds the microphone nothing is closed and the press counts as handled, so the phone's back can neither
 * close a sheet under his recording, nor leave the screen, nor exit the app (voice repair round 2, 4 Dec).
 */
export function dismissTopOverlay(): boolean {
    if (isMicOpen()) return true;
    const top = stack[stack.length - 1];
    if (!top) return false;
    top();
    return true;
}

export function openOverlayCount(): number {
    return stack.length;
}

// spec: r18-build-plan-2026-12-31 (Task W10.3) - the phone's back does what the back strip on screen does. Every shown
// back strip (`BackStrip`) puts its own back here while it is on screen; the phone's back takes the NEWEST one after the
// open overlays and before the app's own history. Kept apart from the overlay stack, so `openOverlayCount` (the quiet
// screen rules) still counts only real overlays, never an inner page's strip.
const pageBacks: Dismiss[] = [];

export function registerPageBack(back: Dismiss): () => void {
    pageBacks.push(back);
    return () => {
        const idx = pageBacks.lastIndexOf(back);
        if (idx >= 0) pageBacks.splice(idx, 1);
    };
}

/** Does what the newest back strip on screen does. Returns false when no strip is shown (home, sign-in, recording). */
export function takePageBack(): boolean {
    const top = pageBacks[pageBacks.length - 1];
    if (!top) return false;
    top();
    return true;
}

/** Test seam only. */
export function __resetBackStackForTests(): void {
    stack.length = 0;
    pageBacks.length = 0;
}
