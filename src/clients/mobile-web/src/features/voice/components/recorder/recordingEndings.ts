/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair rounds 1-2 (founder 4 Dec 2026): how the LAST recording ended,
 * when it was not simply his Stop on a whole recording: the length limit ended it, or sound was missing from it. The screens
 * after Stop say it (`AfterStopNotice`), so a recording is never cut silently, and a partial one is never passed off as whole.
 * Held in memory only: a new recording, or typed words, forgets it.
 */
import { useSyncExternalStore } from 'react';
import { hapticFeedback } from '../../../../shared/utils/haptics';
import { logger } from '../../../../infrastructure/observability/Logger';

/** `certain`: sound was not captured for a while. `possible`: the app went to the background, sound may be missing. */
export type CutKind = 'certain' | 'possible';

export interface RecordingEnding { limitAt: number; cut: CutKind | null; cutAt: number }

/** A notice older than this is not about what is on the screen any more. */
export const ENDING_FRESH_MS = 10 * 60_000;

const NONE: RecordingEnding = { limitAt: 0, cut: null, cutAt: 0 };
let current: RecordingEnding = NONE;
const listeners = new Set<() => void>();
const set = (next: RecordingEnding) => { current = next; listeners.forEach(l => l()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = (): RecordingEnding => current;

export const useRecordingEnding = (): RecordingEnding => useSyncExternalStore(subscribe, read, read);

/** The limit (not he) is ending this recording. */
export const noteRecordingLimitEnded = (now: number = Date.now()): void => {
    set({ ...current, limitAt: now });
    hapticFeedback.warning();
    logger.info('voice_v2.mic.limit_stop');
};

/** Sound is missing (or may be) from the recording being handed on. */
export const noteRecordingCut = (cut: CutKind, now: number = Date.now()): void => {
    set({ ...current, cut, cutAt: now });
    logger.info('voice_v2.mic.sent_cut', { cut });
};

/** A new recording (or typed words): the last one's ending is no longer news. */
export const forgetRecordingEnding = (): void => { if (current !== NONE) set(NONE); };

/** True when the limit ended a recording within the last `withinMs`. */
export const recordingLimitJustEnded = (withinMs = 15_000, now: number = Date.now()): boolean =>
    current.limitAt > 0 && now - current.limitAt <= withinMs;

/** The missing sound of a recording handed on within the last `withinMs`, or null. */
export const recordingCutJustEnded = (withinMs = ENDING_FRESH_MS, now: number = Date.now()): CutKind | null =>
    (current.cut !== null && now - current.cutAt <= withinMs ? current.cut : null);
