import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CropProfile, InputMode } from '../types';
import type { VoiceDraftSink } from '../features/voice/useVoiceRecorder.types';
import { useVoiceAutoSave } from './hooks/useVoiceAutoSave';
import { useWaitingNoteAutoSave } from './hooks/useWaitingNoteAutoSave';
import { useOptionalFarmContext } from '../core/session/FarmContext';
import { addAutoSaveNotice } from '../features/voiceDiary/waiting/autoSaveNotices';
// Lane MIC-1 — a parse spoken for a purpose that keeps it unsaved (a correction) goes back to that screen, not to the auto-save.
import { correctionEntryNow, mayKeepOffline, withSpeakPurpose } from '../core/speak/speakFlow';
import { setOfflineVoiceDayProvider, setOfflineVoiceQueueGate, setOfflineVoiceSourceProvider } from '../infrastructure/ai/offlineVoiceQueue';
import { speakAddedFromNow, speakDayNow } from '../core/speak/speakStore';
import { setCorrectionParseContext } from '../infrastructure/ai/correctionParseContext';

// Feature Controllers
import { useAppNavigation } from './hooks/useAppNavigation';
import { useAppData } from './hooks/useAppData';
import { useTrustLayer } from './hooks/useTrustLayer';
import { useLogCommands } from './hooks/useLogCommands';

// Existing Hooks (Preserved)
import { useVoiceRecorder } from '../features/voice/useVoiceRecorder';
import { useRetireKeptOnNewPage } from '../features/voice/keptInput';
import { useWeatherMonitor } from '../features/weather/useWeatherMonitor';
import { useLocationCapture } from '../features/location/hooks/useLocationCapture';
import { useLogContext } from './context/LogContext';
import { BackendAiClient } from '../infrastructure/ai/BackendAiClient';
import { BackendFarmGeographyClient } from '../infrastructure/farmGeography';
import { FarmAnchoredWeatherService } from '../infrastructure/weather/FarmAnchoredWeatherService';
import { BackendWeatherClient } from '../infrastructure/weather/BackendWeatherClient';
import { VoicePreprocessor } from '../infrastructure/voice/VoicePreprocessor';
import { useVoiceSetupContext } from '../features/profile/farmSetup/voiceSetupContext';
import type { LastSavedLogSummaryItem } from './uiRuntimeTypes';
// FEEL-1 — the toast owner: the outcome buzz is attached to the call that asks for a message (never to a render or a timeout).
import { toastFromGlobalDetail, useFeelToast } from '../shared/hooks/useFeel';
import { isFirstRecordOnPhone } from '../features/onboarding/firstRun/firstRecordGate';

export interface AgriLogAppConfig {
    initialCrops: CropProfile[];
    currentFarmId?: string | null;
    currentFarmName?: string | null;
}

const GLOBAL_TOAST_EVENT = 'agrisync:toast';
// Lane E1 — 'partial' too: the "बदला" screen's save says what reached no server in the same colour the old form did.
// FEEL-1 — `quiet`: raised by a background worker (not by a tap), so the message is shown but not felt.
type GlobalToastDetail = { message: string; type: 'success' | 'error' | 'partial'; quiet?: boolean };

export const useAgriLogApp = ({ initialCrops, currentFarmId, currentFarmName }: AgriLogAppConfig) => {
    // --- 0. UI GLOBAL STATE (Hoisted) ---
    // `'partial'` — see ActionToast. A partly-skipped save is neither a success
    // nor a failure, and rendering it as either teaches the farmer something
    // untrue about a record that is sitting safely on their phone.
    const [toast, setToast] = useFeelToast();
    const [lastSavedLogSummary, setLastSavedLogSummary] = useState<LastSavedLogSummaryItem[]>([]);
    const [lastSavedLogIds, setLastSavedLogIds] = useState<string[]>([]);
    const [mode, setMode] = useState<InputMode>('voice');

    // --- 1. CORE NAVIGATION ---
    const navigation = useAppNavigation();

    // --- 2. GLOBAL LOG CONTEXT (Scope) ---
    const context = useLogContext();
    const {
        logScope, setLogScope, currentLogContext, hasActiveLogContext,
        activeCropId, activePlotId
    } = context;

    // --- 3. APP DATA ---
    const appData = useAppData({
        initialCrops,
        onNewPlotDetected: (newPlotId, parentCropId) => {
            console.log(`🌱 Auto-selecting new plot: ${newPlotId}`);
            setLogScope({
                selectedCropIds: [parentCropId],
                selectedPlotIds: [newPlotId],
                mode: 'single',
                applyPolicy: 'broadcast'
            });
            navigation.setMainView('log');
        }
    });

    // --- INFRASTRUCTURE ---
    const parser = useMemo(() => new BackendAiClient(), []);
    const voicePreprocessor = useMemo(() => new VoicePreprocessor(), []);
    const farmGeography = useMemo(() => new BackendFarmGeographyClient(), []);
    const weatherProvider = useMemo(
        () => {
            const getCurrentFarmId = () => currentFarmId ?? null;
            const backendClient = new BackendWeatherClient(getCurrentFarmId);
            return new FarmAnchoredWeatherService(backendClient, farmGeography, getCurrentFarmId);
        },
        [currentFarmId, farmGeography],
    );

    // --- 4. VOICE RECORDER (Producer) ---
    // PLR-D10 I13 — the voice auto-save is built after the commands it calls (step 5b), so the recorder
    // reaches it through this ref. Until it is set, the hand-off declines and the review form is used.
    const voiceDraftSink = useRef<VoiceDraftSink | null>(null);
    // spec: repair D-9 (P9) - the voice parse's farm context (motors, sources, machines, each plot's method and motor) comes from the OPEN farm's set once
    // the server has sent it; until then the phone profile goes as before. The AI call's shape is unchanged (infrastructure/ai is not edited).
    const voiceSetup = useVoiceSetupContext(currentFarmId, appData.farmerProfile, appData.crops);
    const voice = useVoiceRecorder({
        currentLogContext,
        hasActiveLogContext,
        crops: voiceSetup.crops,
        farmerProfile: voiceSetup.profile,
        setMode: (newMode: InputMode) => {
            setMode(newMode);
            if (newMode === 'voice') navigation.setMainView('log');
        },
        parser,
        logScope,
        voicePreprocessor,
        onVoiceDraft: (draft, provenance, recording) => voiceDraftSink.current?.(draft, provenance, recording) ?? Promise.resolve(false),
    });
    // spec plr-d10 (review B002) — another screen, tab or plot is a newly opened mic page: an earlier input's kept line stays behind.
    useRetireKeptOnNewPage([navigation.currentRoute, navigation.mainView, ...logScope.selectedCropIds, ...logScope.selectedPlotIds].join('|'));

    // --- 5. COMMANDS (Consumer) ---
    const commands = useLogCommands({
        hasActiveLogContext,
        logScope,
        setLogScope, // Added for Context Switching
        crops: appData.crops,
        farmerProfile: appData.farmerProfile,
        history: appData.history,
        plannedTasks: appData.plannedTasks,
        isDemoMode: appData.isDemoMode,
        setHistory: appData.setHistory, // Unified History Setter
        setMockHistory: appData.setMockHistory,
        setRealHistory: appData.setRealHistory,
        setPlannedTasks: appData.setPlannedTasks,
        setToast,
        setLastSavedLogSummary,
        setLastSavedLogIds,
        setError: voice.setError,
        setDraftLog: voice.setDraftLog,
        setRecordingSegment: voice.setRecordingSegment,
        setMode,
        setMainView: navigation.setMainView,
        setStatus: voice.setStatus,
        weatherProvider,
        // spec: 2026-07-13-labour-attendance-approval-design (Task 3.5)
        logIntent: navigation.logIntent,
        setCurrentRoute: navigation.setCurrentRoute,
        setLastLabourLogIds: navigation.setLastLabourLogIds
    });

    // --- 5b. VOICE AUTO-SAVE (PLR-D10 I13) ---
    const autoSave = useVoiceAutoSave({
        handleAutoSave: commands.handleAutoSave,
        logIntent: navigation.logIntent,
        setStatus: voice.setStatus,
        farmId: currentFarmId ?? null,
        // Repair R1-g 1d (founder Q-A, 27 Nov: "Save after बरोबर") — the farm's first record on this phone waits for "बरोबर".
        isFirstRecord: isFirstRecordOnPhone,
        // plr-d10-ai-s6 (D13) — a parse held for his check is kept with the place he had chosen before speaking.
        logScope,
    });
    // --- 5c. WAITING NOTES SAVE BY THEMSELVES (R18 W3.2, founder D-240 = B) ---
    // An understood offline note is saved through the same checked save, with its own once-key; the same first-record gate.
    const farmCtx = useOptionalFarmContext();
    useWaitingNoteAutoSave({
        farmId: currentFarmId ?? null,
        oneFarm: (farmCtx?.farms.length ?? 0) <= 1, // the same rule as the आवाज नोंदी list (`useWaitingVoiceNotes`)
        crops: appData.crops,
        saveChecked: autoSave.saveChecked,
        isFirstRecord: isFirstRecordOnPhone,
        // R18 W3.3 — the speaker is told on home: saved (look once and पक्कं करा) or refused (why; the note is kept).
        onOutcome: outcome => { void addAutoSaveNotice(outcome, currentFarmId ?? null); },
    });
    const { setStatus: setVoiceStatus } = voice;
    useEffect(() => { voiceDraftSink.current = withSpeakPurpose(autoSave.sink, { setStatus: setVoiceStatus }); }, [autoSave.sink, setVoiceStatus]);
    // Lane RF2 fix pass (review B004) — a correction's words are never kept offline (they would come back as a new log).
    useEffect(() => { setOfflineVoiceQueueGate(mayKeepOffline); }, []);
    // Lane OF (D-60) — words kept offline remember the past day he chose, so they are saved on it later.
    useEffect(() => { setOfflineVoiceDayProvider(speakDayNow); setOfflineVoiceSourceProvider(speakAddedFromNow); }, []);
    // Lane AI-2 (F71) — a correction's words are parsed against the entry they change ("X नाही, Y" = X becomes Y).
    const historyRef = useRef(appData.history);
    historyRef.current = appData.history;
    useEffect(() => { setCorrectionParseContext(() => correctionEntryNow(historyRef.current)); }, []);
    const { clearVoiceResult } = autoSave;
    // Leaving the result (मागे, आणखी सांगा, a new recording) drops it, so it can never stand in for a later save.
    const handleReset = () => { voice.handleResetVoice(); clearVoiceResult(); };

    useEffect(() => {
        const handleGlobalToast = (event: Event) => {
            // The same two checks as before (a non-blank message, one of the three types) now live in `toastFromGlobalDetail`
            // so `quiet` is tested in one place; a message with neither is ignored exactly as it was.
            const next = toastFromGlobalDetail((event as CustomEvent<GlobalToastDetail>).detail);
            if (next) setToast(next);
        };

        window.addEventListener(GLOBAL_TOAST_EVENT, handleGlobalToast as EventListener);
        return () => window.removeEventListener(GLOBAL_TOAST_EVENT, handleGlobalToast as EventListener);
    }, [setToast]); // `setToast` is one stable callback for the life of the hook (`useFeelToast`), so this still subscribes once

    // --- 6. WEATHER ---
    // Consent-gated device GPS for weather when a farm has no drawn centre.
    // captureLocation() self-gates on the recorded gps_consent (returns null
    // unless granted), so device weather is DPDP-consent respecting.
    const { captureLocation } = useLocationCapture();
    const getDeviceLocation = useCallback(async (): Promise<{ lat: number; lon: number } | null> => {
        const loc = await captureLocation();
        return loc ? { lat: loc.latitude, lon: loc.longitude } : null;
    }, [captureLocation]);

    const weather = useWeatherMonitor({
        farmerProfile: appData.farmerProfile,
        crops: appData.crops,
        setCrops: appData.setCrops,
        hasActiveLogContext,
        activeCropId: activeCropId ?? null,
        activePlotId: activePlotId ?? null,
        activeFarmId: currentFarmId ?? null,
        setError: voice.setError,
        provider: weatherProvider,
        farmGeography,
        getDeviceLocation,
        farmName: currentFarmName ?? undefined,
    });

    // --- 7. TRUST LAYER ---
    const trust = useTrustLayer({
        farmerProfile: appData.farmerProfile,
        setFarmerProfile: appData.setFarmerProfile,
        setHistory: appData.setHistory, // Unified History Setter
        setMockHistory: appData.setMockHistory,
        setRealHistory: appData.setRealHistory,
        // WAVE-1.4 (spec: dfes-companion-2026-07-11): an approval that cannot
        // be queued must say so out loud, not vanish.
        setToast,
        isDemoMode: appData.isDemoMode
    });

    // --- 8. GLUE & SIDE EFFECTS ---
    useEffect(() => {
        if (!hasActiveLogContext) {
            voice.handleResetVoice();
            clearVoiceResult();
            const resetModeHandle = window.setTimeout(() => setMode('voice'), 0);
            return () => window.clearTimeout(resetModeHandle);
        }
        return undefined;
        // Intentionally keyed on hasActiveLogContext only; `voice` is a fresh
        // object each render and would re-fire this reset every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasActiveLogContext]);

    return {
        // Feature States
        navigation,
        context,
        data: appData,
        voice: { ...voice, mode, setMode, voiceResult: autoSave.voiceResult, saveCheckedDraft: autoSave.saveChecked },
        weather,
        commands,
        trust,

        // UI Globals
        toast,
        setToast,
        lastSavedLogSummary,
        lastSavedLogIds,

        // Handlers that cross domains
        handleReset,
    };
};
