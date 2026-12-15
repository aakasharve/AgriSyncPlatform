// @vitest-environment jsdom
//
// 15 Dec 2026 (R14 founder check on the PC): "पूर्ण शेतीचा आढावा बघा is not operating". The overview's style file did not arrive
// once ("Unable to preload CSS for /assets/ReflectPage-….css") and the whole app fell to the English crash screen. The page's
// code had loaded; only its look was missing. Vite reports that through one window event; cancelling it lets the page open,
// and the style file is asked for again. A failed CODE file is not cancelled: that still goes to the "try again" screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installStylesheetPreloadHeal, isPageLoadError } from '../pageLoadHealing';

const CSS = 'https://192.168.31.44:3051/assets/ReflectPage-BxS0GOyO.css';

function preloadError(message: string): Event & { payload: Error } {
    const e = new Event('vite:preloadError', { cancelable: true }) as Event & { payload: Error };
    e.payload = new Error(message);
    return e;
}

function stylesheets(): HTMLLinkElement[] {
    return Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
}

describe('a page whose style file did not arrive still opens', () => {
    let uninstall: () => void = () => {};

    beforeEach(() => {
        vi.useFakeTimers();
        document.head.innerHTML = '';
    });

    afterEach(() => {
        uninstall();
        vi.useRealTimers();
    });

    it('cancels the style-file failure, drops the failed link and asks for the style file again', () => {
        const failed = document.createElement('link');
        failed.rel = 'stylesheet';
        failed.href = CSS;
        document.head.appendChild(failed);
        const healed: string[] = [];
        uninstall = installStylesheetPreloadHeal(window, { retryDelayMs: 800, onHeal: url => healed.push(url) });

        const event = preloadError(`Unable to preload CSS for ${CSS}`);
        window.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(stylesheets()).toHaveLength(0);
        expect(healed).toEqual([CSS]);

        vi.advanceTimersByTime(800);
        const again = stylesheets();
        expect(again).toHaveLength(1);
        expect(again[0].href).toBe(CSS);
    });

    it('does not cancel a failed CODE file: that one must reach the "try again" screen', () => {
        uninstall = installStylesheetPreloadHeal(window);
        const event = preloadError('Failed to fetch dynamically imported module: https://x/assets/ReflectPage-abc.js');

        window.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
    });

    it('stops listening once uninstalled', () => {
        uninstall = installStylesheetPreloadHeal(window);
        uninstall();
        const event = preloadError(`Unable to preload CSS for ${CSS}`);

        window.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
    });
});

describe('isPageLoadError', () => {
    it.each([
        `Unable to preload CSS for ${CSS}`,
        'Failed to fetch dynamically imported module: https://x/assets/A.js',
        'Importing a module script failed.',
        'error loading dynamically imported module',
    ])('is true for "%s"', message => {
        expect(isPageLoadError(new Error(message))).toBe(true);
    });

    it('is false for an ordinary error and for a non-error', () => {
        expect(isPageLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
        expect(isPageLoadError('Unable to preload CSS for x')).toBe(false);
    });
});
