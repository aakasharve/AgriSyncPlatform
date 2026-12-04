// @vitest-environment jsdom
/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01).
 *
 * THE FAULT: on a connection that accepts the boot refresh and never answers it, the app waited on that one
 * request with no bound, so an already signed-in farmer sat on a white screen for as long as it hung.
 *
 * Uses the REAL AuthTokenStore + localStorage; only the network edge is faked.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RefreshOutcome } from '../../../infrastructure/api/transport';

vi.mock('../../../infrastructure/api/AgriSyncClient', () => {
    const spy = vi.fn();
    return {
        agriSyncClient: {
            get refreshSession() { return spy; },
            login: vi.fn(),
            register: vi.fn(),
            beginLogout: vi.fn(() => Promise.resolve()),
            completePendingLogout: vi.fn(() => Promise.resolve('none')),
            _spy: spy,
        },
    };
});
vi.mock('../../../infrastructure/storage/endFarmerSession', () => ({
    endFarmerSessionLocally: vi.fn(), notifyFarmerSessionEnded: vi.fn(), onFarmerSessionEnded: vi.fn(() => () => undefined),
}));
vi.mock('../../../infrastructure/security/tenantDekClient', () => ({ clearCachedDek: vi.fn() }));
vi.mock('../../../infrastructure/storage/RememberDeviceStore', () => ({
    getRememberDevice: vi.fn(() => false), setRememberDevice: vi.fn(), clearRememberDevice: vi.fn(),
}));
vi.mock('../../../infrastructure/storage/RefreshSessionStore', () => ({
    clearNativeRefreshSession: vi.fn(() => Promise.resolve()),
}));

import { AuthProvider, useAuth, BOOT_ANSWER_GRACE_MS, BOOT_ANSWER_LIMIT_MS } from '../AuthProvider';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { clearAuthSession, setAuthSession } from '../../../infrastructure/storage/AuthTokenStore';

const KEY = 'agrisync_auth_session_v1';
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const spy = () => (agriSyncClient as unknown as { _spy: ReturnType<typeof vi.fn> })._spy;

function coldStartWithMarker(userId = 'u-field'): void {
    clearAuthSession();
    window.localStorage.setItem(KEY, JSON.stringify({ userId, expiresAtUtc: iso(-3 * 60 * 60 * 1000) }));
}

/** A refresh that is sent and never answered, until the test answers it. */
function hangingRefresh(): (outcome: () => RefreshOutcome) => Promise<void> {
    let resolve!: (o: RefreshOutcome) => void;
    const pending = new Promise<RefreshOutcome>(r => { resolve = r; });
    spy().mockReturnValue(pending);
    return async (outcome) => { await act(async () => { resolve(outcome()); await pending; }); };
}

function Probe(): React.ReactElement {
    const a = useAuth();
    return (
        <div>
            <span data-testid="status">{a.authStatus}</span>
            <span data-testid="token">{a.session ? (a.session.accessToken || '<empty>') : '<none>'}</span>
        </div>
    );
}
const status = () => screen.getByTestId('status').textContent;
const token = () => screen.getByTestId('token').textContent;
const pass = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

function setOnline(value: boolean): void {
    Object.defineProperty(window.navigator, 'onLine', { value, configurable: true });
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.clearAllMocks();
    window.localStorage.clear();
    clearAuthSession();
    spy().mockReset();
    setOnline(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); setOnline(true); });

describe('the start never waits on the boot refresh without a bound', () => {
    it('a signed-in farmer whose refresh hangs gets the app on the offline presence session after the short wait', async () => {
        coldStartWithMarker();
        hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);

        await pass(BOOT_ANSWER_GRACE_MS - 1);
        expect(status()).toBe('checking');
        await pass(1);
        expect(status()).toBe('authenticated');
        expect(token()).toBe('<empty>');
        expect(window.localStorage.getItem(KEY)).not.toBeNull();
    });

    it('the short wait ends under the 2.2 s brand splash', () => {
        expect(BOOT_ANSWER_GRACE_MS).toBeLessThan(2_200);
    });

    it('a phone that reports no network waits for nothing', async () => {
        setOnline(false);
        coldStartWithMarker();
        hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);
        await pass(0);
        expect(status()).toBe('authenticated');
        expect(token()).toBe('<empty>');
    });

    it('with no sign-in on the phone a hanging refresh ends at the sign-in screen, not on a wait without end', async () => {
        hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);
        await pass(BOOT_ANSWER_LIMIT_MS - 1);
        expect(status()).toBe('checking');
        await pass(1);
        expect(status()).toBe('anonymous');
    });

    it('the late answer still counts: a granted session replaces the presence one', async () => {
        coldStartWithMarker();
        const answer = hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);
        await pass(BOOT_ANSWER_GRACE_MS);

        await answer(() => {
            const session = { userId: 'u-field', accessToken: 'tok-late', expiresAtUtc: iso(900_000) };
            setAuthSession(session);
            return { kind: 'refreshed', session };
        });
        expect(status()).toBe('authenticated');
        expect(token()).toBe('tok-late');
    });

    it('the late answer still counts: a refused (revoked or expired) session signs out', async () => {
        coldStartWithMarker();
        const answer = hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);
        await pass(BOOT_ANSWER_GRACE_MS);
        expect(status()).toBe('authenticated');

        await answer(() => { clearAuthSession(); return { kind: 'rejected' }; });
        expect(status()).toBe('anonymous');
        expect(window.localStorage.getItem(KEY)).toBeNull();
    });

    it('a quick answer is used directly: the presence session is never shown first', async () => {
        coldStartWithMarker();
        const answer = hangingRefresh();
        render(<AuthProvider><Probe /></AuthProvider>);
        await pass(200);
        await answer(() => {
            const session = { userId: 'u-field', accessToken: 'tok-quick', expiresAtUtc: iso(900_000) };
            setAuthSession(session);
            return { kind: 'refreshed', session };
        });
        expect(token()).toBe('tok-quick');
        await pass(BOOT_ANSWER_LIMIT_MS);
        expect(token()).toBe('tok-quick');
    });
});
