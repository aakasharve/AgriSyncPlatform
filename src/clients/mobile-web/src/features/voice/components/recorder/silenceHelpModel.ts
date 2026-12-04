/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (Task 2, amendments Verifier 1 / H1) — when to help him while the mic is open.
 *
 * The ONLY speech signal while recording is the open microphone's level (`useMicLevel`, 0..1 every ~90 ms, `undefined`
 * when the phone cannot measure it). There are no live transcript words during recording. So: no level, no hints
 * (P5 — a hint that says "I hear silence" when the phone cannot hear at all would be a fabricated reading).
 * Pure: no timers, no React; `RecorderFace` steps it.
 *
 * Founder 4 Dec 2026 (test-build repair 03): this model only chooses HINTS. Nothing here, and nothing driven by it, ever
 * stops or discards a recording: silence and pauses are his, and only his Stop (or cancel) ends it. It supersedes the 3 s
 * quiet stop (part 03, A2, 28 Nov) and the silent discard of an auto-started recording (amendment H1).
 */

/** useMicLevel's GAIN 3.2 lifts normal speech well above this (tune at Gate 2). */
export const SPEECH_LEVEL = 0.12;
/** This long above SPEECH_LEVEL = he is speaking (a cough or a tap is shorter). */
export const SPEECH_MIN_MS = 300;
/** Before he speaks: one example at 4 s, three prompts at 9 s, the stop note at 16 s. */
export const COACH_MS = [4000, 9000, 16000] as const;
/** After speech, this much quiet asks "finished? press the red button". */
export const QUIET_DONE_MS = 5000;
/** A long talk is asked once at this point, even while he is talking. */
export const LONG_TALK_MS = 60000;
/** How long that one long-talk ask stays. */
export const LONG_TALK_SHOW_MS = 6000;
/** A level stuck at exactly 0 this long from the start = the phone is not really measuring: no hint claims silence. */
export const ZERO_UNMEASURABLE_MS = 3000;

export type SilenceStage = 'none' | 'coachOne' | 'coachPrompts' | 'stopNote' | 'doneAsk';

export interface SilenceState {
    startedAt: number;
    /** A real level has been read at least once. */
    measured: boolean;
    /** A level above exactly 0 has been read (a level stuck at 0 is not a measurement). */
    heardSound: boolean;
    /** Since when the level has stayed above SPEECH_LEVEL; null when below. */
    aboveSince: number | null;
    spoke: boolean;
    lastSpeechAt: number | null;
}

export function silenceStart(now: number): SilenceState {
    return { startedAt: now, measured: false, heardSound: false, aboveSince: null, spoke: false, lastSpeechAt: null };
}

/** One meter reading. `undefined` changes nothing (the first ~90 ms are always undefined: never latch on them). */
export function silenceStep(s: SilenceState, level: number | undefined, now: number): SilenceState {
    if (level === undefined || Number.isNaN(level)) return s;
    const heardSound = s.heardSound || level > 0;
    if (level < SPEECH_LEVEL) {
        if (s.measured && s.aboveSince === null && s.heardSound === heardSound) return s;
        return { ...s, measured: true, heardSound, aboveSince: null };
    }
    const aboveSince = s.aboveSince ?? now;
    const speaking = now - aboveSince >= SPEECH_MIN_MS;
    return {
        ...s, measured: true, heardSound, aboveSince,
        spoke: s.spoke || speaking,
        lastSpeechAt: speaking ? now : s.lastSpeechAt,
    };
}

export function silenceStage(s: SilenceState, now: number): SilenceStage {
    if (!s.measured || (!s.heardSound && now - s.startedAt >= ZERO_UNMEASURABLE_MS)) return 'none';
    const elapsed = now - s.startedAt;
    if (!s.spoke) {
        if (elapsed >= COACH_MS[2]) return 'stopNote';
        if (elapsed >= COACH_MS[1]) return 'coachPrompts';
        if (elapsed >= COACH_MS[0]) return 'coachOne';
        return 'none';
    }
    if (elapsed >= LONG_TALK_MS && elapsed < LONG_TALK_MS + LONG_TALK_SHOW_MS) return 'doneAsk';
    const speakingNow = s.aboveSince !== null && now - s.aboveSince >= SPEECH_MIN_MS;
    if (!speakingNow && s.lastSpeechAt !== null && now - s.lastSpeechAt >= QUIET_DONE_MS) return 'doneAsk';
    return 'none';
}
