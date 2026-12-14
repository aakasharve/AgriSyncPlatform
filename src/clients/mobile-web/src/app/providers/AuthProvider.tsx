// spec: secure-remembered-device-sessions-2026-06-24
// AuthProvider: boot-validation state machine.
// - authStatus: 'checking' | 'authenticated' | 'anonymous'
// - On mount: ALWAYS attempt one refresh/validation via agriSyncClient.refreshSession()
//   unless a join deep link is active (those skip boot auth to avoid blocking workers).
// - Success → 'authenticated'; failure → 'anonymous'.
// - The start NEVER waits on that answer without a bound (startup repair 2026-12-04): after a short
//   wait the app opens on the offline presence session (or on sign-in when there is none), and the
//   answer still applies whenever it arrives.
// - getAuthSession() is used only as warm state (access token for immediate renders),
//   never as final authentication truth.
// - logout is ASYNC () => Promise<void>: calls backend revoke first, then always clears
//   local state (Task 6.1). Callers use `void logout()` or `await logout()`.
// - mapSession does NOT copy refreshToken from the dto.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { agriSyncClient, type AuthResponseDto } from '../../infrastructure/api/AgriSyncClient';
import type { RefreshOutcome } from '../../infrastructure/api/transport';
import {
    AUTH_SESSION_CHANGED_EVENT,
    clearAuthSession,
    getAuthSession,
    getPresenceSession,
    setAuthSession,
    type AuthSession
} from '../../infrastructure/storage/AuthTokenStore';
// spec: data-principle-spine-2026-05-05/05.3
// On logout we drop the in-memory tenant DEK so the next user on the
// device cannot decrypt the previous user's voice clips without
// re-authenticating to the backend (and getting a fresh KMS-bound DEK).
import { clearCachedDek } from '../../infrastructure/security/tenantDekClient';
// spec: secure-remembered-device-sessions-2026-06-24 — Task 4.2 / Task 6.1
// setRememberDevice is called on successful login so the flag persists
// for the refresh cycle (AgriSyncClient.refreshSession reads it).
// clearRememberDevice is called on logout so no stale "remember" flag
// persists for the next user or session.
import { setRememberDevice, clearRememberDevice } from '../../infrastructure/storage/RememberDeviceStore';
// spec: secure-remembered-device-sessions-2026-06-24 / Task 6.1 + Task 6.2
// clearNativeRefreshSession is a web no-op but is called unconditionally so
// the Android implementation (Task 5.2) automatically gets fail-closed
// behaviour when the web build is ported.
import { hasPendingLogout } from '../../infrastructure/storage/PendingLogoutStore';
import { clearNativeRefreshSession } from '../../infrastructure/storage/RefreshSessionStore';
// R14 B2 - the new-phone door is a sign-in too: the first farm list after it decides whether he skips the first run.
import { noteFreshSignIn } from '../../features/onboarding/firstRun/freshSignIn';
// spec: plr-d10 lane NP-1 (founder D-56) — the one-time "is this your account?" question on a new phone.
import {
    askDeviceCheck,
    clearPendingDeviceCheck,
    DEVICE_CHECK_CHANGED_EVENT,
    getPendingDeviceCheck,
    type PendingDeviceCheck,
} from '../../infrastructure/storage/PendingDeviceCheckStore';

// spec: secure-remembered-device-sessions-2026-06-24
export type AuthStatus = 'checking' | 'authenticated' | 'anonymous';

interface AuthContextValue {
    session: AuthSession | null;
    authStatus: AuthStatus;
    isAuthenticated: boolean;
    isLoading: boolean;
    /**
     * True when the app is open on the strength of the stored presence marker
     * alone (offline cold start): `session.accessToken` is '' and NOTHING has
     * been verified. Server-bound work must treat this as "no token yet".
     */
    isOfflinePresence: boolean;
    authError: string | null;
    login: (phone: string, password: string, rememberDevice?: boolean) => Promise<void>;
    register: (phone: string, password: string, displayName: string) => Promise<void>;
    logout: () => Promise<void>;
    refresh: () => Promise<void>;
    clearAuthError: () => void;
    /**
     * spec: plr-d10 lane NP-1 — the one-time new-phone question is open on this phone: the server signed it in, but
     * it opens nothing until the person answers. While set, the app is NOT authenticated (no farm list, no sync).
     */
    deviceCheck: PendingDeviceCheck | null;
    /** होय was accepted: store the session that opens the account and continue as after any sign-in. */
    completeDeviceCheck: (session: AuthSession) => void;
    /** नाही (after its "मागे"), or the question was no longer open: forget it; the phone stays signed out. */
    endDeviceCheck: () => void;
}

/** Presence-mode recovery cadence - matches BackgroundSyncWorker's 15 s tick. */
const PRESENCE_RETRY_INTERVAL_MS = 15_000;

/**
 * spec: plr-d10 startup repair 2026-12-04 (founder requirement, section 01) — how long the start waits for the boot
 * refresh before going on without it. The refresh request itself has no time limit and is NOT abandoned (a server that
 * rotated the credential must still be able to answer); only the screen stops waiting.
 *
 * With a sign-in marker on the phone: short enough to end under the brand splash, so an existing farmer never sees the
 * network. Without one there is nothing local to open, so a remembered cookie / Keystore credential gets a little
 * longer before the sign-in screen is shown. A phone that reports no network at all waits for nothing.
 */
export const BOOT_ANSWER_GRACE_MS = 1_200;
export const BOOT_ANSWER_LIMIT_MS = 4_000;

function bootAnswerWaitMs(): number {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
    return getPresenceSession() !== null ? BOOT_ANSWER_GRACE_MS : BOOT_ANSWER_LIMIT_MS;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// spec: secure-remembered-device-sessions-2026-06-24
// mapSession does NOT copy refreshToken — the cookie carries it.
function mapSession(dto: AuthResponseDto): AuthSession {
    return {
        userId: dto.userId,
        accessToken: dto.accessToken,
        expiresAtUtc: dto.expiresAtUtc,
    };
}

// Detect if a join deep link is active — those flows skip boot auth.
function hasJoinDeepLink(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        const params = new URLSearchParams(window.location.search);
        return Boolean((params.get('join') && params.get('farm')) || params.get('q'));
    } catch {
        return false;
    }
}

// A new sign-in replaces the previous credential (the cookie / Keystore slot),
// so the previous user's owed revoke must be ATTEMPTED first. A failure does not
// block the new user from trying, but the pending-logout marker is KEPT: it is
// cleared only when the revoke completed ('done'/'none', inside
// completePendingLogout) or when a sign-in actually SUCCEEDS (setAuthSession).
// Otherwise an offline login attempt that fails would drop the marker while the
// old HttpOnly cookie is still valid, and the next online boot would silently
// sign the previous user back in.
async function settlePendingLogoutBeforeSignIn(): Promise<void> {
    try {
        await agriSyncClient.completePendingLogout();
    } catch {
        // attempted; the marker stays unless the revoke completed
    }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    // Warm state from storage (used for rendering, NOT final auth truth).
    const [session, setSession] = useState<AuthSession | null>(() => getAuthSession());
    // spec: secure-remembered-device-sessions-2026-06-24 — boot-validation state machine.
    const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
    const [isLoading, setIsLoading] = useState(false);
    const [authError, setAuthError] = useState<string | null>(null);
    // spec: plr-d10 lane NP-1 — mirrors PendingDeviceCheckStore (set by a sign-in answer or a boot refresh).
    const [deviceCheck, setDeviceCheck] = useState<PendingDeviceCheck | null>(() => getPendingDeviceCheck());

    // spec: secure-remembered-device-sessions-2026-06-24 — FIX #2
    // syncFromStorage is called by onAuthSessionChanged (OTP login, QR-join, logout)
    // via the AUTH_SESSION_CHANGED_EVENT listener. It must also update authStatus so
    // that isAuthenticated === true immediately after a successful OTP login.
    // Without this, the user stays on LoginPage because authStatus stays 'anonymous'.
    // Guard: we do NOT override the initial 'checking' state here — the boot effect
    // always completes and sets the terminal status itself. This handler only fires
    // on EXPLICIT setAuthSession / clearAuthSession calls (not during boot).
    // Latest presence-mode identity, readable from the stable callback below.
    const presenceUserRef = useRef<string | null>(null);
    const syncFromStorage = useCallback(() => {
        // A tab that is open on a token-less PRESENCE session must not be
        // dropped to login by a storage/auth-changed event while its marker
        // survives, is valid, and is still the SAME user. Anything else (marker
        // gone/invalid, another user's marker, tab not in presence mode) fails
        // closed exactly as before.
        const presenceUser = presenceUserRef.current;
        let current = getAuthSession();
        if (current === null && presenceUser !== null) {
            const presence = getPresenceSession();
            if (presence !== null && presence.userId === presenceUser) {
                current = presence;
            }
        }
        setSession(current);
        setAuthStatus(current !== null ? 'authenticated' : 'anonymous');
    }, []);

    // Apply a refresh outcome to provider state.
    //
    // 'refreshed'   the server issued a session. Authenticated, no question.
    //
    // 'rejected'    the server judged the credential and refused it.
    //               refreshSession() has already cleared storage and the
    //               Keystore; mirror that into React state. Anonymous.
    //
    // 'unreachable' NOTHING judged the credential — we could not reach a
    //               server. This is the case that used to log farmers out for
    //               good, and the whole point of the fix is that we now do the
    //               opposite of clearing: whatever warm session is in storage
    //               stays, and the farmer keeps his app and his local records.
    //               An unverified access token grants nothing on its own — the
    //               first real request that meets a live server and gets a 401
    //               routes back through refreshSession() and clears properly.
    //               With no warm session we fall back to the token-less PRESENCE
    //               session (cold start, marker survives). With neither there is
    //               nothing to show, so 'anonymous' — still clearing NOTHING, so
    //               the durable Keystore token is there for the next launch.
    const applyRefreshOutcome = useCallback((outcome: RefreshOutcome) => {
        if (outcome.kind === 'refreshed') {
            setSession(outcome.session);
            setAuthError(null);
            setAuthStatus('authenticated');
            return;
        }

        if (outcome.kind === 'rejected') {
            clearAuthSession();
            setSession(null);
            setAuthStatus('anonymous');
            return;
        }

        // spec: plr-d10 lane NP-1 — the session is the server's, but its phone has not answered the new-phone
        // question: nothing is stored, the app stays signed out and the question is shown (deviceCheck).
        if (outcome.kind === 'device-check') {
            setSession(null);
            setAuthStatus('anonymous');
            return;
        }

        // A warm session (live in-memory token) wins. On a COLD start there is
        // none, but the non-secret presence marker survives: fall back to a
        // TOKEN-LESS presence session so a farmer relaunching with no signal
        // lands in the offline app, not on the login screen (locked offline
        // ruling: attendance capture works offline). It carries no token, so
        // nothing server-bound can use it; the first reachable refresh mints a
        // real session or, if the server judges the credential dead, clears it.
        const warm = getAuthSession() ?? getPresenceSession();
        setSession(warm);
        setAuthStatus(warm !== null ? 'authenticated' : 'anonymous');
    }, []);

    const refresh = useCallback(async () => {
        setIsLoading(true);
        try {
            applyRefreshOutcome(await agriSyncClient.refreshSession());
        } catch {
            // refreshSession() does not throw by contract; if some future edit
            // makes it, treat the outcome as unknown rather than as proof the
            // credential is dead — the same reasoning as 'unreachable'.
            applyRefreshOutcome({ kind: 'unreachable' });
        } finally {
            setIsLoading(false);
        }
    }, [applyRefreshOutcome]);

    // Boot-validation effect: runs once on mount.
    // Always attempts one cookie refresh unless a join deep link is active.
    useEffect(() => {
        if (hasJoinDeepLink()) {
            // Join flows handle their own auth. Skip boot refresh to avoid
            // blocking the worker QR flow.
            setAuthStatus('anonymous');
            return;
        }

        // Signed out locally but the server revoke is still owed (offline
        // logout): NEVER silently re-authenticate. Show login, finish the
        // revoke now (no-op offline; retried on 'online').
        if (hasPendingLogout()) {
            setAuthStatus('anonymous');
            void agriSyncClient.completePendingLogout().catch(() => undefined);
            return;
        }

        // Even if we have a valid-looking access token in storage, we still
        // attempt a refresh to validate the server-side session. This prevents
        // a stale access token from being treated as truth — but a failure to
        // ASK is not an answer, so see applyRefreshOutcome for what each of the
        // three outcomes means.
        //
        // And a SLOW answer is not one either. On a connection that accepts the
        // request and never replies, waiting for it held the app on a blank
        // screen for as long as the request hung. After `bootAnswerWaitMs` the
        // start proceeds exactly as for 'unreachable'; a later 'refreshed'
        // brings the real token and a later 'rejected' still signs out.
        let answered = false;
        const stopWaiting = window.setTimeout(() => {
            if (!answered) applyRefreshOutcome({ kind: 'unreachable' });
        }, bootAnswerWaitMs());
        const settle = (outcome: RefreshOutcome) => {
            answered = true;
            window.clearTimeout(stopWaiting);
            applyRefreshOutcome(outcome);
        };
        void agriSyncClient.refreshSession()
            .then(settle)
            .catch(() => settle({ kind: 'unreachable' }));
        return () => window.clearTimeout(stopWaiting);
    }, [applyRefreshOutcome]);

    // Connectivity is back (or the app is foregrounded) while we are open on
    // presence alone: re-run the refresh so a REAL token replaces the empty one
    // before authenticated work resumes. A judged rejection clears the session
    // (revoked/blocked users end here); 'unreachable' changes nothing. Only
    // armed while in presence mode, so a normal session never refreshes extra.
    const offlinePresence = authStatus === 'authenticated' && !session?.accessToken;
    const presenceUserId = offlinePresence ? (session?.userId ?? null) : null;
    useEffect(() => {
        presenceUserRef.current = presenceUserId;
    }, [presenceUserId]);
    useEffect(() => {
        if (!offlinePresence) {
            return;
        }

        const retry = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                return;
            }
            void agriSyncClient.refreshSession()
                .then(applyRefreshOutcome)
                .catch(() => applyRefreshOutcome({ kind: 'unreachable' }));
        };

        window.addEventListener('online', retry);
        document.addEventListener('visibilitychange', retry);
        // The OS does not always raise 'online' (the API can simply come back
        // while the radio never dropped), and the sync workers skip while the
        // token is empty - so nothing else would ever recover the session.
        // Same cadence as the sync tick. It goes through the very same
        // single-flight refreshSession + applyRefreshOutcome as the events
        // above: 'unreachable' changes nothing, 'rejected' signs out, and the
        // interval exists only while in presence mode (the effect is torn down
        // the moment a real token arrives or the user logs out).
        const tick = window.setInterval(retry, PRESENCE_RETRY_INTERVAL_MS);
        return () => {
            window.removeEventListener('online', retry);
            document.removeEventListener('visibilitychange', retry);
            window.clearInterval(tick);
        };
    }, [offlinePresence, applyRefreshOutcome]);

    // Finish an owed server-side revoke on every reachable moment. Never
    // re-signs anyone in: it only tells the server to revoke, then clears the
    // pending marker. A no-op when nothing is pending.
    useEffect(() => {
        const settle = () => {
            void agriSyncClient.completePendingLogout().catch(() => undefined);
        };
        window.addEventListener('online', settle);
        return () => window.removeEventListener('online', settle);
    }, []);

    useEffect(() => {
        const onStorage = (event: StorageEvent) => {
            if (!event.key || event.key.includes('agrisync_auth_session_v1')) {
                syncFromStorage();
            }
        };

        const onAuthSessionChanged = () => {
            syncFromStorage();
        };

        window.addEventListener('storage', onStorage);
        window.addEventListener(AUTH_SESSION_CHANGED_EVENT, onAuthSessionChanged);

        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, onAuthSessionChanged);
        };
    }, [syncFromStorage]);

    useEffect(() => {
        const onDeviceCheckChanged = () => setDeviceCheck(getPendingDeviceCheck());
        window.addEventListener(DEVICE_CHECK_CHANGED_EVENT, onDeviceCheckChanged);
        // A question asked between the first render and this listener (a fast boot refresh) is not missed.
        onDeviceCheckChanged();
        return () => window.removeEventListener(DEVICE_CHECK_CHANGED_EVENT, onDeviceCheckChanged);
    }, []);

    const login = useCallback(async (phone: string, password: string, rememberDevice = false) => {
        setIsLoading(true);
        setAuthError(null);
        try {
            await settlePendingLogoutBeforeSignIn();
            const response = await agriSyncClient.login({
                phone,
                password,
                rememberDevice,
                deviceId: '',          // AgriSyncClient fills this via getOrCreateDeviceId()
                platform: 'web',
            });
            // spec: secure-remembered-device-sessions-2026-06-24 — Task 4.2
            // Persist the remember-device flag so AgriSyncClient.refreshSession()
            // sends the correct value on the next refresh cycle.
            setRememberDevice(rememberDevice);
            if (response.deviceCheckRequired === true) {
                // spec: plr-d10 lane NP-1 — the (test-only) password sign-in on a new phone asks like SMS: no session
                // is stored until the question is answered.
                askDeviceCheck({ userId: response.userId, accountName: response.accountName ?? '' });
                return;
            }
            const next = mapSession(response);
            setAuthSession(next);
            setSession(next);
            setAuthStatus('authenticated');
        } catch (error) {
            console.error('[AuthProvider] Login failed', error);
            setAuthError('Login failed. Check phone/password and try again.');
            throw error;
        } finally {
            setIsLoading(false);
        }
    }, []);

    const register = useCallback(async (phone: string, password: string, displayName: string) => {
        setIsLoading(true);
        setAuthError(null);
        try {
            await settlePendingLogoutBeforeSignIn();
            const response = await agriSyncClient.register({
                phone,
                password,
                displayName,
                appId: 'shramsafal',
                role: 'PrimaryOwner',
            });
            const next = mapSession(response);
            setAuthSession(next);
            setSession(next);
            setAuthStatus('authenticated');
        } catch (error) {
            console.error('[AuthProvider] Registration failed', error);
            setAuthError('Registration failed. Use a new phone number and try again.');
            throw error;
        } finally {
            setIsLoading(false);
        }
    }, []);

    const clearAuthError = useCallback(() => {
        setAuthError(null);
    }, []);

    // spec: secure-remembered-device-sessions-2026-06-24 / Task 6.1
    // logout is ASYNC and signs the farmer out LOCALLY AT ONCE; the server
    // revoke is attempted last and, if the phone is offline, stays owed
    // (PendingLogoutStore marker) and is retried on boot / 'online'.
    // Order: beginLogout (marker; Android token -> pending-revoke slot) ->
    // clearAuthSession -> clear DEK / consent token / remember-device / native
    // slot -> state anonymous -> completePendingLogout (network, last).
    const logout = useCallback(async () => {
        // 1. Record the owed server revoke (non-secret marker; on Android the
        //    token moves to a separate pending-revoke slot). Local, no network.
        try {
            await agriSyncClient.beginLogout();
        } catch (err) {
            console.error('[AuthProvider] Could not record pending logout - signing out locally anyway', err);
        }
        // 2. Sign out locally AT ONCE - never waits for the network.
        clearAuthSession();
        // spec: data-principle-spine-2026-05-05/05.3
        clearCachedDek();
        // spec: secure-remembered-device-sessions-2026-06-24 / Task 6.1
        clearRememberDevice();
        await clearNativeRefreshSession();
        clearPendingDeviceCheck();
        setSession(null);
        setAuthStatus('anonymous');
        setAuthError(null);
        // 3. Now ask the server to revoke. Failure leaves the marker; it is
        //    retried on every boot / 'online' and boot will not re-sign-in.
        try {
            await agriSyncClient.completePendingLogout();
        } catch (err) {
            console.error('[AuthProvider] Backend logout failed - will retry when online', err);
        }
    }, []);

    // spec: plr-d10 lane NP-1 — होय: the server opened the session; store it like any sign-in.
    const completeDeviceCheck = useCallback((next: AuthSession) => {
        setAuthSession(next);
        // R14 B2 - only an account the server already had is ever asked this question, so it is always a returning sign-in.
        noteFreshSignIn();
        clearPendingDeviceCheck();
        setSession(next);
        setAuthError(null);
        setAuthStatus('authenticated');
    }, []);

    // नाही (the server already ended this phone's sign-in), or the question expired: signed out, nothing kept.
    const endDeviceCheck = useCallback(() => {
        clearPendingDeviceCheck();
        clearRememberDevice();
        setSession(null);
        setAuthStatus('anonymous');
    }, []);

    const value = useMemo<AuthContextValue>(() => ({
        session,
        authStatus,
        isAuthenticated: authStatus === 'authenticated',
        isLoading,
        isOfflinePresence: offlinePresence,
        authError,
        login,
        register,
        logout,
        refresh,
        clearAuthError,
        deviceCheck,
        completeDeviceCheck,
        endDeviceCheck,
    }), [session, authStatus, isLoading, offlinePresence, authError, login, register, logout, refresh, clearAuthError,
        deviceCheck, completeDeviceCheck, endDeviceCheck]);

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = (): AuthContextValue => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
};

/**
 * SAFE optional accessor — returns `null` instead of throwing when there is
 * no `AuthProvider` in the tree. Mirrors `useOptionalFarmContext()` in
 * `core/session/FarmContext.tsx`, and exists for the same reason: dev preview
 * shells (e.g. `?preview=labour` -> `LabourPreview`) mount a feature BEFORE
 * any provider, so a hook that needs to know whether auth has settled must be
 * able to ask without crashing the preview. Use `useAuth()` everywhere in the
 * real app — it always has an `AuthProvider` above it.
 */
export const useOptionalAuth = (): AuthContextValue | null => {
    return useContext(AuthContext);
};
