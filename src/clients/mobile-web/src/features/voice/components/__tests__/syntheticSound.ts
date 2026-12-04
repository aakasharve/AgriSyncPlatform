/**
 * Test sound for the nothing-heard tests: deterministic, 16 kHz mono, levels given as RMS (full scale = 1).
 * Noise is what a quiet room gives; "speech" is a voiced tone in syllables with short gaps, as talk is.
 */
export const RATE = 16000;

/** Pseudo-random noise of the given RMS (uniform noise: peak = rms * sqrt(3)). */
export function noise(seconds: number, rms: number, seed = 1): Float32Array {
    const out = new Float32Array(Math.round(seconds * RATE));
    let s = seed;
    const peak = rms * Math.sqrt(3);
    for (let i = 0; i < out.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        out[i] = ((s / 0xffffffff) * 2 - 1) * peak;
    }
    return out;
}

/** Syllables (200 ms of a 180 Hz tone at the given RMS, 120 ms gap) over a background of noise. */
export function speech(seconds: number, rms: number, background = 0.0004): Float32Array {
    const out = noise(seconds, background, 7);
    const on = Math.round(0.2 * RATE);
    const period = Math.round(0.32 * RATE);
    const peak = rms * Math.SQRT2;
    for (let i = 0; i < out.length; i++) {
        if (i % period < on) out[i] += Math.sin((2 * Math.PI * 180 * i) / RATE) * peak;
    }
    return out;
}

export function join(...parts: Float32Array[]): Float32Array {
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}
