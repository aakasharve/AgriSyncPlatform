/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Founder 7 Dec 2026: the brain screen's flow plays to its end, however long that takes ("keep the original flow on animation intact
 * no matter what time it takes"). The app used to leave that screen the moment the answer came back (2 to 4 s), so he never saw the
 * dots go from each part into the brain.
 *
 * `useHeldStatus` gives the app the status it should DRAW: when an answer arrives while the brain scene is animating, it stays
 * 'processing' until the scene says it has finished and filled (`shared/utils/brainWait`). An answer is a saved record ('success',
 * 'confirming') or an 'idle' the voice hook marked with `answerArrived()` first: the check-and-save screen, and Sathi's own question.
 * A failure, a cancel or a new recording is never delayed, and nothing is held when no scene is animating (motion off, another screen,
 * tests).
 */
import { useEffect, useRef, useState } from 'react';
import type { AppStatus } from '../../types';
import { brainWait } from '../../shared/utils/brainWait';

/** The closing fill the scene plays once the answer is here. */
export const HOLD_FINISH_MS = 700;
/** ... and what is allowed on top before the app goes on regardless (a hidden tab draws no frames). */
export const HOLD_MARGIN_MS = 2000;

const isAnswer = (s: AppStatus): boolean => s === 'success' || s === 'confirming' || (s === 'idle' && brainWait.answered());
const mustHold = (was: AppStatus, now: AppStatus): boolean =>
    was === 'processing' && isAnswer(now) && brainWait.isShown() && !brainWait.isFull();

export function useHeldStatus(status: AppStatus): AppStatus {
    /** The answer being kept back; any other status that follows lets go at once. */
    const [heldAs, setHeldAs] = useState<AppStatus | null>(null);
    const previous = useRef<AppStatus>(status);
    // Read during render, so no single frame shows the result before the hold is set.
    const arriving = mustHold(previous.current, status);

    useEffect(() => {
        const was = previous.current;
        previous.current = status;
        if (mustHold(was, status)) {
            brainWait.answerArrived();
            setHeldAs(status);
            return;
        }
        setHeldAs(null);
    }, [status]);

    useEffect(() => {
        if (heldAs === null) return undefined;
        const release = () => setHeldAs(null);
        const unsubscribe = brainWait.subscribe(() => { if (brainWait.isFull() || !brainWait.isShown()) release(); });
        const hardStop = window.setTimeout(release, brainWait.msStillNeeded(HOLD_FINISH_MS, HOLD_MARGIN_MS));
        return () => { unsubscribe(); window.clearTimeout(hardStop); };
    }, [heldAs]);

    return arriving || heldAs === status ? 'processing' : status;
}
