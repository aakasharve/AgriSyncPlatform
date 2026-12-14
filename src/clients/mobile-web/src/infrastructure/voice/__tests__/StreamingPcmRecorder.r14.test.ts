// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B1) — the follow-up mic heard nothing on his phone (14 Dec, 10:10:11,
 * `answer-words` 400). The recorder made its sound engine only AFTER waiting for the microphone, outside his tap, and never woke
 * it, so on Android the engine stayed suspended and the recording was empty. These tests drive the REAL recorder on a stand-in
 * engine:
 *   - the engine is made, and woken when suspended, inside the tap: before the microphone is awaited;
 *   - no frame at all within 1 s is "the mic did not start" (`MicSilentError`), and the microphone is released;
 *   - frames that arrive carrying silence are a working mic (the "not heard" path), never a mic failure.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Nothing here is sent; the answer route's client is not under test.
vi.mock('../../api/apiFetch', () => ({ apiFetch: vi.fn() }));

import { installFakeAudioEngine, type FakeEngine } from './fakeAudioEngine';
import { MIC_FIRST_FRAME_MS, StreamingPcmRecorder } from '../StreamingPcmRecorder';
import { DEFAULT_VOICE_CONFIG } from '../types';
import { MicSilentError, startAnswerRecording } from '../../../features/logs/services/answerVoice';

let engine: FakeEngine;
const newRecorder = () => new StreamingPcmRecorder(DEFAULT_VOICE_CONFIG.streamingPcm);

type Outcome<T> = { state: 'pending' } | { state: 'resolved'; value: T } | { state: 'rejected'; error: unknown };
const watch = <T,>(promise: Promise<T>) => {
    const seen: { now: Outcome<T> } = { now: { state: 'pending' } };
    promise.then(value => { seen.now = { state: 'resolved', value }; }, error => { seen.now = { state: 'rejected', error }; });
    return seen;
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); engine?.uninstall(); });

describe('the sound engine is made and woken inside his tap', () => {
    it('engine is created before the mic is awaited and resumed when suspended', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended' });
        const recorder = newRecorder();
        const started = recorder.start();
        // Nothing has been awaited yet: this is still the tap.
        expect(engine.events).toEqual(['engine', 'resume', 'mic']);
        await started;
        expect(recorder.contextState).toBe('running');
        await recorder.stop();
    });

    it('a running engine is not asked to resume', async () => {
        engine = installFakeAudioEngine({ opensAs: 'running' });
        const recorder = newRecorder();
        const started = recorder.start();
        expect(engine.events).toEqual(['engine', 'mic']);
        await started;
        await recorder.stop();
    });

    it('an engine still suspended once the mic is open is asked again', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: false });
        const recorder = newRecorder();
        await recorder.start();
        expect(engine.contexts[0].resume).toHaveBeenCalledTimes(2);
        expect(engine.events.indexOf('resume', engine.events.indexOf('mic'))).toBeGreaterThan(-1);
        await recorder.stop();
    });

    it('a refused mic closes the engine it made, keeps the refusal by its name, and the next tap can start again', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', micRefusal: 'NotAllowedError' });
        const recorder = newRecorder();
        await expect(recorder.start()).rejects.toMatchObject({ name: 'NotAllowedError' });
        expect(engine.contexts).toHaveLength(1);
        expect(engine.contexts[0].close).toHaveBeenCalledTimes(1);
        expect(recorder.contextState).toBeNull();
        // Not "already recording": a second tap asks again.
        await expect(recorder.start()).rejects.toMatchObject({ name: 'NotAllowedError' });
        expect(engine.contexts).toHaveLength(2);
    });
});

describe('waitForFirstFrame: did any sound arrive at all', () => {
    it('the rule is one second', () => {
        expect(MIC_FIRST_FRAME_MS).toBe(1000);
    });

    it('frames that start late, inside the second, are a working mic', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: false });
        const recorder = newRecorder();
        await recorder.start();
        const first = watch(recorder.waitForFirstFrame());
        await vi.advanceTimersByTimeAsync(600);
        expect(first.now.state).toBe('pending');
        engine.contexts[0].setState('running'); // the phone lets it run, late
        await vi.advanceTimersByTimeAsync(20);
        expect(first.now).toEqual({ state: 'resolved', value: true });
        await recorder.stop();
    });

    it('stopping while it waits gives false at once, never a promise left hanging', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: false });
        const recorder = newRecorder();
        await recorder.start();
        const first = watch(recorder.waitForFirstFrame());
        await recorder.stop();
        await vi.advanceTimersByTimeAsync(0);
        expect(first.now).toEqual({ state: 'resolved', value: false });
    });

    it('a recorder that is not recording has heard nothing', async () => {
        engine = installFakeAudioEngine();
        await expect(newRecorder().waitForFirstFrame()).resolves.toBe(false);
    });
});

describe('startAnswerRecording (the follow-up mic) on the real recorder', () => {
    it('no frame within 1 s throws MicSilentError', async () => {
        engine = installFakeAudioEngine({ opensAs: 'suspended', resumeWorks: false });
        const limit = vi.fn();
        const opening = watch(startAnswerRecording(limit));
        await vi.advanceTimersByTimeAsync(MIC_FIRST_FRAME_MS - 1);
        expect(opening.now.state).toBe('pending');
        await vi.advanceTimersByTimeAsync(1);
        expect(opening.now.state).toBe('rejected');
        const error = (opening.now as { error: unknown }).error;
        expect(error).toBeInstanceOf(MicSilentError);
        expect((error as Error).name).toBe('MicSilentError');
        // The microphone and the engine are released: nothing stays open behind the face.
        expect(engine.tracks[0].stop).toHaveBeenCalled();
        expect(engine.contexts[0].close).toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(limit).not.toHaveBeenCalled();
    });

    it('Frames_arriving_with_silence_is_not_a_mic_failure', async () => {
        engine = installFakeAudioEngine({ opensAs: 'running', frames: 'silence' });
        const recorder = newRecorder();
        await recorder.start();
        await vi.advanceTimersByTimeAsync(10);
        await expect(recorder.waitForFirstFrame()).resolves.toBe(true);
        await recorder.stop();

        const opening = watch(startAnswerRecording(vi.fn()));
        await vi.advanceTimersByTimeAsync(20);
        expect(opening.now.state).toBe('resolved');
        await vi.advanceTimersByTimeAsync(500);
        const wav = await (opening.now as { value: Awaited<ReturnType<typeof startAnswerRecording>> }).value.stop();
        // Quiet sound is still sound: it is sent, and the server says whether words were in it.
        expect(wav!.size).toBeGreaterThan(44);
    });
});
