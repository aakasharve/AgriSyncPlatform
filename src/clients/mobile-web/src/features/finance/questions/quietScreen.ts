/**
 * spec: plr-d10 lane G-MONEY review fix B007 (founder D-39) - a money question comes up on its own only on a quiet
 * screen: nothing registered for the phone's back, no speak picker or बदला screen, no sheet, pop-up or full-screen layer
 * (the app's own overlay rule, `findOverlayOverBar`), no field being typed in, and no touch or key for a moment.
 */
import { useEffect, useState } from 'react';
import { openOverlayCount } from '../../../core/navigation/backStack';
import { speakState } from '../../../core/speak/speakStore';
import { findOverlayOverBar } from '../../../shared/utils/bottomBar';

export const QUIET_FOR_MS = 1500;
const LOOK_EVERY_MS = 250;
const DIALOGS = '[role="dialog"], [aria-modal="true"], dialog[open]';
const NOT_SHOWN = '[hidden], .hidden, .invisible, .opacity-0, .pointer-events-none, .translate-y-full';
const NOT_TYPED_INTO = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset']);

function isBeingTypedInto(el: Element | null): boolean {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    if (el.tagName === 'INPUT') return !NOT_TYPED_INTO.has((el as HTMLInputElement).type);
    const editable = el.getAttribute('contenteditable');
    return editable === '' || editable === 'true';
}

/** Is something open or being filled that a question must not cover? */
export function screenIsBusy(doc: Document = document): boolean {
    if (openOverlayCount() > 0) return true;
    const speak = speakState();
    if (speak.request || speak.correction) return true;
    if (isBeingTypedInto(doc.activeElement)) return true;
    if (Array.from(doc.querySelectorAll(DIALOGS)).some(el => !el.closest(NOT_SHOWN))) return true;
    return findOverlayOverBar(doc, doc.querySelector('[data-testid="bottom-nav"]')) !== null;
}

/** True once the screen has been quiet, and untouched, for a moment. Looks only while `watch` is true. */
export function useQuietScreen(watch: boolean): boolean {
    const [quiet, setQuiet] = useState(false);
    useEffect(() => {
        if (!watch) return undefined;
        let since = Date.now();
        const disturbed = () => { since = Date.now(); setQuiet(false); };
        window.addEventListener('pointerdown', disturbed, true);
        window.addEventListener('keydown', disturbed, true);
        const timer = window.setInterval(() => {
            if (screenIsBusy()) disturbed();
            else if (Date.now() - since >= QUIET_FOR_MS) setQuiet(true);
        }, LOOK_EVERY_MS);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('pointerdown', disturbed, true);
            window.removeEventListener('keydown', disturbed, true);
            setQuiet(false);
        };
    }, [watch]);
    return watch && quiet;
}
