/**
 * 15 Dec 2026 (R14 founder check on the PC): "पूर्ण शेतीचा आढावा बघा is not operating". The overview's style file did not
 * arrive once ("Unable to preload CSS for /assets/ReflectPage-….css") and the whole app fell to the English crash screen,
 * although the page's code had loaded.
 *
 * Vite reports a failed preload through ONE window event, `vite:preloadError`, before it throws; cancelling it lets the page
 * open. Only a failed STYLE file is cancelled here: the failed link is removed (Vite would otherwise see it and never ask
 * again) and the same file is asked for once more, so the page's look arrives a moment later. A failed CODE file is left
 * alone: there is no page to open, so it reaches `AppErrorBoundary`, which shows the Marathi "try again" screen
 * (`isPageLoadError`).
 */

const PAGE_LOAD_PATTERNS = [
    /Unable to preload CSS for /,
    /Failed to fetch dynamically imported module/,
    /Importing a module script failed/,
    /error loading dynamically imported module/,
];

/** A screen's files did not arrive (network or server), as opposed to a fault in the app's own code. */
export function isPageLoadError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    return PAGE_LOAD_PATTERNS.some(p => p.test(error.message));
}

function stylesheetUrlOf(payload: unknown): string | null {
    if (!(payload instanceof Error)) return null;
    const m = /^Unable to preload CSS for (\S+)/.exec(payload.message);
    return m ? m[1] : null;
}

export interface StylesheetHealOptions {
    /** Wait before asking for the style file again. */
    retryDelayMs?: number;
    /** Told each time a style file is asked for again (the app reports it, so a test round can see it happened). */
    onHeal?: (url: string) => void;
}

/** Listens for Vite's preload failures on `win`; returns the function that stops listening. */
export function installStylesheetPreloadHeal(win: Window = window, { retryDelayMs = 800, onHeal }: StylesheetHealOptions = {}): () => void {
    const doc = win.document;
    const listener = (event: Event) => {
        const url = stylesheetUrlOf((event as Event & { payload?: unknown }).payload);
        if (!url) return;
        event.preventDefault();
        for (const link of Array.from(doc.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))) {
            if (link.href === url || link.getAttribute('href') === url) link.remove();
        }
        onHeal?.(url);
        win.setTimeout(() => {
            const link = doc.createElement('link');
            link.rel = 'stylesheet';
            link.crossOrigin = '';
            link.href = url;
            doc.head.appendChild(link);
        }, retryDelayMs);
    };
    win.addEventListener('vite:preloadError', listener);
    return () => win.removeEventListener('vite:preloadError', listener);
}
