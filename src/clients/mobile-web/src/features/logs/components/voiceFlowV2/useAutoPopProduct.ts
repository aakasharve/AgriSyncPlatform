/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — "when he scrolls to the product, its page
 * comes out by itself". Once he has scrolled, and the product's row has been fully on screen for a moment, `onPop` is called with the row.
 * Once per recording for this visit of the app (also once he opened one himself, `markProductPopped`); never over a question or
 * another card (`blocked`). Without IntersectionObserver nothing comes out by itself; the row is still a button.
 */
import { useEffect, useRef, type RefObject } from 'react';

/** The recordings whose product page has been seen: it never comes out by itself a second time. */
const popped = new Set<string>();
export const markProductPopped = (recordingKey: string): void => { popped.add(recordingKey); };
export const resetAutoPopForTests = (): void => { popped.clear(); };

const IN_VIEW = 0.9;
const POP_AFTER_MS = 450;
/** The sticky mic bar and the app's bottom bar hide the foot of the screen: a row behind them is not in view. */
const FOOT_MARGIN = '0px 0px -96px 0px';

export interface AutoPopOptions {
    rootRef: RefObject<HTMLElement | null>;
    /** The product row's test id inside the root; null = nothing to bring out. */
    rowTestId: string | null;
    recordingKey: string;
    blocked: () => boolean;
    onPop: (row: HTMLElement) => void;
}

export function useAutoPopProduct({ rootRef, rowTestId, recordingKey, blocked, onPop }: AutoPopOptions): void {
    const live = useRef({ blocked, onPop });
    live.current = { blocked, onPop };
    useEffect(() => {
        if (!rowTestId || popped.has(recordingKey) || typeof IntersectionObserver === 'undefined') return undefined;
        const row = rootRef.current?.querySelector<HTMLElement>(`[data-testid="${rowTestId}"]`);
        if (!row) return undefined;
        let scrolled = false;
        let inView = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
        const arm = () => {
            if (!scrolled || !inView || timer || popped.has(recordingKey)) return;
            timer = setTimeout(() => {
                timer = null;
                if (popped.has(recordingKey) || live.current.blocked()) return;
                popped.add(recordingKey);
                live.current.onPop(row);
            }, POP_AFTER_MS);
        };
        const io = new IntersectionObserver(entries => {
            for (const e of entries) {
                inView = e.isIntersecting && e.intersectionRatio >= IN_VIEW;
                if (inView) arm(); else cancel();
            }
        }, { threshold: [0, IN_VIEW], rootMargin: FOOT_MARGIN });
        io.observe(row);
        const onScroll = () => { scrolled = true; arm(); };
        window.addEventListener('scroll', onScroll, true);
        return () => {
            cancel();
            io.disconnect();
            window.removeEventListener('scroll', onScroll, true);
        };
    }, [rootRef, rowTestId, recordingKey]);
}
