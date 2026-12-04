// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): a parse that stalls ends. It ends
 * as "no answer" (so his recording is kept for later), and only after a whole processing timeout without a sign of life.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROCESSING_TIMEOUT_MS, withProcessingDeadline, type DeadlineConfig } from '../processingDeadline';
import { isRetryableParseFailure } from '../keptForLater';
import { parseTextLog, parseVoiceLog } from '../../api/resources/AiResource';
import type { HttpTransport } from '../../api/transport';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A request that never answers; like axios it rejects "cancelled" once its signal is dropped. */
const stalled = (seen: DeadlineConfig[]) => (config: DeadlineConfig) => new Promise<never>((_resolve, reject) => {
    seen.push(config);
    config.signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })));
});
const outcome = <T,>(p: Promise<T>) => { const o: { error?: unknown; value?: T } = {}; void p.then(v => { o.value = v; }, e => { o.error = e; }); return o; };

describe('the processing timeout', () => {
    it('is 240 seconds: its own wait, not the 120 s inactivity one', () => {
        expect(PROCESSING_TIMEOUT_MS).toBe(240_000);
    });

    it('a stalled request is still waiting just before it, then fails as "no answer" (kept for later) and is dropped', async () => {
        const seen: DeadlineConfig[] = [];
        const o = outcome(withProcessingDeadline(stalled(seen)));
        await vi.advanceTimersByTimeAsync(PROCESSING_TIMEOUT_MS - 1);
        expect(o.error).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect((o.error as { code?: string }).code).toBe('ECONNABORTED');
        expect(isRetryableParseFailure(o.error)).toBe(true);
        expect(seen[0].signal.aborted).toBe(true);
    });

    it('an upload that still moves starts the wait again; one that stops moving does not', async () => {
        const seen: DeadlineConfig[] = [];
        const o = outcome(withProcessingDeadline(stalled(seen)));
        await vi.advanceTimersByTimeAsync(200_000);
        seen[0].onUploadProgress({ loaded: 100, total: 1000 });
        await vi.advanceTimersByTimeAsync(200_000);
        expect(o.error).toBeUndefined();
        seen[0].onUploadProgress({ loaded: 100, total: 1000 }); // the same byte again is no sign of life
        await vi.advanceTimersByTimeAsync(40_000);
        expect(o.error).toBeDefined();
    });

    it('an answer in time passes through, and nothing is left running', async () => {
        const o = outcome(withProcessingDeadline(async () => 'answer'));
        await vi.advanceTimersByTimeAsync(0);
        expect(o.value).toBe('answer');
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
        ['the recording', (t: HttpTransport) => parseVoiceLog(t, new Blob(['v'], { type: 'audio/webm' }), 'audio/webm', {}, 'farm-1')],
        ['typed words', (t: HttpTransport) => parseTextLog(t, 'दोन मजूर', {}, 'farm-1')],
    ])('bounds the real parse call for %s', async (_what, call) => {
        const post = vi.fn((_url: string, _body: unknown, config: DeadlineConfig) => new Promise(() => { void config; }));
        const o = outcome(call({ http: { post }, authHttp: {} } as unknown as HttpTransport));
        await vi.advanceTimersByTimeAsync(PROCESSING_TIMEOUT_MS);
        expect(isRetryableParseFailure(o.error)).toBe(true);
        expect(post.mock.calls[0][2].signal.aborted).toBe(true);
    });
});
