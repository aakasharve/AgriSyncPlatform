/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (founder test, 4 Dec 2026): after a long silence the speech-to-text came back with a sentence the farmer never
 * said. Speech-to-text given silence can invent words, so the phone measures its own sound before sending it:
 * was anything heard at all, and are there long dead stretches in it?
 *
 * This is NOT a speech detector: it measures loudness, 20 ms at a time, and every doubt counts as sound. Steady loud
 * noise (wind, a pump, a tractor) therefore counts as sound and is sent. Nothing here changes a recording: it reads the
 * samples and, for `withoutLongSilences`, returns a COPY.
 *
 * The levels (RMS of 20 ms, full scale = 1), set low on purpose so that soft or distant talk is never called silence:
 *   - CLEAR_SOUND_RMS 0.006 (-44 dBFS) counts whatever the background. 8 dB under the older trimmer's 0.015, which
 *     cut soft talk.
 *   - FAINT_SOUND_RMS 0.0015 (-56.5 dBFS) counts when it also stands ABOVE_BACKGROUND (1.6 x, +4 dB) over the
 *     recording's own background (its 10th percentile). 6.5 dB under the level the server itself calls a pause (-50 dBFS).
 *   - Something was heard when 160 ms of such sound falls within any one second: shorter than the shortest word
 *     ("हो"), longer than a tap or a click.
 * These are chosen, not measured on farmers' phones: they need a check with real recordings.
 */
const FRAME_MS = 20;
export const CLEAR_SOUND_RMS = 0.006;
export const FAINT_SOUND_RMS = 0.0015;
export const ABOVE_BACKGROUND = 1.6;
const BACKGROUND_PERCENTILE = 0.1;
const HEARD_MS = 160;
const HEARD_WINDOW_MS = 1000;

/** A stretch with no sound at least this long is dead air (a pause for thought is far shorter). */
export const LONG_SILENCE_MS = 8000;
/** What stays of a dead stretch on the side of any sound, so no word's quiet start or end is touched. */
export const KEPT_ROOM_MS = 1500;
/** A moment is alive when this much sound lies within half a second either side of it: one click does not keep silence. */
const NEAR_MS = 500;
const NEAR_SOUND_MS = 60;

interface Frames {
    /** 1 = this 20 ms holds sound. */
    sound: Uint8Array;
    /** Samples in a frame. */
    size: number;
}

function soundFrames(pcm: Float32Array, sampleRate: number): Frames {
    const size = Math.max(1, Math.round((sampleRate * FRAME_MS) / 1000));
    const count = Math.ceil(pcm.length / size);
    const rms = new Float32Array(count);
    for (let f = 0; f < count; f++) {
        const from = f * size;
        const to = Math.min(pcm.length, from + size);
        let sum = 0;
        for (let i = from; i < to; i++) sum += pcm[i] * pcm[i];
        rms[f] = Math.sqrt(sum / (to - from));
    }
    const background = count > 0 ? rms.slice().sort()[Math.floor((count - 1) * BACKGROUND_PERCENTILE)] : 0;
    const sound = new Uint8Array(count);
    for (let f = 0; f < count; f++) {
        sound[f] = rms[f] >= CLEAR_SOUND_RMS || (rms[f] >= FAINT_SOUND_RMS && rms[f] >= background * ABOVE_BACKGROUND) ? 1 : 0;
    }
    return { sound, size };
}

const framesIn = (ms: number): number => Math.round(ms / FRAME_MS);

/** Sound frames before each position, so any stretch is counted in one subtraction. */
function runningCount(sound: Uint8Array): Uint32Array {
    const total = new Uint32Array(sound.length + 1);
    for (let f = 0; f < sound.length; f++) total[f + 1] = total[f] + sound[f];
    return total;
}

/** Was anything heard in these samples? */
export function wasAnythingHeard(pcm: Float32Array, sampleRate: number): boolean {
    const { sound } = soundFrames(pcm, sampleRate);
    const total = runningCount(sound);
    const window = framesIn(HEARD_WINDOW_MS);
    const need = framesIn(HEARD_MS);
    for (let f = 1; f <= sound.length; f++) {
        if (total[f] - total[Math.max(0, f - window)] >= need) return true;
    }
    return false;
}

/**
 * A copy of the samples with each long dead stretch (LONG_SILENCE_MS or more) cut down to the room beside the sound
 * around it; null when there is no such stretch (or no sound at all): then the recording goes as it is.
 */
export function withoutLongSilences(pcm: Float32Array, sampleRate: number): Float32Array | null {
    const { sound, size } = soundFrames(pcm, sampleRate);
    const count = sound.length;
    const total = runningCount(sound);
    const near = framesIn(NEAR_MS);
    const needNear = framesIn(NEAR_SOUND_MS);
    const alive = (f: number) => total[Math.min(count, f + near + 1)] - total[Math.max(0, f - near)] >= needNear;
    const room = framesIn(KEPT_ROOM_MS);

    const kept: Float32Array[] = [];
    let keepFrom = 0;
    let deadFrom = -1;
    let anyAlive = false;
    let cut = false;
    for (let f = 0; f <= count; f++) {
        const isAlive = f < count && alive(f);
        if (isAlive) anyAlive = true;
        if (f < count && !isAlive) {
            if (deadFrom < 0) deadFrom = f;
            continue;
        }
        if (deadFrom >= 0 && f - deadFrom >= framesIn(LONG_SILENCE_MS)) {
            const from = deadFrom === 0 ? 0 : deadFrom + room;
            const to = f === count ? count : f - room;
            kept.push(pcm.subarray(keepFrom * size, from * size));
            keepFrom = to;
            cut = true;
        }
        deadFrom = -1;
    }
    if (!cut || !anyAlive) return null;
    kept.push(pcm.subarray(Math.min(pcm.length, keepFrom * size)));
    const out = new Float32Array(kept.reduce((n, part) => n + part.length, 0));
    let at = 0;
    for (const part of kept) { out.set(part, at); at += part.length; }
    return out;
}
