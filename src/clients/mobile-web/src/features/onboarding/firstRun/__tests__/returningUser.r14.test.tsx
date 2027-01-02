// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B2; review finding 01) — a returning person goes straight in. The
 * first-run marks live only on the phone (uiPrefs in his own database), so on a fresh device someone who already has a farm used
 * to get the farm-ready card, the role welcome and the welcome story again. Now: a sign-in through either door (the OTP form, or
 * "होय" to the new-phone question) notes a fresh sign-in; on the first server farm list after it, a person who already holds an
 * ACTIVE seat that was not made in this sign-in has the three marks written into HIS database before the list is shown, and lands
 * on Home. A waiting or paused seat, a farm made during this sign-in, a brand-new account, or no fresh sign-in at all: the first
 * run is exactly as before.
 *
 * The REAL pieces run: the OTP form, AuthProvider's device-check door, `useFarmContextState`, the router with its real `useUiPref`
 * over a fake IndexedDB. Stubbed: the network (verify-otp, /farms/mine, the session refresh), the router's other screens (their
 * own suites), and the first-run pages (to what they are).
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import Dexie from 'dexie';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSession } from '../../../../infrastructure/storage/AuthTokenStore';

type AuthLike = { isAuthenticated: boolean; session: { userId: string; accessToken: string } | null };
const h = vi.hoisted(() => ({
    auth: null as AuthLike | null,
    verifyOtp: vi.fn(),
    getMyFarms: vi.fn(),
    /** Every first-run page the router drew, in order. */
    shown: [] as string[],
}));

// The app's half reads a signed-in person from `h.auth`; with none set, the REAL provider answers (the device-check door).
vi.mock('../../../../app/providers/AuthProvider', async (importOriginal) => {
    const real = await importOriginal<typeof import('../../../../app/providers/AuthProvider')>();
    return { ...real, useAuth: () => (h.auth ?? real.useAuth()) as ReturnType<typeof real.useAuth> };
});
vi.mock('../../../../infrastructure/api/AgriSyncClient', () => ({
    agriSyncClient: {
        refreshSession: vi.fn(async () => ({ kind: 'rejected' })),
        login: vi.fn(), register: vi.fn(),
        beginLogout: vi.fn(async () => undefined), completePendingLogout: vi.fn(async () => 'none'),
    },
}));
vi.mock('../../../../infrastructure/storage/AuthTokenStore', () => ({
    getAuthSession: vi.fn(() => null), getPresenceSession: vi.fn(() => null),
    setAuthSession: vi.fn(), clearAuthSession: vi.fn(),
    AUTH_SESSION_CHANGED_EVENT: 'agrisync:auth-session-changed',
}));
vi.mock('../../../../infrastructure/security/tenantDekClient', () => ({ clearCachedDek: vi.fn() }));
vi.mock('../../../../infrastructure/storage/RememberDeviceStore', () => ({
    getRememberDevice: vi.fn(() => false), setRememberDevice: vi.fn(), clearRememberDevice: vi.fn(),
}));
vi.mock('../../../../infrastructure/storage/RefreshSessionStore', () => ({
    clearNativeRefreshSession: vi.fn(async () => undefined), getNativeRefreshSession: vi.fn(async () => null),
    setNativeRefreshSession: vi.fn(), isNativeSecureRefreshEnabled: vi.fn(() => false),
}));
vi.mock('../../../auth/data/otpClient', () => ({ verifyOtp: (...a: unknown[]) => h.verifyOtp(...a), isOtpError: () => false }));
vi.mock('../../qr/inviteApi', () => ({ getMyFarms: () => h.getMyFarms(), exitMembership: vi.fn() }));
vi.mock('../../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => null, setCurrentFarmId: vi.fn() },
}));
vi.mock('../../../../core/session/FarmContext', () => ({
    useFarmContext: () => ({ currentFarmId: null }),
    useOptionalFarmContext: () => null,
}));

// The router's own screens, as in AppRouter.firstRun.test.tsx: the first-run pages are stubs that say what they are.
vi.mock('../../../../core/navigation/lazyComponents', () => ({
    RouteLoader: () => null,
    WelcomeStory: () => { h.shown.push('story'); return <div data-testid="stub-voice-note" />; },
    WelcomeScreen: ({ farmRole }: { farmRole: string }) => { h.shown.push(`welcome:${farmRole}`); return <div data-testid="stub-role-welcome" />; },
    FirstRecordCard: () => { h.shown.push('first-record-card'); return <div data-testid="stub-first-record-card" />; },
}));
vi.mock('../../../../app/context/AppFeatureContexts', () => ({
    useAppNavigationState: () => ({
        currentRoute: 'main', setCurrentRoute: vi.fn(), mainView: 'log', setMainView: vi.fn(),
        logIntent: null, setLogIntent: vi.fn(), lastLabourLogIds: [],
    }),
    useAppLogState: () => ({
        logScope: { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' },
        setLogScope: vi.fn(), currentLogContext: null, hasActiveLogContext: false, isContextReady: false,
    }),
    useAppDataState: () => ({
        isDemoMode: false, setIsDemoMode: vi.fn(),
        farmerProfile: { operators: [], activeOperatorId: '' }, setFarmerProfile: vi.fn(),
        crops: [], mockHistory: [], realHistory: [],
        handleUpdateCrops: vi.fn(), handleAddPerson: vi.fn(), handleDeletePerson: vi.fn(),
        setLedgerDefaults: vi.fn(), ledgerDefaults: {}, userResources: [], setUserResources: vi.fn(),
        plannedTasks: [], handleSaveTask: vi.fn(), handleUpdateTask: vi.fn(),
        showTaskCreationSheet: false, setShowTaskCreationSheet: vi.fn(),
    }),
    useAppVoiceState: () => ({
        status: 'idle', setStatus: vi.fn(), mode: 'voice', setMode: vi.fn(),
        recordingSegment: null, setRecordingSegment: vi.fn(), handleAudioReady: vi.fn(), handleTextReady: vi.fn(),
        error: null, errorTranscript: null, draftLog: null, setDraftLog: vi.fn(), provenance: null,
        voiceStreamingPhase: null, liveCaption: null,
    }),
    useAppCommandsState: () => ({ handleManualSubmit: vi.fn(), handleUpdateNote: vi.fn() }),
    useAppWeatherState: () => ({ weatherData: undefined, weatherStatus: 'idle', boundaryUnset: false, refetchWeather: vi.fn() }),
    useAppTrustState: () => ({ handleVerifyLog: vi.fn() }),
    useAppUiRuntime: () => ({ handleReset: vi.fn(), lastSavedLogSummary: [], lastSavedLogIds: [] }),
    useAppViewHelpers: () => ({ getTodayCounts: vi.fn(), getContextColorIndicator: vi.fn() }),
}));
vi.mock('../../../../core/navigation/hooks/useAppRouterDerivations', () => ({
    useAppRouterDerivations: () => ({
        ownerDisplayName: 'Owner', operatorNameById: new Map(),
        todayDateKey: '2026-12-14', yesterdayDate: '2026-12-13', todayLogs: [],
        todayDayState: { closurePercent: 0, isClosed: true, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 },
        yesterdayDayState: { closurePercent: 0, isClosed: true, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 },
        costSnapshot: { today: 0, week: 0, cropSoFar: 0, perAcreRunning: 0, spendVelocityWeek: 0, unverifiedToday: 0, unverifiedTotal: 0 },
        yesterdayCost: 0, selectedScopeCropIds: [], selectedScopePlotIds: [],
        getLogContextSnapshot: () => ({ cropName: '', plotName: '' }),
    }),
}));
vi.mock('../../../../core/navigation/simpleRoutes', () => ({ SIMPLE_ROUTE_RENDERERS: [], SimpleRoutes: () => null }));
vi.mock('../../../../core/navigation/mainView', () => ({
    renderReflectView: () => <div data-testid="app-body" />, renderCompareView: () => null, renderLogView: () => null,
}));
vi.mock('../../../../core/navigation/MainViewTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../../../../core/navigation/globalSheets', () => ({ renderGlobalSheets: () => null }));

import AppRouter from '../../../../core/navigation/AppRouter';
import OtpVerifyForm from '../../../auth/components/OtpVerifyForm';
import { AuthProvider, useAuth } from '../../../../app/providers/AuthProvider';
import { useFarmContextState, type FarmContextState } from '../../../../app/hooks/useFarmContextState';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { setActiveDatabaseName } from '../../../../infrastructure/storage/activeDatabaseName';
import { perUserDatabaseName, UNIDENTIFIED_DATABASE_NAME } from '../../../../infrastructure/storage/userDatabaseName';
import { writeCachedFarmContext } from '../../../../infrastructure/storage/FarmContextCache';
import type { MeContext } from '../../../../core/session/MeContextService';
import { noteFarmJustCreated, clearFarmJustCreated } from '../justCreated';
import { noteFreshSignIn, takeFreshSignIn } from '../freshSignIn';
import { FIRST_RUN_SEEN_KEYS, isReturningPerson } from '../returningUser';

const USER = 'u-owner';
const HIS_DB = perUserDatabaseName(USER);
const SIGNED_IN: AuthLike = { isAuthenticated: true, session: { userId: USER, accessToken: 'tok' } };
const seat = (farmId: string, role: string, status = 'Active') =>
    ({ farmId, name: 'आर्वे शेती', role, farmCode: 'K7M2QP', subscription: null, status });
const OWNER = seat('f-1', 'PrimaryOwner');
const META = { phoneNumberNormalized: '9876543210', expiresAtUtc: '2099-01-01T00:00:00Z', resendAfterSeconds: 30, provider: 'stub' };
const OPENED: AuthSession = { userId: USER, accessToken: 'opens', expiresAtUtc: '2099-01-01T00:00:00Z' };

/** What the person's own database holds for the three marks. */
const marksIn = async (databaseName: string) => {
    setActiveDatabaseName(databaseName);
    const rows = await Promise.all(FIRST_RUN_SEEN_KEYS.map(key => getDatabase().uiPrefs.get(key)));
    setActiveDatabaseName(HIS_DB);
    return rows.map(r => r?.value ?? null);
};

let hook: FarmContextState | null = null;
/** The app's half as AppContent draws it: the farm list (Active seats only) and the router, with the open farm's role. */
function AppPart(): React.ReactElement {
    const state = useFarmContextState();
    hook = state;
    const open = state.myFarms?.find(f => f.farmId === state.currentFarmId) ?? state.myFarms?.[0] ?? null;
    const name = open?.name ?? '';
    const role = open?.role ?? '';
    const firstRunFarm = React.useMemo(() => (open ? { name, role } : null), [open !== null, name, role]); // eslint-disable-line react-hooks/exhaustive-deps
    return <AppRouter firstRunFarm={firstRunFarm} farmsKnown={state.myFarms !== null} />;
}
const openApp = async () => {
    h.auth = SIGNED_IN;
    await act(async () => { render(<AppPart />); });
};

/** /me/context answered first in this sign-in: the phone already keeps his farm list when /farms/mine is still on its way. */
const keepFarmListOnPhone = (...farms: ReturnType<typeof seat>[]) =>
    writeCachedFarmContext(USER, { me: { userId: USER }, farms, alerts: [], invitations: [] } as unknown as MeContext);

/** The OTP door, as the person uses it. */
const signInThroughOtp = async (createdNewUser = false) => {
    h.verifyOtp.mockResolvedValue({ userId: USER, accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z', createdNewUser });
    const onVerified = vi.fn();
    render(<OtpVerifyForm phone="9876543210" otpMeta={META} onVerified={onVerified} onBack={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('६-अंकी कोड'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'पडताळा' }));
    await waitFor(() => expect(onVerified).toHaveBeenCalled());
    cleanup();
};

beforeEach(async () => {
    h.auth = null;
    h.shown = [];
    h.verifyOtp.mockReset();
    h.getMyFarms.mockReset();
    hook = null;
    window.sessionStorage.clear();
    window.localStorage.clear();
    clearFarmJustCreated();
    // A fresh device: neither database holds anything (closing the handle is not enough, the rows would stay).
    try { await resetDatabase(); } catch { /* none open */ }
    await Dexie.delete(HIS_DB);
    await Dexie.delete(UNIDENTIFIED_DATABASE_NAME);
    setActiveDatabaseName(HIS_DB);
});
afterEach(cleanup);

describe('a returning person goes straight in', () => {
    it('a returning person on a fresh device never sees the welcome screens (OTP door)', async () => {
        await signInThroughOtp();
        h.getMyFarms.mockResolvedValue([OWNER]);
        await openApp();
        expect(await screen.findByTestId('app-body')).toBeInTheDocument();
        expect(h.shown).toEqual([]); // not the farm-ready card, not the story: not even for a moment
        expect(await marksIn(HIS_DB)).toEqual([true, true, true]);
    });

    it('a returning worker on a fresh device does not get the role welcome either', async () => {
        await signInThroughOtp();
        h.getMyFarms.mockResolvedValue([seat('f-2', 'Worker')]);
        await openApp();
        expect(await screen.findByTestId('app-body')).toBeInTheDocument();
        expect(h.shown).toEqual([]);
    });

    it('the same through the device-check door', async () => {
        let door: ReturnType<typeof useAuth> | null = null;
        function Probe(): null { door = useAuth(); return null; }
        await act(async () => { render(<AuthProvider><Probe /></AuthProvider>); });
        await waitFor(() => expect(door).not.toBeNull());
        await act(async () => { door!.completeDeviceCheck(OPENED); }); // "होय, मीच"
        cleanup();
        h.getMyFarms.mockResolvedValue([OWNER]);
        await openApp();
        expect(await screen.findByTestId('app-body')).toBeInTheDocument();
        expect(h.shown).toEqual([]);
    });

    it('marks land in the signed-in person\'s database', async () => {
        await signInThroughOtp();
        h.getMyFarms.mockResolvedValue([OWNER]);
        await openApp();
        await screen.findByTestId('app-body');
        expect(await marksIn(HIS_DB)).toEqual([true, true, true]);
        expect(await marksIn(UNIDENTIFIED_DATABASE_NAME)).toEqual([null, null, null]); // never the pre-login one
    });

    it('the marks are written before the list is shown (nothing first-run is drawn in between)', async () => {
        let answer: (v: unknown) => void = () => undefined;
        h.getMyFarms.mockReturnValue(new Promise(r => { answer = r; }));
        noteFreshSignIn();
        await openApp();
        expect(screen.getByTestId('first-run-wait')).toBeInTheDocument();
        await act(async () => { answer([OWNER]); });
        expect(await screen.findByTestId('app-body')).toBeInTheDocument();
        expect(h.shown).toEqual([]);
        expect(hook?.myFarms?.map(f => f.farmId)).toEqual(['f-1']);
    });
});

describe('the farm list kept on the phone is on screen before the server answers', () => {
    it('a returning person still goes straight in, and the farm-ready screen never flashes', async () => {
        let answer: (v: unknown) => void = () => undefined;
        h.getMyFarms.mockReturnValue(new Promise(r => { answer = r; }));
        keepFarmListOnPhone(OWNER);
        noteFreshSignIn();
        await openApp();
        expect(await screen.findByTestId('app-body')).toBeInTheDocument(); // the server's own list has not answered yet
        await act(async () => { answer([OWNER]); });
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(h.shown).toEqual([]);
        expect(await marksIn(HIS_DB)).toEqual([true, true, true]);
    });

    it('the same when the server cannot be reached: his farm stays, no first run', async () => {
        h.getMyFarms.mockRejectedValue(new Error('offline'));
        keepFarmListOnPhone(OWNER);
        noteFreshSignIn();
        await openApp();
        expect(await screen.findByTestId('app-body')).toBeInTheDocument();
        expect(hook?.myFarms?.map(f => f.farmId)).toEqual(['f-1']);
        expect(h.shown).toEqual([]);
    });

    it('a farm made in this sign-in keeps its first run', async () => {
        h.getMyFarms.mockResolvedValue([OWNER]);
        keepFarmListOnPhone(OWNER);
        noteFreshSignIn();
        noteFarmJustCreated('f-1');
        await openApp();
        expect(await screen.findByTestId('stub-first-record-card')).toBeInTheDocument();
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });

    it('with no fresh sign-in the kept list is on screen at once, as before', async () => {
        h.getMyFarms.mockReturnValue(new Promise(() => undefined));
        keepFarmListOnPhone(OWNER);
        await openApp();
        expect(hook?.myFarms?.map(f => f.farmId)).toEqual(['f-1']);
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });
});

describe('the first run is unchanged for everyone else', () => {
    it('Waiting_seat_still_sees_first_run', async () => {
        await signInThroughOtp();
        h.getMyFarms.mockResolvedValueOnce([seat('f-2', 'Worker', 'PendingApproval')]);
        await openApp();
        await waitFor(() => expect(hook?.myFarms).toEqual([]));
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
        // The owner lets him in: the next list holds the seat, Active now. It was not his before this sign-in: the welcome is his.
        h.getMyFarms.mockResolvedValue([seat('f-2', 'Worker')]);
        await act(async () => { hook!.handleJoinComplete({} as never); });
        expect(await screen.findByTestId('stub-role-welcome')).toBeInTheDocument();
        expect(h.shown).toEqual(['welcome:Worker']);
    });

    it('a paused seat is not a farm he is in: no marks', async () => {
        await signInThroughOtp();
        h.getMyFarms.mockResolvedValue([seat('f-1', 'PrimaryOwner', 'Suspended')]);
        await openApp();
        await waitFor(() => expect(hook?.myFarms).toEqual([]));
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });

    it('Farm_created_during_sign_in_still_sees_first_run', async () => {
        await signInThroughOtp();
        noteFarmJustCreated('f-new'); // the farm-name card made it in this sign-in
        h.getMyFarms.mockResolvedValue([seat('f-new', 'PrimaryOwner')]);
        await openApp();
        expect(await screen.findByTestId('stub-first-record-card')).toBeInTheDocument();
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });

    it('a brand-new account (the server just made it) still sees the first run', async () => {
        await signInThroughOtp(true);
        h.getMyFarms.mockResolvedValue([seat('f-2', 'Worker')]); // e.g. a seat the owner had kept for his number
        await openApp();
        expect(await screen.findByTestId('stub-role-welcome')).toBeInTheDocument();
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });

    it('no fresh sign-in changes nothing', async () => {
        h.getMyFarms.mockResolvedValue([OWNER]);
        await openApp();
        expect(await screen.findByTestId('stub-first-record-card')).toBeInTheDocument();
        expect(await marksIn(HIS_DB)).toEqual([null, null, null]);
    });
});

describe('the pieces', () => {
    it('a fresh sign-in is taken once', () => {
        expect(takeFreshSignIn()).toBe(false);
        noteFreshSignIn();
        expect(takeFreshSignIn()).toBe(true);
        expect(takeFreshSignIn()).toBe(false);
    });

    it('isReturningPerson: a fresh sign-in, an Active seat, no farm made in it', () => {
        expect(isReturningPerson({ freshSignIn: true, activeSeats: 1, justCreatedFarmId: null })).toBe(true);
        expect(isReturningPerson({ freshSignIn: true, activeSeats: 3, justCreatedFarmId: null })).toBe(true);
        expect(isReturningPerson({ freshSignIn: false, activeSeats: 1, justCreatedFarmId: null })).toBe(false);
        expect(isReturningPerson({ freshSignIn: true, activeSeats: 0, justCreatedFarmId: null })).toBe(false);
        expect(isReturningPerson({ freshSignIn: true, activeSeats: 1, justCreatedFarmId: 'f-new' })).toBe(false);
    });

    it('the three marks are the router\'s three first-run keys', () => {
        expect([...FIRST_RUN_SEEN_KEYS]).toEqual(['shramsafal_welcome_seen', 'shramsafal_welcome_voice_v1_seen', 'shramsafal_first_record_card_v1_seen']);
    });
});
