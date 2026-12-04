/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): a dead or suspended microphone
 * must never be invisible. While recording, this watches every way the sound can stop reaching us without his Stop:
 *   - the microphone's track ends (taken away, unplugged, revoked) or is muted by the system (a call, another app);
 *   - the audio context is suspended or interrupted (one resume is tried first);
 *   - the recorder's frames of sound stop arriving (the one ground truth when nothing else says anything);
 *   - the app goes to the background: sound MAY be missing for that time (Android silences a background app's microphone without
 *     telling anyone), so it is said as "may", never as certain.
 * It stops nothing and discards nothing. It says what happened, and counts the time with sound being captured, so the clock stays
 * honest. Pure of React: the recorder draws what it reports (`CaptureWarning`) and remembers it for the screen after Stop.
 */
import { logger } from '../../../../infrastructure/observability/Logger';

export type CaptureLoss = 'ended' | 'muted' | 'suspended' | 'stalled';

export interface CaptureState {
    /** Sound is not being captured right now, and why. */
    lost: CaptureLoss | null;
    /** The microphone is gone for good (its track ended): speaking more adds nothing. */
    dead: boolean;
    /** Sound was certainly missed at some point of this recording. */
    cut: boolean;
    /** The app went to the background during this recording: sound may be missing. */
    maybeCut: boolean;
}

export const NOTHING_LOST: CaptureState = { lost: null, dead: false, cut: false, maybeCut: false };

export interface CaptureSources {
    stream?: MediaStream | null;
    /** The recorder's audio context; present only where sound also arrives as frames (`frame()`), which are then watched too. */
    context?: { state: () => string | null; watch: (listener: (state: string) => void) => () => void; resume: () => Promise<void> };
}

export interface CaptureWatch {
    /** A frame of sound arrived. */
    frame: () => void;
    /** Milliseconds of this recording during which sound was being captured. */
    capturedMs: () => number;
    state: () => CaptureState;
    stop: () => void;
}

/** No frame for this long (seen on two checks in a row) = the sound has stopped reaching us. */
export const STALL_MS = 2000;
const CHECK_MS = 500;
/** A suspended context gets this long to resume before it is called a loss. */
export const RESUME_WAIT_MS = 800;
/** Which loss is named when several hold at once. */
const ORDER: readonly CaptureLoss[] = ['ended', 'muted', 'suspended', 'stalled'];

export function watchCapture(sources: CaptureSources, onChange: (state: CaptureState) => void): CaptureWatch {
    const startedAt = Date.now();
    const losses = new Set<CaptureLoss>();
    let lostSince: number | null = null;
    let lostTotal = 0;
    let dead = false;
    let cut = false;
    let maybeCut = false;
    let stopped = false;
    let lastFrameAt = startedAt;
    let lateChecks = 0;
    let resumeTimer: number | null = null;

    const state = (): CaptureState => ({ lost: ORDER.find(r => losses.has(r)) ?? null, dead, cut, maybeCut });
    const tell = () => { if (!stopped) onChange(state()); };
    const lose = (reason: CaptureLoss) => {
        if (stopped || losses.has(reason)) return;
        losses.add(reason);
        if (reason === 'ended') dead = true;
        cut = true;
        lostSince ??= Date.now();
        logger.info('voice_v2.mic.capture_lost', { reason, afterMs: Date.now() - startedAt });
        tell();
    };
    const regain = (reason: CaptureLoss) => {
        if (stopped || !losses.delete(reason)) return;
        if (losses.size === 0 && lostSince !== null) {
            lostTotal += Date.now() - lostSince;
            lostSince = null;
        }
        logger.info('voice_v2.mic.capture_back', { reason });
        tell();
    };

    // The track(s) of the microphone.
    const tracks = sources.stream?.getAudioTracks?.() ?? [];
    const trackOff: Array<() => void> = [];
    for (const track of tracks) {
        const ended = () => lose('ended');
        const muted = () => lose('muted');
        const unmuted = () => regain('muted');
        track.addEventListener?.('ended', ended);
        track.addEventListener?.('mute', muted);
        track.addEventListener?.('unmute', unmuted);
        trackOff.push(() => {
            track.removeEventListener?.('ended', ended);
            track.removeEventListener?.('mute', muted);
            track.removeEventListener?.('unmute', unmuted);
        });
    }

    // The audio context, and the frames it should keep giving.
    const context = sources.context;
    const onContext = (next: string) => {
        if (stopped) return;
        if (next === 'running') {
            if (resumeTimer !== null) { window.clearTimeout(resumeTimer); resumeTimer = null; }
            lastFrameAt = Date.now();
            regain('suspended');
        } else if (next === 'suspended' || next === 'interrupted') {
            void context?.resume();
            resumeTimer ??= window.setTimeout(() => {
                resumeTimer = null;
                const now = context?.state();
                if (now === 'suspended' || now === 'interrupted') lose('suspended');
            }, RESUME_WAIT_MS);
        }
    };
    const contextOff = context?.watch(onContext);
    const first = context?.state();
    if (first) onContext(first);
    const check = context ? window.setInterval(() => {
        if (Date.now() - lastFrameAt <= STALL_MS) { lateChecks = 0; return; }
        lateChecks += 1;
        if (lateChecks >= 2) lose('stalled');
    }, CHECK_MS) : null;

    // The app leaving the screen.
    const onVisibility = () => {
        if (stopped || typeof document === 'undefined' || !document.hidden || maybeCut) return;
        maybeCut = true;
        logger.info('voice_v2.mic.hidden_while_recording', { afterMs: Date.now() - startedAt });
        tell();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    // A track that is already gone when the watch begins.
    if (tracks.some(t => t.readyState === 'ended')) lose('ended');
    else if (tracks.some(t => t.muted === true)) lose('muted');

    return {
        frame: () => {
            lastFrameAt = Date.now();
            lateChecks = 0;
            if (losses.has('stalled')) regain('stalled');
        },
        capturedMs: () => {
            const now = Date.now();
            return Math.max(0, now - startedAt - lostTotal - (lostSince === null ? 0 : now - lostSince));
        },
        state,
        stop: () => {
            if (stopped) return;
            stopped = true;
            trackOff.forEach(off => off());
            contextOff?.();
            if (check !== null) window.clearInterval(check);
            if (resumeTimer !== null) window.clearTimeout(resumeTimer);
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        },
    };
}
