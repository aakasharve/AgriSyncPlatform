/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, prototype result-v12-final) — how the saved screen
 * FEELS: the design's own buzz patterns, the flash where a card comes from, the card that goes back into its row, and the row
 * that "lands". Used by the product page, the name check and Sathi's question, so the three feel like one app.
 * Nothing moves when the phone asks for less motion, or where the browser cannot animate: the card simply closes.
 */
import { vibrate } from '../../../../shared/utils/haptics';
import './resultMotion.css';

/** Milliseconds; the arrays are on / off / on, exactly as the approved design buzzes. */
export const BUZZ = {
    grow: [12, 30, 18],
    settled: 14,
    leave: 10,
    landed: [20, 40, 30],
    yes: [15, 30, 15],
    other: 25,
    question: [40, 60, 40],
    nudge: 50,
    mic: 30,
} as const;

export const buzz = (name: keyof typeof BUZZ): void => {
    const pattern = BUZZ[name];
    vibrate(typeof pattern === 'number' ? pattern : [...pattern]);
};

/** Sathi's question took the screen: whatever was playing stops (the design's rule). */
export const QUESTION_OPEN_EVENT = 'plr:sathi-question-open';

export const prefersReducedMotion = (): boolean => {
    try { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
};

const canMove = (el: HTMLElement | null): el is HTMLElement => !!el && typeof el.animate === 'function' && !prefersReducedMotion();

/** A violet flash that spreads from the middle of `el`. */
export function flashAt(el: HTMLElement | null): void {
    if (!canMove(el)) return;
    const r = el.getBoundingClientRect();
    const size = 130;
    const dot = document.createElement('i');
    dot.className = 'plr-flash';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.cssText = `left:${r.left + r.width / 2 - size / 2}px;top:${r.top + r.height / 2 - size / 2}px;width:${size}px;height:${size}px`;
    document.body.appendChild(dot);
    dot.animate([{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(2.4)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.8,.3,1)' });
    setTimeout(() => dot.remove(), 560);
}

const FLY_MS = 420;

/** The card pulls in a little and goes into `into`; `done` runs when it is there (at once if it cannot move). */
export function flyInto(card: HTMLElement | null, into: HTMLElement | null, done: () => void): void {
    const a = card?.getBoundingClientRect();
    const b = into?.getBoundingClientRect();
    if (!canMove(card) || !a?.width || !a.height || !b?.width) { done(); return; }
    let finished = false;
    const finish = () => { if (!finished) { finished = true; done(); } };
    const x = b.left + b.width / 2 - (a.left + a.width / 2);
    const y = b.top + b.height / 2 - (a.top + a.height / 2);
    card.animate([
        { transform: 'none', opacity: 1, offset: 0 },
        { transform: 'scale(.88)', opacity: 1, offset: 0.36 },
        { transform: `translate(${x}px, ${y}px) scale(${b.width / a.width}, ${b.height / a.height})`, opacity: 0.2, offset: 1 },
    ], { duration: FLY_MS, easing: 'cubic-bezier(.55,0,.3,1.2)', fill: 'forwards' });
    setTimeout(finish, FLY_MS);
}

/** The row it went into jumps once. A data attribute, so a re-render of the row does not cut it short. */
export function land(el: HTMLElement | null): void {
    if (!el) return;
    el.removeAttribute('data-land');
    void el.offsetWidth;
    el.setAttribute('data-land', '');
    setTimeout(() => el.removeAttribute('data-land'), 700);
}
