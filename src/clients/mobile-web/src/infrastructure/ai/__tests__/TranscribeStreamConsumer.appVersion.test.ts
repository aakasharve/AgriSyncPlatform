/**
 * spec: r18-build-plan-2026-12-31 (Task W1.2) - the voice stream request names the app's release in `X-App-Version`,
 * as every axios call does. The server's voice notice gate (S3.1) serves a request with NO version as the old Play
 * 1.0.17 app, so without it an R18 phone would skip the notice check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'u-1', accessToken: 'tok-abc', expiresAtUtc: '2099-01-01T00:00:00Z' }),
}));

import { APP_VERSION } from '../../../buildInfo';
import { TranscribeStreamConsumer } from '../TranscribeStreamConsumer';

describe('the voice stream request says its version', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchSpy = vi.fn().mockResolvedValue(new Response('stop', { status: 503 }));
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => { vi.unstubAllGlobals(); });

    it('stream request carries X-App-Version', async () => {
        const events = [];
        for await (const event of new TranscribeStreamConsumer().consume(
            new Blob(['x'], { type: 'audio/webm' }), 'mr-IN', 'codemix', undefined, new AbortController().signal)) {
            events.push(event);
        }

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(url).toContain('/shramsafal/ai/transcribe-stream');
        const headers = new Headers(init.headers);
        expect(headers.get('X-App-Version')).toBe(APP_VERSION);
        expect(headers.get('X-App-Version')).not.toBe('0.9.0');
        expect(headers.get('Authorization')).toBe('Bearer tok-abc');
        expect(events[0]).toMatchObject({ type: 'error', code: 'http_error' });
    });
});
