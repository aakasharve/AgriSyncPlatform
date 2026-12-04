/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: owner-oversight-loop (§P-I — "the recording path stays sacred")
 *
 * ONE expression, two callers — deliberately.
 *
 * The tap path into Log/Reflect/Compare has always been guarded: `AppContent`
 * passes this condition to `AppHeader` as `disabled`, which forwards it to
 * `OversightNavCards` (and to the profile button). The SWIPE path
 * (`MainViewTransition`) had no equivalent, so a horizontal swipe mid-record
 * called `onChangeView` and `renderLogView` (`core/navigation/mainView.tsx`)
 * returned `null` on the very next render — unmounting `AudioRecorder`, and
 * with it the live `MediaRecorder`, under the farmer's thumb.
 *
 * Both paths now call THIS function, so they cannot drift: widening or
 * narrowing the guard is a single edit here, and it moves tap and swipe
 * together by construction.
 *
 * WHY ONLY `recording` AND `processing`, and not `confirming`/`success`:
 * this is the pre-existing tap-path condition, kept byte-for-byte. It is also
 * the honest boundary — `draftLog`, `status` and the parse promise all live in
 * `useAgriLogApp()` state held by `AppContent`, which is ABOVE the unmount
 * boundary, so leaving and returning to the confirm/success screen re-renders
 * the same draft. `AudioRecorder`'s `MediaRecorder` is the one thing that lives
 * INSIDE the unmounted subtree and is genuinely destroyed. Widening this to the
 * later states would also silently change the tap path's behaviour, which is a
 * founder-facing UX call, not an implementation detail.
 */
import { useSyncExternalStore } from 'react';
import type { AppStatus } from '../../domain/types/farm.types';
import { hapticFeedback } from './haptics';

/**
 * True while a view change would destroy work in progress on the recording
 * path. Never read `status` inline at a call site — call this.
 */
export function isRecordingPathBusy(status: AppStatus): boolean {
    return status === 'processing' || status === 'recording';
}

/*
 * Founder 4 Dec 2026 (test-build repair 03, round 2). The app status never becomes 'recording' while the mic is open (the
 * recorder keeps that to itself), so the predicate above could not protect a live recording: a sideways swipe, a header
 * tab, the bottom bar, a back button or a sheet's close threw the recording away without a word. THE ONE FACT below says
 * that a recorder holds the microphone - from the moment it starts opening until his sound is handed on - and every
 * navigation and sheet-dismiss path asks it AT THE MOMENT of the act:
 *   - the page switch and route changes (`useAppNavigation`), the swipe (`MainViewTransition`);
 *   - the phone's back (`backStack.dismissTopOverlay`);
 *   - a screen or sheet that holds a mic: its taps outside the recorder are refused (`refuseTapWhileMicOpen`).
 * While it holds, nothing but his Stop or Cancel may take the recording away.
 */
let openMics = 0;
const listeners = new Set<() => void>();

const publish = (): void => {
    // The exits on screen are drawn faint while the mic is open (index.css, `[data-mic-exit]`).
    if (typeof document !== 'undefined' && document.body) {
        if (openMics > 0) document.body.setAttribute('data-mic-open', 'yes');
        else document.body.removeAttribute('data-mic-open');
    }
    listeners.forEach(listener => listener());
};

/** The mic is opening or open: hold until the returned release is called (calling it twice releases once). */
export function holdMicOpen(): () => void {
    openMics += 1;
    publish();
    let held = true;
    return () => {
        if (!held) return;
        held = false;
        openMics -= 1;
        publish();
    };
}

/** True while a recorder holds the microphone (opening, listening, or handing his sound on). */
export function isMicOpen(): boolean {
    return openMics > 0;
}

export function subscribeMicOpen(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** The same fact for something that is drawn differently while the mic is open. */
export function useMicOpen(): boolean {
    return useSyncExternalStore(subscribeMicOpen, isMicOpen, isMicOpen);
}

/**
 * For the root of a screen or sheet that holds a mic, as `onClickCapture`: while the mic is open a tap does nothing but a
 * warning buzz, unless it is on the recorder's own controls (`data-mic-safe`). So no back, close, veil, tab or "next"
 * button on that screen - today's or a future one - can take his recording away.
 */
export function refuseTapWhileMicOpen(e: { target: EventTarget | null; preventDefault(): void; stopPropagation(): void }): void {
    if (!isMicOpen()) return;
    const target = e.target as Partial<Element> | null;
    if (typeof target?.closest === 'function' && target.closest('[data-mic-safe]')) return;
    e.preventDefault();
    e.stopPropagation();
    hapticFeedback.warning();
}
