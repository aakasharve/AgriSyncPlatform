/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "full screen when he scrolls").
 *
 * The founder's phone trial of the top menu that slides away. OFF for everyone until they approve it: open the app once
 * with `?fullscreen=1` to try it on that phone, `?fullscreen=0` to put the fixed menu back.
 */

const KEY = 'agrisync_fullscreen_trial';

/** The address the page was opened with, taken before any later screen change rewrites it. */
const openedWith = typeof window === 'undefined' ? '' : window.location.search;

export function readFullScreenTrial(search: string = openedWith): boolean {
    const asked = new URLSearchParams(search).get('fullscreen');
    try {
        if (asked === '1') window.localStorage.setItem(KEY, '1');
        if (asked === '0') window.localStorage.removeItem(KEY);
        return window.localStorage.getItem(KEY) === '1';
    } catch {
        // A browser that keeps nothing: the address alone decides, for this visit.
        return asked === '1';
    }
}
