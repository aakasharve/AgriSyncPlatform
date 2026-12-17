/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "more room" option B, founder 17 Dec 2026) - the red line ("तुमच्यासाठी बाकी" and its
 * number) scrolls away with the page. While it is OUT OF SIGHT its number shows as a badge on लक्ष द्या in the bottom bar; while it is in sight the bar
 * shows none, so the one number is never lost and never shown twice.
 *
 * The header (which owns the line and watches it with an IntersectionObserver) says whether it is out of sight; the bottom bar reads it. A tiny
 * subscribed value, not a prop path: the two sit in different branches of the app. Nothing is persisted; with no header mounted the line is "not out
 * of sight" (false), which is the safe answer (the bar then follows its older rule).
 */
import { useSyncExternalStore } from 'react';

let outOfSight = false;
const listeners = new Set<() => void>();

/** The header says: the red line is now out of sight (`true`) / in sight or gone (`false`). */
export function setRedLineOutOfSight(next: boolean): void {
    if (outOfSight === next) return;
    outOfSight = next;
    listeners.forEach(l => l());
}

export function isRedLineOutOfSight(): boolean {
    return outOfSight;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** True while the page's red line has scrolled out of sight. */
export function useRedLineOutOfSight(): boolean {
    return useSyncExternalStore(subscribe, isRedLineOutOfSight, () => false);
}

/** Tests only. */
export function resetRedLineVisibilityForTests(): void {
    outOfSight = false;
    listeners.clear();
}
