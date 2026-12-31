/**
 * spec: r18-build-plan-2026-12-31 (Task W1.2; R18 pre-flight, riskiest spot 1) - `apiFetch` names the app's release in
 * `X-App-Version`, as every axios call does. Live words (`liveWordsClient`) and answer words (`answerVoice`) go through
 * it, and the server's voice notice gate (S3.1) serves a request with NO version as the old Play 1.0.17 app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../AgriSyncClient', () => ({
    agriSyncClient: { refreshSession: vi.fn().mockResolvedValue({ kind: 'refreshed' }) },
}));
vi.mock('../../storage/AuthTokenStore', () => ({
    getAuthSession: () => ({ userId: 'u-1', accessToken: 'tok-abc', expiresAtUtc: '2099-01-01T00:00:00Z' }),
}));

import { APP_VERSION } from '../../../buildInfo';
import { apiFetch } from '../apiFetch';

describe('apiFetch says the app version', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
    });

    afterEach(() => { vi.unstubAllGlobals(); });

    it('every request carries X-App-Version = the release, beside the caller\'s own headers', async () => {
        await apiFetch('/shramsafal/ai/live-words', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const headers = new Headers((fetchSpy.mock.calls[0] as [string, RequestInit])[1].headers);
        expect(headers.get('X-App-Version')).toBe(APP_VERSION);
        expect(headers.get('X-App-Version')).not.toBe('0.9.0');
        expect(headers.get('Content-Type')).toBe('application/json');
        expect(headers.get('Authorization')).toBe('Bearer tok-abc');
    });

    it('the retry after a refreshed sign-in carries it too', async () => {
        fetchSpy.mockResolvedValueOnce(new Response('', { status: 401 }));
        await apiFetch('/shramsafal/ai/answer-words', { method: 'POST' });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        for (const call of fetchSpy.mock.calls as [string, RequestInit][]) {
            expect(new Headers(call[1].headers).get('X-App-Version')).toBe(APP_VERSION);
        }
    });
});
