/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — what happened to the ONE input that was kept for later instead of
 * being understood (offline, or the server failed). The recorder's face needs two things only the voice hook knows:
 * whether he TYPED it, and whether it was really WRITTEN on this phone (the journey's 'kept' of this input, which the
 * AI layer sends only after the write). In memory only: it describes the message on the screen right now.
 * It belongs to the LAST SENT input only: `retireKeptInput` takes it away the moment he starts anything else.
 */
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { OFFLINE_SAVED_MESSAGE } from '../../infrastructure/ai/offlineVoiceQueue';
import { isKeptMessage } from '../../infrastructure/voice/keptForLater';
import { readVoiceJourney } from '../../infrastructure/voice/voiceJourneySignal';

export interface KeptInput {
    /** The parse's stable code this note belongs to. */
    message: string;
    /** He typed it. A spoken note sent again as text after a question is not "typed". */
    typed: boolean;
    /** This input is written on this phone. Never true on the code's word alone. */
    saved: boolean;
}

/** The note, with the way to take its code off the screen it stands on. */
type Note = KeptInput & { clear?: (message: string) => void };

let note: Note | null = null;
const listeners = new Set<() => void>();
const set = (next: Note | null): void => {
    note = next;
    listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/**
 * Called as an input is sent to be understood: forgets the last note, and returns what to call with that input's error.
 * Only the two "kept" codes leave a note; it says "saved" only when a 'kept' of this input arrived after it was sent.
 * `clear` removes that code from the sender's screen when the note is retired.
 */
export function watchKeptInput(input: { type: 'audio' | 'text'; spoken?: boolean }, clear?: (message: string) => void): (error: string | undefined) => void {
    const since = Date.now();
    const before = readVoiceJourney()?.keptAt;
    set(null);
    return error => {
        if (!error || (error !== OFFLINE_SAVED_MESSAGE && !isKeptMessage(error))) return;
        const journey = readVoiceJourney();
        const saved = journey?.input === input.type && journey.keptAt !== undefined && journey.keptAt >= since && journey.keptAt !== before;
        set({ message: error, typed: input.type === 'text' && !input.spoken, saved, clear });
    };
}

/**
 * He started something else (a recording, the typing sheet) or a new mic page opened: the kept line, its mark and its code
 * go together, so nothing of the earlier input stands beside what comes next, or in front of its error.
 */
export function retireKeptInput(): void {
    const old = note;
    if (!old) return;
    old.clear?.(old.message);
    set(null);
}

/** Another screen, tab or plot is a newly opened mic page, and it starts clean. `page` names the one he is on. */
export function useRetireKeptOnNewPage(page: string): void {
    const shown = useRef(page);
    useLayoutEffect(() => {
        if (shown.current === page) return;
        shown.current = page;
        retireKeptInput();
    }, [page]);
}

/**
 * spec: r18-build-plan-2026-12-31 (W3.5) — the current note, whatever message it belongs to: the kept-safe screen (G1) stands over the
 * log flow while the last input was really written on this phone offline, and goes when the note is retired.
 */
export function useKeptNote(): KeptInput | null {
    return useSyncExternalStore(subscribe, () => note, () => null);
}

/** The note that belongs to the message on the screen, if any. */
export function useKeptInput(message: string | null | undefined): KeptInput | null {
    const current = useSyncExternalStore(subscribe, () => note, () => null);
    return current && current.message === message ? current : null;
}
