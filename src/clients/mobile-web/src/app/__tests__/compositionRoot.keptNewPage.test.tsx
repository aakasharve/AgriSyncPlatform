// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review B002) — after an input was kept, a NEWLY OPENED mic page
 * starts clean: another plot, another tab or screen and back, the door another screen uses (`openLogFlow`), the ONE mic
 * (more for a day, and "बदला"), in the old voice flow and in v2. The result itself stays on the page he sent it from.
 * The real composition root, voice hook, navigation, log context, `SpeakHost`, log recorder and AI client run; the
 * app's data, commands and weather are stand-ins.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CROPS = vi.hoisted(() => [{
    id: 'grapes', name: 'द्राक्ष', iconName: 'Grapes', color: 'x',
    plots: [{ id: 'plot-1', name: 'पहिला' }, { id: 'plot-2', name: 'दुसरा' }],
}]);
const PROFILE = vi.hoisted(() => ({ activeOperatorId: 'op-1', operators: [], motors: [], waterResources: [], machineries: [] }));

vi.mock('../../i18n/LanguageContext', async () => {
    const { t } = await import('../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx, LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});
vi.mock('../hooks/useLogCommands', () => ({
    useLogCommands: () => ({ handleAutoSave: vi.fn(), handleManualSubmit: vi.fn(), handleFinalConfirm: vi.fn(), handleWizardSubmit: vi.fn(), handleUpdateNote: vi.fn(), service: {} }),
}));
vi.mock('../hooks/useAppData', () => ({
    useAppData: () => ({ crops: CROPS, farmerProfile: PROFILE, history: [], plannedTasks: [], isDemoMode: false, setHistory: vi.fn(), setPlannedTasks: vi.fn(), setCrops: vi.fn(), setFarmerProfile: vi.fn() }),
}));
vi.mock('../../features/profile/farmSetup/voiceSetupContext', () => ({ useVoiceSetupContext: () => ({ crops: CROPS, profile: PROFILE }) }));
vi.mock('../hooks/useTrustLayer', () => ({ useTrustLayer: () => ({}) }));
vi.mock('../hooks/useVoiceAutoSave', () => ({ useVoiceAutoSave: () => ({ sink: vi.fn(async () => false), voiceResult: null, saveChecked: vi.fn(), clearVoiceResult: vi.fn() }) }));
vi.mock('../../features/weather/useWeatherMonitor', () => ({ useWeatherMonitor: () => ({}) }));
vi.mock('../../features/location/hooks/useLocationCapture', () => ({ useLocationCapture: () => ({ captureLocation: async () => null }) }));
vi.mock('../../infrastructure/farmGeography', () => ({ BackendFarmGeographyClient: class {} }));
vi.mock('../../infrastructure/weather/FarmAnchoredWeatherService', () => ({ FarmAnchoredWeatherService: class {} }));
vi.mock('../../infrastructure/weather/BackendWeatherClient', () => ({ BackendWeatherClient: class {} }));

import { useAgriLogApp } from '../compositionRoot';
import { LogProvider } from '../context/LogContext';
import { FEATURE_FLAGS } from '../featureFlags';
import { SpeakHost } from '../../core/speak/SpeakHost';
import { requestSpeak, resetSpeakStoreForTests, type SpeakPurpose } from '../../core/speak/speakStore';
import { renderLogRecorder } from '../../core/navigation/logRecorder';
import { openLogFlow } from '../../core/navigation/openLogFlow';
import { LogEntryFlow } from '../../features/logs/components/entry/LogEntryFlow';
import type { AppRouterContext } from '../../core/navigation/routeContext';
import { setOfflineVoiceQueueGate } from '../../infrastructure/ai/offlineVoiceQueue';
import { getDatabase, resetDatabase } from '../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../infrastructure/storage/SessionStore';
import { agriSyncClient } from '../../infrastructure/api/AgriSyncClient';
import { resetVoiceJourneyForTests } from '../../infrastructure/voice/voiceJourneySignal';
import type { CropProfile, LogScope } from '../../types';

const FARM = '55555555-5555-4555-8555-555555555551';
const TYPED = 'आज द्राक्षाला पाणी दिलं';
const KEPT_WORDS = /तुम्ही लिहिलेलं फोनमध्ये सुरक्षित आहे/;
const plot = (id: string): LogScope => ({ selectedCropIds: ['grapes'], selectedPlotIds: [id], mode: 'single', applyPolicy: 'broadcast' });
const flags = FEATURE_FLAGS as { voiceFlowV2: boolean };
const releaseValue = flags.voiceFlowV2;

const live: { ctx: AppRouterContext | null } = { ctx: null };
const ctx = (): AppRouterContext => live.ctx!;

/** The log tab as the router draws it: the real crop -> plot -> mic flow, full screen, around the real recorder. */
const logEntryFlow = (now: AppRouterContext) => (
    <LogEntryFlow crops={CROPS as unknown as CropProfile[]} logScope={now.logScope} setLogScope={now.setLogScope} onChooseVoice={() => undefined}
        labourIntent={false} onBackToLabour={() => undefined} onClearLabourIntent={() => undefined} recordingSegment={null}
        onCancelSegment={() => undefined} fullScreen renderRecorder={hooks => renderLogRecorder(now, hooks)} />
);

/** The router's part that matters here: the log tab's recorder, and the ONE mic over every screen. */
const Router: React.FC<{ wholeFlow?: boolean }> = ({ wholeFlow = false }) => {
    const app = useAgriLogApp({ initialCrops: CROPS as unknown as CropProfile[], currentFarmId: FARM });
    const now = {
        ...app.voice, ...app.context, crops: CROPS, history: [], farmerProfile: PROFILE, farmRole: 'PrimaryOwner', lastSavedLogIds: [],
        handleReset: app.handleReset,
        currentRoute: app.navigation.currentRoute, setCurrentRoute: app.navigation.setCurrentRoute,
        mainView: app.navigation.mainView, setMainView: app.navigation.setMainView,
    } as unknown as AppRouterContext;
    live.ctx = now;
    const onLogTab = now.currentRoute === 'main' && now.mainView === 'log';
    return (
        <>
            {onLogTab && now.status !== 'processing' && now.isContextReady && <div data-testid="log-tab">{wholeFlow ? logEntryFlow(now) : renderLogRecorder(now)}</div>}
            <SpeakHost ctx={now} />
        </>
    );
};

const open = async () => {
    render(<LogProvider crops={CROPS as unknown as CropProfile[]}><Router /></LogProvider>);
    await act(async () => { ctx().setLogScope(plot('plot-1')); });
};
const typeOffline = async () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    await act(async () => { await ctx().handleTextReady(TYPED); });
};
const logTab = () => within(screen.getByTestId('log-tab'));
const speakScreen = () => within(screen.getByTestId('speak-screen'));
const clean = (page: ReturnType<typeof within>) => {
    expect(page.getByTestId('mic-ui')).toBeInTheDocument();
    expect(page.queryByText(KEPT_WORDS)).toBeNull();
    expect(page.queryByTestId('mic-kept')).toBeNull();
    expect(page.queryByTestId('mic-kept-saved')).toBeNull();
    expect(page.queryByTestId('mic-error')).toBeNull();
};

beforeEach(async () => {
    window.history.replaceState(null, '', '/');
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    SessionStore.setCurrentFarmId(FARM);
    resetVoiceJourneyForTests();
    resetSpeakStoreForTests();
    vi.spyOn(agriSyncClient, 'getConsent').mockResolvedValue({ fullHistoryJournal: true } as never);
});
afterEach(() => {
    cleanup();
    resetSpeakStoreForTests();
    setOfflineVoiceQueueGate(() => true);
    flags.voiceFlowV2 = releaseValue;
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    vi.restoreAllMocks();
});

describe.each([['v2 voice flow', true], ['old voice flow', false]])('a newly opened mic page starts clean (%s)', (_name, v2) => {
    beforeEach(() => { flags.voiceFlowV2 = v2; });

    it('the page he sent from keeps showing what happened to that input', async () => {
        await open();
        await typeOffline();
        expect(logTab().getByText(KEPT_WORDS)).toBeInTheDocument();
    });

    it('another plot', async () => {
        await open();
        await typeOffline();
        await act(async () => { ctx().setLogScope(plot('plot-2')); });
        clean(logTab());
    });

    it('another tab, then back on the log tab', async () => {
        await open();
        await typeOffline();
        await act(async () => { ctx().setMainView('reflect'); });
        await act(async () => { ctx().setMainView('log'); });
        clean(logTab());
    });

    it('another screen, then back', async () => {
        await open();
        await typeOffline();
        await act(async () => { ctx().setCurrentRoute('profile'); });
        await act(async () => { ctx().setCurrentRoute('main'); });
        clean(logTab());
    });

    it('the door another screen uses to open the recorder, for the very same plot', async () => {
        await open();
        await typeOffline();
        await act(async () => { openLogFlow(ctx(), { cropId: 'grapes', plotId: 'plot-1' }); });
        clean(logTab());
    });

    it.each([['more for the day', 'addToDay'], ['"बदला", the change to a saved entry', 'correctEntry']] as const)('the ONE mic: %s, for the very same plot', async (_label, purpose) => {
        await open();
        await typeOffline();
        await act(async () => {
            requestSpeak({ purpose: purpose as SpeakPurpose, context: { place: { cropId: 'grapes', plotId: 'plot-1' }, ...(purpose === 'correctEntry' && { logId: 'log-1' }) }, returnTo: { route: 'main', mainView: 'log' } });
        });
        clean(speakScreen());
        clean(logTab());
    });

    it('what is sent from the ONE mic is still answered on the ONE mic', async () => {
        await open();
        await act(async () => { requestSpeak({ purpose: 'addToDay', context: { place: { cropId: 'grapes', plotId: 'plot-1' } }, returnTo: { route: 'main', mainView: 'log' } }); });
        await typeOffline();
        expect(speakScreen().getByText(KEPT_WORDS)).toBeInTheDocument();
    });
});

describe('the log tab\'s two pages (v2): "प्लॉट बदला", then the mic page opened again for the same plot', () => {
    beforeEach(() => { flags.voiceFlowV2 = true; });

    it('the mic page he opens again starts clean', async () => {
        render(<LogProvider crops={CROPS as unknown as CropProfile[]}><Router wholeFlow /></LogProvider>);
        await act(async () => { ctx().setLogScope(plot('plot-1')); });
        await typeOffline();
        expect(screen.getByText(KEPT_WORDS)).toBeInTheDocument(); // back on the mic page he sent from

        await act(async () => { fireEvent.click(screen.getByTestId('flow-change-plot')); });
        await act(async () => { fireEvent.click(screen.getByTestId('flow-mic-bar')); });

        expect(screen.getByTestId('flow-mic-page')).toBeInTheDocument();
        expect(screen.queryByText(KEPT_WORDS)).toBeNull();
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    });
});
