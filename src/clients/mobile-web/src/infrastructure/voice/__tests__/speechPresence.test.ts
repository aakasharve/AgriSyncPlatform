/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (4 Dec 2026) — the phone's measure of its own sound: was anything heard, and where are the long dead stretches.
 * The error that must not happen is soft talk called silence; every doubt counts as sound.
 */
import { describe, expect, it } from 'vitest';
import { join, noise, RATE, speech } from '../../../features/voice/components/__tests__/syntheticSound';
import { wasAnythingHeard, withoutLongSilences } from '../speechPresence';

const seconds = (pcm: Float32Array | null) => (pcm ? pcm.length / RATE : null);

describe('was anything heard', () => {
    it.each([
        ['digital silence (a muted or taken microphone)', new Float32Array(RATE * 30)],
        ['a quiet room', noise(30, 0.0004)],
        ['a steady hum below a pause in loudness', noise(30, 0.0025)],
        ['a quiet room with a few clicks and a tap', join(noise(5, 0.0004), noise(0.04, 0.2), noise(5, 0.0004), noise(0.06, 0.1), noise(5, 0.0004))],
        ['nothing at all', new Float32Array(0)],
    ])('%s: nothing', (_name, pcm) => {
        expect(wasAnythingHeard(pcm, RATE)).toBe(false);
    });

    it.each([
        ['ordinary talk', speech(4, 0.05)],
        ['soft talk (-48 dB)', speech(4, 0.004)],
        ['faint, distant talk in a quiet place (-53 dB)', speech(4, 0.0022, 0.0003)],
        ['soft talk over a steady hum', speech(4, 0.0055, 0.0025)],
        ['one short word in half a minute of silence', join(noise(20, 0.0004), speech(0.35, 0.02), noise(10, 0.0004))],
        ['talk that never pauses', noise(10, 0.05)],
        ['loud steady noise (counted as sound: the phone cannot tell it from talk)', noise(30, 0.02)],
    ])('%s: heard', (_name, pcm) => {
        expect(wasAnythingHeard(pcm, RATE)).toBe(true);
    });

    it('works at a phone\'s own sample rate too', () => {
        const at48k = new Float32Array(48000 * 2);
        for (let i = 0; i < at48k.length; i++) at48k[i] = Math.sin((2 * Math.PI * 180 * i) / 48000) * 0.01;
        expect(wasAnythingHeard(at48k, 48000)).toBe(true);
        expect(wasAnythingHeard(new Float32Array(48000 * 2), 48000)).toBe(false);
    });
});

describe('long dead stretches', () => {
    it('a silent tail of minutes is cut down to a little room after the last sound', () => {
        expect(seconds(withoutLongSilences(join(speech(10, 0.05), noise(180, 0.0004)), RATE))).toBeCloseTo(12, 0);
    });

    it('a silent start and a silent middle are cut the same way; the talk on both sides stays whole', () => {
        const out = withoutLongSilences(join(noise(30, 0.0004), speech(6, 0.05), noise(40, 0.0004), speech(6, 0.05)), RATE);
        expect(seconds(out)).toBeGreaterThanOrEqual(17.5); // 12 s of talk with at least 1.5 s of room beside each side of it
        expect(seconds(out)).toBeLessThan(20);
    });

    it('every sample of the talk, and the room beside it, is in the copy unchanged', () => {
        const talk = speech(3, 0.05);
        const out = withoutLongSilences(join(noise(20, 0.0004), talk, noise(20, 0.0004)), RATE)!;
        const at = out.indexOf(talk[100]) - 100;
        expect(at).toBeGreaterThanOrEqual(RATE * 1.5);
        expect(Array.from(out.subarray(at, at + 2000))).toEqual(Array.from(talk.subarray(0, 2000)));
        expect(out.length - at - talk.length).toBeGreaterThanOrEqual(RATE * 1.5);
    });

    it('soft talk is never taken for a dead stretch', () => {
        expect(withoutLongSilences(join(speech(5, 0.05), speech(30, 0.0025), speech(5, 0.05)), RATE)).toBeNull();
    });

    it.each([
        ['pauses for thought (under eight seconds)', join(speech(5, 0.05), noise(7, 0.0004), speech(5, 0.05), noise(7, 0.0004))],
        ['talk throughout', speech(30, 0.05)],
        ['no sound at all (not sent, so nothing to shorten)', noise(30, 0.0004)],
    ])('%s: left as recorded', (_name, pcm) => {
        expect(withoutLongSilences(pcm, RATE)).toBeNull();
    });

    it('a single click in a long silence does not keep the silence', () => {
        const out = withoutLongSilences(join(speech(5, 0.05), noise(60, 0.0004), noise(0.03, 0.2), noise(60, 0.0004)), RATE);
        expect(seconds(out)).toBeLessThan(8);
    });

    it('the samples given are not changed', () => {
        const pcm = join(speech(5, 0.05), noise(30, 0.0004));
        const before = pcm.slice();
        withoutLongSilences(pcm, RATE);
        expect(Buffer.from(pcm.buffer).equals(Buffer.from(before.buffer))).toBe(true);
    });
});
