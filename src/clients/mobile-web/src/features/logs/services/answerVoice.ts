/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — the short recording behind "speak your
 * answer" on Sathi's question, in the browser and in the app alike: he taps to start and taps to stop; the sound goes to
 * `POST /shramsafal/ai/answer-words`, which hears it and keeps nothing. It stops by itself only at the most that route will hear
 * (the 4 Dec rule: the mic never stops on a pause). Sending never throws.
 */
import { apiFetch } from '../../../infrastructure/api/apiFetch';
import { StreamingPcmRecorder } from '../../../infrastructure/voice/StreamingPcmRecorder';
import { DEFAULT_VOICE_CONFIG } from '../../../infrastructure/voice/types';
import { wav16Of } from '../../voice/liveWords/wav16';

/** A little under the route's 12 seconds, so the piece sent is never over it. */
export const ANSWER_MAX_MS = 11_500;
const ROUTE_MAX_SECONDS = 12;
const SEND_LIMIT_MS = 15_000;

/** False where the phone cannot record at all: no mic button is drawn there (P5). */
export const canRecordAnswer = (): boolean => StreamingPcmRecorder.isSupported();

export interface AnswerRecording {
    /** The sound as the route takes it; null when already stopped. The microphone is released. */
    stop(): Promise<Blob | null>;
}

/**
 * R14 B1 (14 Dec 2026): the microphone opened, but not one frame of sound came within the first second, so the sound engine never
 * started. Said as "the mic did not start" (`notHeard why:'mic'`), never as "could not send": an empty recording is not sent.
 * A quiet room is not this: its frames arrive, carrying silence.
 */
export class MicSilentError extends Error {
    constructor() {
        super('The microphone gave no sound within the first second.');
        this.name = 'MicSilentError';
    }
}

/**
 * Opens the microphone (throws when it cannot, and `MicSilentError` when it opened but no sound came). Call it straight from the
 * tap: the recorder makes and wakes its sound engine before anything is awaited. `onLimit` is told when the most the route hears
 * is reached.
 */
export async function startAnswerRecording(onLimit: () => void): Promise<AnswerRecording> {
    const recorder = new StreamingPcmRecorder(DEFAULT_VOICE_CONFIG.streamingPcm);
    try {
        await recorder.start();
        if (!(await recorder.waitForFirstFrame())) throw new MicSilentError();
    } catch (error) {
        await recorder.stop().catch(() => undefined); // a start that failed half way must not leave the microphone open
        throw error;
    }
    let live = true;
    const timer = setTimeout(onLimit, ANSWER_MAX_MS);
    return {
        async stop() {
            if (!live) return null;
            live = false;
            clearTimeout(timer);
            const { pcm, sampleRate } = await recorder.stop();
            return wav16Of(pcm.subarray(0, Math.floor(sampleRate * ROUTE_MAX_SECONDS)), sampleRate);
        },
    };
}

export type AnswerWords = { kind: 'words'; text: string } | { kind: 'failed' };

export async function sendAnswerWords(wav: Blob, farmId: string): Promise<AnswerWords> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), SEND_LIMIT_MS);
    try {
        const form = new FormData();
        form.append('farm_id', farmId);
        form.append('seq', '1');
        form.append('language_hint', 'mr-IN');
        form.append('audio', wav, 'answer.wav');
        const response = await apiFetch('/shramsafal/ai/answer-words', { method: 'POST', body: form, signal: timeout.signal });
        if (!response.ok) return { kind: 'failed' };
        const body = (await response.json()) as { text?: unknown };
        return { kind: 'words', text: typeof body.text === 'string' ? body.text.trim() : '' };
    } catch {
        return { kind: 'failed' };
    } finally {
        clearTimeout(timer);
    }
}
