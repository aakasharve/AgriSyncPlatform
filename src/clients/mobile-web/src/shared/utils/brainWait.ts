/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The one fact the brain scene and the screen that replaces it must share (founder 7 Dec 2026): while the brain scene is drawing, the
 * words are being understood, and the scene has a flow of its own to play out - each part sends its dots into the brain, the brain
 * fills. The answer may come back sooner than that flow ends. The founder's rule: the flow plays to its end, however long that is, and
 * while the answer is still not here the brain keeps filling.
 *
 *   scene -> `begin(flowEndMs)`            it is drawing and animating (not a still picture, not taken down)
 *   voice hook -> `answerArrived()`        the real answer came back (status left 'processing' for a result)
 *   scene -> `full()`                      the flow is over and the brain has filled completely; the screen may go on
 *   scene -> `end()`                       it was taken down
 *
 * The hook (`features/voice/useHeldStatus.ts`) keeps the app on the brain screen from `answerArrived` until `full` (or `end`, or a
 * hard stop of its own). Where the scene is not animating - the canvas failed, another screen - `isShown()` is false and nothing is
 * held: the answer is never delayed for a picture nobody can see. (The brain scene animates even where the device asks for less motion,
 * founder 7 Dec 2026.)
 */
let shownAt: number | null = null;
let flowEnd = 0;
let answeredAt: number | null = null;
let isFilled = false;
const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach(fn => { try { fn(); } catch { /* a listener never breaks the scene */ } }); };

export const brainWait = {
    /** The scene is animating. `flowEndMs`: when, on the scene's own clock, its first full pass is over. */
    begin(flowEndMs: number): void { shownAt = Date.now(); flowEnd = flowEndMs; answeredAt = null; isFilled = false; emit(); },
    /** The scene was taken down. */
    end(): void { shownAt = null; answeredAt = null; isFilled = false; emit(); },
    isShown: (): boolean => shownAt !== null,
    /** The real answer is here. Said once; ignored when no scene is animating. */
    answerArrived(): void { if (shownAt !== null && answeredAt === null) { answeredAt = Date.now(); emit(); } },
    answered: (): boolean => answeredAt !== null,
    /** The scene has played its flow out and the brain is full. */
    full(): void { if (shownAt !== null && !isFilled) { isFilled = true; emit(); } },
    isFull: (): boolean => isFilled,
    /** How long the scene still needs, at the most, from now: the rest of its first pass, the closing fill, and a margin. */
    msStillNeeded(finishMs: number, marginMs: number): number {
        if (shownAt === null) return 0;
        return Math.max(0, flowEnd - (Date.now() - shownAt)) + finishMs + marginMs;
    },
    subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
};

export type BrainWait = typeof brainWait;
