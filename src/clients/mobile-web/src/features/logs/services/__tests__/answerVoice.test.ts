// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026) — the short recording of a spoken answer: he stops it; it
 * stops by itself only at the most the server will hear.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), apiFetch: vi.fn() }));
vi.mock('../../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    // R14 B1: the first frame of sound has come (the no-sound case runs on the real recorder in StreamingPcmRecorder.r14.test.ts).
    StreamingPcmRecorder: class { static isSupported() { return true; } start = h.start; stop = h.stop; waitForFirstFrame = async () => true; },
}));
vi.mock('../../../../infrastructure/api/apiFetch', () => ({ apiFetch: h.apiFetch }));

import { ANSWER_MAX_MS, sendAnswerWords, startAnswerRecording } from '../answerVoice';

beforeEach(() => {
    vi.useFakeTimers();
    h.start.mockReset().mockResolvedValue(undefined);
    h.stop.mockReset().mockResolvedValue({ pcm: new Float32Array(16000 * 13), sampleRate: 16000, durationMs: 13000 });
    h.apiFetch.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('startAnswerRecording', () => {
    it('says when the most the server hears is reached, and never before', async () => {
        const limit = vi.fn();
        await startAnswerRecording(limit);
        expect(ANSWER_MAX_MS).toBeLessThanOrEqual(12_000);
        vi.advanceTimersByTime(ANSWER_MAX_MS - 1);
        expect(limit).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(limit).toHaveBeenCalledTimes(1);
    });

    it('stop gives a WAV no longer than 12 seconds, once; the limit is then not said', async () => {
        const limit = vi.fn();
        const recording = await startAnswerRecording(limit);
        const wav = await recording.stop();
        expect(wav!.size).toBeLessThanOrEqual(44 + 16000 * 2 * 12);
        expect(await recording.stop()).toBeNull();
        expect(h.stop).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(ANSWER_MAX_MS * 2);
        expect(limit).not.toHaveBeenCalled();
    });
});

describe('sendAnswerWords', () => {
    const wav = new Blob([new Uint8Array(46)], { type: 'audio/wav' });

    it('asks the answer route and gives back the words', async () => {
        h.apiFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ text: '  भुरीसाठी  ' }) });
        expect(await sendAnswerWords(wav, 'farm-1')).toEqual({ kind: 'words', text: 'भुरीसाठी' });
        expect(h.apiFetch.mock.calls[0][0]).toBe('/shramsafal/ai/answer-words');
    });

    it('a refusal or no network is "failed", never a throw', async () => {
        h.apiFetch.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });
        expect(await sendAnswerWords(wav, 'farm-1')).toEqual({ kind: 'failed' });
        h.apiFetch.mockRejectedValueOnce(new Error('offline'));
        expect(await sendAnswerWords(wav, 'farm-1')).toEqual({ kind: 'failed' });
    });
});
