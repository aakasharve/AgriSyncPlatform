/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026): "the top navigations are occupying more space
 * than the thing he is supposed to use... it should go up when he scrolls".
 *
 * The top menu lies over the page and slides up with the finger, the way a phone browser's address bar does; scrolling
 * back brings it back. Only a `transform` moves, so the page itself never jumps. The page keeps the menu's height as its
 * top room, and `--top-shown` says how much of the top is covered right now, for titles that stick inside a page.
 */
import React from 'react';

/** What stays on the glass once the menu has gone: the slim bar that brings it back. */
export const SLIM_BAR_PX = 40;

const SETTLE_MS = 140;
/** A swipe that has taken this much of the menu finishes the job; less than this puts it back. */
const COMMIT_SHARE = 1 / 3;

export interface ScrollAwayTop {
    /** The menu's own height: the page's top room. 0 while the trial is off. */
    height: number;
    /** The menu has fully gone (the slim bar shows). */
    hidden: boolean;
    /** Brings the menu back without moving the page. */
    show: () => void;
}

export function useScrollAwayTop(
    enabled: boolean,
    scrollRef: React.RefObject<HTMLElement | null>,
    topRef: React.RefObject<HTMLElement | null>,
    resetKey: string,
): ScrollAwayTop {
    const [height, setHeight] = React.useState(0);
    const [hidden, setHidden] = React.useState(false);
    const heightRef = React.useRef(0);
    const offset = React.useRef(0);
    const lastY = React.useRef(0);

    const paint = React.useCallback((next: number, glide: boolean) => {
        const top = topRef.current;
        const scroll = scrollRef.current;
        if (!top || !scroll) return;
        offset.current = next;
        top.style.transition = glide ? 'transform 180ms ease-out' : '';
        // No transform at rest: a transformed parent would trap any full-screen sheet drawn inside the menu.
        top.style.transform = next > 0 ? `translateY(-${next}px)` : '';
        const gone = heightRef.current > 0 && next >= heightRef.current - 1;
        scroll.style.setProperty('--top-shown', `${gone ? SLIM_BAR_PX : heightRef.current - next}px`);
        setHidden(gone);
    }, [scrollRef, topRef]);

    React.useLayoutEffect(() => {
        const top = topRef.current;
        if (!enabled || !top) return undefined;
        const measure = () => {
            heightRef.current = top.offsetHeight;
            setHeight(top.offsetHeight);
            paint(Math.min(offset.current, top.offsetHeight), false);
        };
        measure();
        const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        watcher?.observe(top);
        return () => watcher?.disconnect();
    }, [enabled, paint, topRef]);

    React.useEffect(() => {
        const scroll = scrollRef.current;
        if (!enabled || !scroll) return undefined;
        let settle: number | undefined;

        const onSettled = () => {
            const full = heightRef.current;
            if (offset.current <= 0 || offset.current >= full) return;
            const room = scroll.scrollHeight - scroll.clientHeight;
            if (offset.current < full * COMMIT_SHARE || room < full) paint(0, true);
            else if (scroll.scrollTop < full) scroll.scrollTo({ top: full, behavior: 'smooth' });
            else paint(full, true);
        };

        const onScroll = () => {
            const room = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
            const y = Math.min(Math.max(scroll.scrollTop, 0), room); // the bounce past either end moves nothing
            const moved = y - lastY.current;
            lastY.current = y;
            paint(Math.min(Math.max(offset.current + moved, 0), Math.min(heightRef.current, y)), false);
            window.clearTimeout(settle);
            settle = window.setTimeout(onSettled, SETTLE_MS);
        };

        scroll.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            scroll.removeEventListener('scroll', onScroll);
            window.clearTimeout(settle);
        };
    }, [enabled, paint, scrollRef]);

    // A new screen opens with its menu in place.
    React.useLayoutEffect(() => {
        if (!enabled) return;
        lastY.current = 0;
        paint(0, false);
    }, [enabled, resetKey, paint]);

    const show = React.useCallback(() => paint(0, true), [paint]);

    return { height: enabled ? height : 0, hidden: enabled && hidden, show };
}
