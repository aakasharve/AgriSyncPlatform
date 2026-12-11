// @vitest-environment jsdom
/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I16 — FR-6, FR-7, FR-8), reordered 10 Dec for the shorter startup
 * (pilot lane B1; approved drawing startup-new.cjs, 15 screens to 9). The first run after the farm exists comes only once the
 * person is IN a farm (its real role from the server); with no farm the 0-farm doors (drawn by AppContent) are the screen.
 *
 * What the router does now:
 *   - NO permissions explainer: the notice he read before his number left the phone carries every permission, and the phone
 *     asks for each when it is first used. Its once-only key is neither read nor written (P11: a phone that holds it is unaffected);
 *   - the primary owner's first screen is the farm-ready card; a joiner gets the role welcome (NO back: nothing to go back to);
 *   - the welcome STORY is offered on a LATER visit, never in the visit that asked for the first record. Someone who passed
 *     the welcome long ago and never heard it hears it once, as before (the one deliberate exception, P11).
 *
 * Harness as AppRouter.reviewInboxRequest.test.tsx: AppRouter's context hooks and render modules are
 * stubbed; the first-run pages are stubbed to their props (their own suites test their content).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, act, fireEvent, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({ prefs: {} as Record<string, unknown>, loaded: true, voiceDoneSeen: [] as unknown[] }));

vi.mock('../../../shared/hooks/useUiPref', async () => {
    const R = await import('react');
    return {
        useUiPref: <T,>(key: string, fallback: T) => {
            const [v, setV] = R.useState<T>(() => (key in h.prefs ? (h.prefs[key] as T) : fallback));
            return [v, (n: T) => { h.prefs[key] = n; setV(n); }, h.loaded] as const;
        },
    };
});

vi.mock('../lazyComponents', () => ({
    RouteLoader: () => null,
    WelcomeStory: (props: { onDone: (listened: boolean) => void }) => {
        const { onDone } = props;
        h.voiceDoneSeen.push(onDone);
        return (
            <div data-testid="stub-voice-note" data-props={Object.keys(props).sort().join(',')}>
                <button type="button" onClick={() => onDone(true)}>voice-done</button>
            </div>
        );
    },
    // Records whether the router hands the welcome a back at all (10 Dec: it must not - the permissions step it led back to is gone).
    WelcomeScreen: ({ onContinue, onBack, farmRole, farmName }: { onContinue: () => void; onBack?: () => void; farmRole: string; farmName: string }) => (
        <div data-testid="stub-role-welcome" data-role={farmRole} data-farm={farmName} data-has-back={typeof onBack === 'function' ? 'yes' : 'no'}>
            <button type="button" onClick={onContinue}>welcome-continue</button>
        </div>
    ),
    // R1-g 1a — the first-record card after the welcome (an owner seat only); its own suite is AppRouter.firstRecordCard.test.tsx.
    FirstRecordCard: ({ onLater, onBack, doors }: { onLater: () => void; onBack?: () => void; doors?: boolean }) => (
        <div data-testid="stub-first-record-card" data-has-back={typeof onBack === 'function' ? 'yes' : 'no'} data-doors={doors ? 'yes' : 'no'}>
            <button type="button" onClick={onLater}>first-record-later</button>
        </div>
    ),
}));

vi.mock('../../../app/context/AppFeatureContexts', () => ({
    useAppNavigationState: () => ({
        currentRoute: 'main', setCurrentRoute: vi.fn(),
        mainView: 'log', setMainView: vi.fn(),
        logIntent: null, setLogIntent: vi.fn(), lastLabourLogIds: [],
    }),
    useAppLogState: () => ({
        logScope: { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' },
        setLogScope: vi.fn(), currentLogContext: null,
        hasActiveLogContext: false, isContextReady: false,
    }),
    useAppDataState: () => ({
        isDemoMode: false, setIsDemoMode: vi.fn(),
        farmerProfile: { operators: [], activeOperatorId: '' }, setFarmerProfile: vi.fn(),
        crops: [], mockHistory: [], realHistory: [],
        handleUpdateCrops: vi.fn(), handleAddPerson: vi.fn(), handleDeletePerson: vi.fn(),
        setLedgerDefaults: vi.fn(), ledgerDefaults: {},
        userResources: [], setUserResources: vi.fn(),
        plannedTasks: [], handleSaveTask: vi.fn(), handleUpdateTask: vi.fn(),
        showTaskCreationSheet: false, setShowTaskCreationSheet: vi.fn(),
    }),
    useAppVoiceState: () => ({
        status: 'idle', setStatus: vi.fn(), mode: 'voice', setMode: vi.fn(),
        recordingSegment: null, setRecordingSegment: vi.fn(),
        handleAudioReady: vi.fn(), handleTextReady: vi.fn(),
        error: null, errorTranscript: null,
        draftLog: null, setDraftLog: vi.fn(), provenance: null,
        voiceStreamingPhase: null, liveCaption: null,
    }),
    useAppCommandsState: () => ({ handleManualSubmit: vi.fn(), handleUpdateNote: vi.fn() }),
    useAppWeatherState: () => ({ weatherData: undefined, weatherStatus: 'idle', boundaryUnset: false, refetchWeather: vi.fn() }),
    useAppTrustState: () => ({ handleVerifyLog: vi.fn() }),
    useAppUiRuntime: () => ({ handleReset: vi.fn(), lastSavedLogSummary: [], lastSavedLogIds: [] }),
    useAppViewHelpers: () => ({ getTodayCounts: vi.fn(), getContextColorIndicator: vi.fn() }),
}));

vi.mock('../hooks/useAppRouterDerivations', () => ({
    useAppRouterDerivations: () => ({
        ownerDisplayName: 'Owner', operatorNameById: new Map(),
        todayDateKey: '2026-10-26', yesterdayDate: '2026-10-25', todayLogs: [],
        todayDayState: { closurePercent: 0, isClosed: true, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 },
        yesterdayDayState: { closurePercent: 0, isClosed: true, completedCount: 0, plannedCount: 0, pendingCount: 0, unverifiedCount: 0 },
        costSnapshot: { today: 0, week: 0, cropSoFar: 0, perAcreRunning: 0, spendVelocityWeek: 0, unverifiedToday: 0, unverifiedTotal: 0 },
        yesterdayCost: 0, selectedScopeCropIds: [], selectedScopePlotIds: [],
        getLogContextSnapshot: () => ({ cropName: '', plotName: '' }),
    }),
}));
vi.mock('../../session/FarmContext', () => ({ useFarmContext: () => ({ currentFarmId: null }) }));
vi.mock('../simpleRoutes', () => ({ SIMPLE_ROUTE_RENDERERS: [], SimpleRoutes: () => null }));
vi.mock('../mainView', () => ({
    renderReflectView: () => <div data-testid="app-body" />,
    renderCompareView: () => null,
    renderLogView: () => null,
}));
vi.mock('../MainViewTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../globalSheets', () => ({ renderGlobalSheets: () => null }));

import AppRouter from '../AppRouter';
import { WAIT_WORDS_DELAY_MS } from '../../../features/onboarding/firstRun/FirstRunWait';

const OWNER_FARM = { name: 'आर्वे शेती', role: 'PrimaryOwner' };

beforeEach(() => {
    h.prefs = {};
    h.loaded = true;
    h.voiceDoneSeen = [];
});
afterEach(cleanup);

const mount = async (props: React.ComponentProps<typeof AppRouter>) => {
    await act(async () => { render(<AppRouter {...props} />); });
};

describe('AppRouter — the first run after the farm (10 Dec: the shorter startup)', () => {
    // The PRIMARY owner: his card (the "farm ready" screen) is the first and only step of this visit.
    it('primary owner: the farm-ready card first - no permissions step, no story, no role welcome - then the app', async () => {
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.getByTestId('stub-first-record-card')).toBeInTheDocument();
        expect(screen.getByTestId('stub-first-record-card')).toHaveAttribute('data-doors', 'yes');
        // the card has no back: the step before it (his farm's name) is already saved on the server
        expect(screen.getByTestId('stub-first-record-card')).toHaveAttribute('data-has-back', 'no');
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
        expect(screen.queryByTestId('stub-role-welcome')).toBeNull();
        expect(screen.queryByTestId('app-body')).toBeNull();

        fireEvent.click(screen.getByText('first-record-later'));
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        // the story is NOT played in the visit that asked for the first record, and the permissions keys are never written
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
        expect(h.prefs).toEqual({ shramsafal_welcome_seen: true, shramsafal_first_record_card_v1_seen: true });
    });

    it('the NEXT visit of that owner offers the story once (it is still reachable), then goes straight in', async () => {
        h.prefs = { shramsafal_welcome_seen: true, shramsafal_first_record_card_v1_seen: true };
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.getByTestId('stub-voice-note')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-first-record-card')).toBeNull();
        fireEvent.click(screen.getByText('voice-done'));
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(h.prefs.shramsafal_welcome_voice_v1_seen).toBe(true);
        expect(h.prefs.shramsafal_permissions_granted).toBeUndefined();
    });

    it('a co-owner (a joiner) keeps the role welcome with his role line - and NO back - then gets the card without the doors', async () => {
        await mount({ firstRunFarm: { name: 'पवार मळा', role: 'SecondaryOwner' }, farmsKnown: true });
        expect(screen.getByTestId('stub-role-welcome')).toHaveAttribute('data-role', 'SecondaryOwner');
        expect(screen.getByTestId('stub-role-welcome')).toHaveAttribute('data-has-back', 'no');
        expect(screen.queryByTestId('stub-permissions')).toBeNull();
        fireEvent.click(screen.getByText('welcome-continue'));
        expect(screen.getByTestId('stub-first-record-card')).toHaveAttribute('data-doors', 'no');
        expect(screen.getByTestId('stub-first-record-card')).toHaveAttribute('data-has-back', 'yes');
        fireEvent.click(screen.getByText('first-record-later'));
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
    });

    it('a worker: the role welcome, then the app - no card, no permissions step, no story in the same visit', async () => {
        await mount({ firstRunFarm: { name: 'पवार मळा', role: 'Worker' }, farmsKnown: true });
        expect(screen.queryByTestId('stub-permissions')).toBeNull();
        fireEvent.click(screen.getByText('welcome-continue'));
        expect(screen.queryByTestId('stub-first-record-card')).toBeNull();
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(h.prefs).toEqual({ shramsafal_welcome_seen: true });
    });

    it('every seat hears the same story on a later visit: the router hands it nothing about ownership (founder 26 Nov, R1 §06)', async () => {
        for (const role of ['PrimaryOwner', 'SecondaryOwner', 'Worker', 'Mukadam']) {
            h.prefs = { shramsafal_welcome_seen: true };
            await mount({ firstRunFarm: { name: 'पवार मळा', role }, farmsKnown: true });
            expect(screen.getByTestId('stub-voice-note')).toHaveAttribute('data-props', 'onDone');
            cleanup();
        }
    });

    it('the permissions explainer is never a first-run step now - whatever the phone holds', async () => {
        for (const prefs of [{}, { shramsafal_permissions_granted: false }, { shramsafal_permissions_granted: true }]) {
            h.prefs = { ...prefs };
            await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
            expect(screen.queryByTestId('stub-permissions')).toBeNull();
            cleanup();
        }
    });

    it('no farm yet (0 farms, or only a request still waiting): no first-run step here - the doors are the screen', async () => {
        await mount({ firstRunFarm: null, farmsKnown: true });
        expect(screen.queryByTestId('stub-first-record-card')).toBeNull();
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
        expect(screen.queryByTestId('stub-role-welcome')).toBeNull();
        expect(h.prefs).toEqual({});
    });

    it('while the farm list has not answered, nothing is decided (no flash of a step)', async () => {
        await mount({ firstRunFarm: null, farmsKnown: false });
        expect(screen.getByTestId('first-run-wait')).toBeInTheDocument();
        expect(screen.queryByTestId('app-body')).toBeNull();
    });

    it('while the stored prefs have not been read, an installed user sees no step he passed long ago', async () => {
        h.loaded = false;
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.getByTestId('first-run-wait')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-first-record-card')).toBeNull();
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
    });

    // Round-2 review WAIT-1: the wait used to be an empty area with no words.
    it('a real wait says the app is opening (in Marathi) after a beat; a blink stays quiet', async () => {
        vi.useFakeTimers();
        try {
            await mount({ firstRunFarm: null, farmsKnown: false });
            const wait = screen.getByTestId('first-run-wait');
            expect(wait).toHaveAttribute('role', 'status');
            // A blink (an installed phone reading its prefs): no words flashed.
            expect(wait.textContent).toBe('');
            await act(async () => { vi.advanceTimersByTime(WAIT_WORDS_DELAY_MS - 1); });
            expect(screen.queryByTestId('first-run-wait-words')).toBeNull();
            await act(async () => { vi.advanceTimersByTime(1); });
            expect(screen.getByTestId('first-run-wait-words')).toHaveTextContent('उघडत आहे…');
            expect(wait.textContent).not.toMatch(/[A-Za-z]/);
        } finally {
            vi.useRealTimers();
        }
    });

    it('an installed user who passed the welcome and the old permissions step hears the story ONCE, then goes straight in (P11)', async () => {
        h.prefs = { shramsafal_permissions_granted: true, shramsafal_welcome_seen: true };
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.getByTestId('stub-voice-note')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-permissions')).toBeNull();
        fireEvent.click(screen.getByText('voice-done'));
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-role-welcome')).toBeNull();
        expect(h.prefs.shramsafal_welcome_voice_v1_seen).toBe(true);
    });

    // R1 04-A: the background sync redraws the router every 15 s; a new "finished" callback on each
    // redraw used to restart the voice note's player. The router hands the SAME callback every time.
    it('a redraw hands the story the SAME finished callback', async () => {
        h.prefs = { shramsafal_welcome_seen: true };
        let rerender: ReturnType<typeof render>['rerender'] = () => undefined;
        await act(async () => { ({ rerender } = render(<AppRouter firstRunFarm={OWNER_FARM} farmsKnown />)); });
        await act(async () => { rerender(<AppRouter firstRunFarm={{ ...OWNER_FARM }} farmsKnown />); });
        await act(async () => { rerender(<AppRouter firstRunFarm={{ ...OWNER_FARM }} farmsKnown />); });
        expect(h.voiceDoneSeen.length).toBeGreaterThanOrEqual(3);
        expect(new Set(h.voiceDoneSeen).size).toBe(1);
        fireEvent.click(screen.getByText('voice-done'));
        expect(h.prefs.shramsafal_welcome_voice_v1_seen).toBe(true);
    });

    it('an installed user who passed all three goes straight to the app (P11)', async () => {
        h.prefs = { shramsafal_permissions_granted: true, shramsafal_welcome_seen: true, shramsafal_welcome_voice_v1_seen: true };
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
        expect(screen.queryByTestId('stub-first-record-card')).toBeNull();
        expect(screen.queryByTestId('stub-voice-note')).toBeNull();
        expect(screen.queryByTestId('stub-role-welcome')).toBeNull();
    });

    it('an installed user who passed the welcome and the story but never the old permissions step is NOT sent there now', async () => {
        h.prefs = { shramsafal_welcome_seen: true, shramsafal_welcome_voice_v1_seen: true };
        await mount({ firstRunFarm: OWNER_FARM, farmsKnown: true });
        expect(screen.queryByTestId('stub-permissions')).toBeNull();
        expect(screen.getByTestId('app-body')).toBeInTheDocument();
    });
});
