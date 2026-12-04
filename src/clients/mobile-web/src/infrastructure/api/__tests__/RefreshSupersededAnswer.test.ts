// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * The app is now usable while the boot refresh is still on its way, so a farmer can sign out, or someone can
 * sign in, before it lands. An answer about a session that is gone must change nothing: it may neither bring
 * a signed-out farmer back nor sign a new one out.
 *
 * REAL AuthTokenStore / PendingLogoutStore; only the HTTP edge is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let native = false;
const setNative = vi.fn(async () => undefined);
vi.mock('../../storage/RefreshSessionStore', () => ({
    isNativeSecureRefreshEnabled: () => native,
    getNativeRefreshSession: vi.fn(async () => ({ refreshToken: 'old-refresh', deviceId: 'd', expiresAtUtc: '2099-01-01T00:00:00Z' })),
    setNativeRefreshSession: (...a: unknown[]) => setNative(...(a as [])),
    clearNativeRefreshSession: vi.fn(async () => undefined),
    stashPendingRevoke: vi.fn(async () => undefined),
    getPendingRevoke: vi.fn(async () => null),
    clearPendingRevoke: vi.fn(async () => undefined),
}));
vi.mock('../../storage/endFarmerSession', () => ({
    endFarmerSessionLocally: vi.fn(), notifyFarmerSessionEnded: vi.fn(), onFarmerSessionEnded: vi.fn(() => () => undefined),
}));

import { agriSyncClient } from '../AgriSyncClient';
import { clearAuthSession, getAuthSession, getSessionUserId, setAuthSession } from '../../storage/AuthTokenStore';
import { clearPendingLogout, hasPendingLogout, markPendingLogout } from '../../storage/PendingLogoutStore';

const granted = (userId: string, token: string) => ({
    data: { userId, accessToken: token, expiresAtUtc: '2099-01-01T00:00:00Z', refreshToken: `rotated-${token}` },
});
const refused = () => Object.assign(new Error('401'), { isAxiosError: true, response: { status: 401, data: {} } });

interface Deferred { resolve: (v: unknown) => void; reject: (e: unknown) => void }
let sent: Array<{ url: string; body: unknown } & Deferred>;
const logouts = () => sent.filter(s => s.url === '/user/auth/logout');
const refreshes = () => sent.filter(s => s.url === '/user/auth/refresh');
const tick = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
    window.localStorage.clear();
    clearAuthSession();
    clearPendingLogout();
    native = false;
    setNative.mockClear();
    sent = [];
    vi.spyOn(agriSyncClient.authHttp, 'post').mockImplementation(((url: string, body?: unknown) =>
        new Promise((resolve, reject) => { sent.push({ url, body, resolve, reject }); })) as never);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a refresh answer that lands after the session changed', () => {
    it('signed out meanwhile: the granted session is not stored, and the revoke is owed again', async () => {
        setAuthSession({ userId: 'u-A', accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z' });
        const pending = agriSyncClient.refreshSession();
        await tick();
        markPendingLogout();
        clearAuthSession();

        refreshes()[0].resolve(granted('u-A', 'late'));
        await expect(pending).resolves.toEqual({ kind: 'unreachable' });

        expect(getAuthSession()).toBeNull();
        expect(getSessionUserId()).toBeNull();
        expect(hasPendingLogout()).toBe(true);
        await tick();
        expect(logouts()).toHaveLength(1);
    });

    it('signed out and the revoke already done: a late grant still gets revoked', async () => {
        setAuthSession({ userId: 'u-A', accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z' });
        const pending = agriSyncClient.refreshSession();
        await tick();
        clearAuthSession();
        clearPendingLogout();

        refreshes()[0].resolve(granted('u-A', 'late'));
        await pending;
        await tick();
        expect(getAuthSession()).toBeNull();
        expect(logouts()).toHaveLength(1);
    });

    it('someone else signed in meanwhile: neither the old grant nor the old refusal touches the new session', async () => {
        for (const answer of ['grant', 'refusal'] as const) {
            sent = [];
            clearAuthSession();
            const pending = agriSyncClient.refreshSession();
            await tick();
            setAuthSession({ userId: 'u-B', accessToken: 'b', expiresAtUtc: '2099-01-01T00:00:00Z' });

            if (answer === 'grant') refreshes()[0].resolve(granted('u-A', 'late'));
            else refreshes()[0].reject(refused());

            await expect(pending).resolves.toEqual({ kind: 'unreachable' });
            expect(getAuthSession()).toMatchObject({ userId: 'u-B', accessToken: 'b' });
        }
    });

    it('a new refresh after a sign-in is not joined onto the stale one still hanging', async () => {
        const stale = agriSyncClient.refreshSession();
        await tick();
        setAuthSession({ userId: 'u-B', accessToken: 'b', expiresAtUtc: '2099-01-01T00:00:00Z' });
        const fresh = agriSyncClient.refreshSession();
        await tick();
        expect(fresh).not.toBe(stale);
        expect(refreshes()).toHaveLength(2);

        refreshes()[0].resolve(granted('u-A', 'late'));
        await stale;
        // The stale one finishing does not release the newer request's single-flight slot.
        void agriSyncClient.refreshSession();
        await tick();
        expect(refreshes()).toHaveLength(2);
        refreshes()[1].resolve(granted('u-B', 'b2'));
        await expect(fresh).resolves.toMatchObject({ kind: 'refreshed' });
    });

    it('nothing changed meanwhile: a late grant is stored and a late refusal signs out, as before', async () => {
        setAuthSession({ userId: 'u-A', accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z' });
        const first = agriSyncClient.refreshSession();
        await tick();
        refreshes()[0].resolve(granted('u-A', 'a2'));
        await expect(first).resolves.toMatchObject({ kind: 'refreshed' });
        expect(getAuthSession()?.accessToken).toBe('a2');

        const second = agriSyncClient.refreshSession();
        await tick();
        refreshes()[1].reject(refused());
        await expect(second).resolves.toEqual({ kind: 'rejected' });
        expect(getSessionUserId()).toBeNull();
    });

    it('Android: a grant that lands after sign-out is never written to the Keystore, and its rotated token is revoked', async () => {
        native = true;
        setAuthSession({ userId: 'u-A', accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z' });
        const pending = agriSyncClient.refreshSession();
        await tick();
        markPendingLogout();
        clearAuthSession();

        refreshes()[0].resolve(granted('u-A', 'late'));
        await expect(pending).resolves.toEqual({ kind: 'unreachable' });
        expect(setNative).not.toHaveBeenCalled();
        expect(logouts().map(l => l.body)).toEqual([{ refreshToken: 'rotated-late' }]);
        expect(getAuthSession()).toBeNull();
    });
});
