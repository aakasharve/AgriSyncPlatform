/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): a parse request that stalls (the
 * line dies without saying so, the server never answers) kept the waiting screen for ever: no timeout was set anywhere.
 *
 * THE PROCESSING TIMEOUT. It is its own thing: not the inactivity wait (`features/voice/voiceTimeouts`, which waits for HIM) and not
 * the recording length limit. It bounds one parse request WITHOUT A SIGN OF LIFE: every further byte of the upload starts it again,
 * so a slow line that still moves is never cut. Chosen from the server's own limits (production settings): one speech piece 45 s,
 * the sorting call 60 s, the one-call fallback 120 s — 225 s in the worst order, and a little for the line. The longest recording
 * the phone allows (10 minutes) was measured at 28 s from end to end.
 *
 * When it runs out the request fails as "no answer" (an axios-shaped error), which `isRetryableParseFailure` already knows: his
 * recording is kept on the phone to be understood later (`ONLINE_KEPT_MESSAGE`), the screen says so, and he can leave. Then the
 * request is dropped. It never touches his sound.
 */
import { AxiosError } from 'axios';
import { logger } from '../observability/Logger';

export const PROCESSING_TIMEOUT_MS = 240_000;

/** What the request is sent with, so the deadline can drop it and hear it move. */
export interface DeadlineConfig {
    signal: AbortSignal;
    onUploadProgress: (progress: { loaded?: number; total?: number }) => void;
}

export async function withProcessingDeadline<T>(send: (config: DeadlineConfig) => Promise<T>, timeoutMs: number = PROCESSING_TIMEOUT_MS): Promise<T> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expire: (error: Error) => void = () => undefined;
    const expired = new Promise<never>((_resolve, reject) => { expire = reject; });
    const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            logger.warn('voice.processing_timeout', { afterMs: timeoutMs });
            // First the answer ("no answer", kept for later), then the request is dropped (its own "cancelled" comes too late to count).
            expire(new AxiosError('The voice request had no answer in time.', 'ECONNABORTED'));
            abort.abort();
        }, timeoutMs);
    };
    let uploaded = 0;
    const onUploadProgress = (progress: { loaded?: number; total?: number }) => {
        if ((progress.loaded ?? 0) <= uploaded) return;
        uploaded = progress.loaded ?? 0;
        arm();
    };
    arm();
    try {
        return await Promise.race([send({ signal: abort.signal, onUploadProgress }), expired]);
    } finally {
        clearTimeout(timer);
    }
}
