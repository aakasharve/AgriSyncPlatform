// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review B001) — the kept line and its "जतन झालं ✓" belong to the
 * LAST SENT input only. The moment he starts anything else (a recording, a cancel, a mic that will not open, the typing
 * sheet) they are gone, and they never stand in front of a new error. The real hook, the real `BackendAiClient` and
 * both real recorders run; only the microphone itself and the HTTP post are faked.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React, { useMemo } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mic = vi.hoisted(() => ({
    stream: { getTracks: () => [{ stop: () => undefined }] } as unknown as MediaStream,
    start: vi.fn(),
}));
vi.mock('../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../i18n/translations');
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => t(k, 'mr') });
    return { useLanguage: ctx, useOptionalLanguage: ctx, LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});
vi.mock('../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    StreamingPcmRecorder: class {
        liveStream: MediaStream | null = null;
        start = async () => { await mic.start(); this.liveStream = mic.stream; };
        stop = async () => { this.liveStream = null; return { pcm: new Float32Array(0), sampleRate: 16000, durationMs: 0 }; };
    },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import AudioRecorder from '../components/AudioRecorder';
import AudioRecorderStreaming from '../components/AudioRecorderStreaming';
import { MIC_INSTRUCTION, REC_WORDS } from '../components/recorder/recorderWords';
import type { RecorderFlowV2 } from '../components/recorder/flowV2Types';
import { BackendAiClient } from '../../../infrastructure/ai/BackendAiClient';
import { setOfflineVoiceQueueGate } from '../../../infrastructure/ai/offlineVoiceQueue';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { resetVoiceJourneyForTests } from '../../../infrastructure/voice/voiceJourneySignal';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';
import type { CropProfile, FarmContext, FarmerProfile, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';

const FARM = '55555555-5555-4555-8555-555555555551';
const TYPED = 'आज द्राक्षाला पाणी दिलं';

class FakeMediaRecorder {
    static isTypeSupported() { return false; } // the streaming recorder then keeps its own samples
    state = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
}
class FakeAudioContext {
    createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData: () => undefined }; }
    close() { return Promise.resolve(); }
}

const getUserMedia = vi.fn();
const online = (v: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: v, configurable: true });
const micBroken = () => {
    const err = Object.assign(new Error('mic busy'), { name: 'NotReadableError' });
    mic.start.mockRejectedValue(err);
    getUserMedia.mockRejectedValue(err);
};

beforeEach(async () => {
    online(true);
    mic.start.mockReset().mockResolvedValue(undefined);
    getUserMedia.mockReset().mockResolvedValue(mic.stream);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    SessionStore.setCurrentFarmId(FARM);
    resetVoiceJourneyForTests();
    setOfflineVoiceQueueGate(() => true);
    vi.spyOn(agriSyncClient, 'getConsent').mockResolvedValue({ fullHistoryJournal: true } as never);
});
afterEach(() => { cleanup(); online(true); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Recorder = typeof AudioRecorderStreaming | typeof AudioRecorder;
const api: { voice: ReturnType<typeof useVoiceRecorder> | null } = { voice: null };

/** The mic page as the router draws it: the real recorder on the real hook; the waiting screen replaces it. */
const MicPage: React.FC<{ Recorder: Recorder; flowV2?: RecorderFlowV2 }> = ({ Recorder, flowV2 }) => {
    const parser = useMemo(() => new BackendAiClient(), []);
    const voice = useVoiceRecorder({
        currentLogContext: { selection: [{ farmId: FARM, cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
        logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
        hasActiveLogContext: true,
        crops: [] as CropProfile[],
        farmerProfile: { activeOperatorId: 'op-1', operators: [], motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile,
        setMode: (() => undefined) as (m: InputMode) => void,
        parser,
        voicePreprocessor: {} as VoicePreprocessor,
    });
    api.voice = voice;
    if (voice.status === 'processing') return <div data-testid="waiting" />;
    return <Recorder onAudioCaptured={voice.handleAudioReady} onTextCaptured={voice.handleTextReady} externalError={voice.error} transcript={voice.errorTranscript} flowV2={flowV2} />;
};

const keptOffline = async () => {
    online(false);
    await act(async () => { await api.voice!.handleTextReady(TYPED); });
};
const keptByServer = async () => {
    vi.spyOn(agriSyncClient.http, 'post').mockRejectedValue(Object.assign(new Error('503'), { isAxiosError: true, response: { status: 503, data: {} } }));
    await act(async () => { await api.voice!.handleTextReady(TYPED); });
};
const tapMic = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: MIC_INSTRUCTION })); }); };
const gone = () => {
    expect(screen.queryByTestId('mic-kept')).toBeNull();
    expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    expect(screen.queryByText(/सुरक्षित आहे|जतन आहे/)).toBeNull();
};

describe.each([
    ['streaming recorder', AudioRecorderStreaming as Recorder],
    ['batch recorder', AudioRecorder as Recorder],
])('the kept line belongs to the last sent input only (%s)', (_name, Rec) => {
    describe.each([
        ['v2 flow', { silenceHelp: true } as RecorderFlowV2],
        ['old flow', undefined],
    ])('%s', (_flow, flowV2) => {
        it.each([['offline', keptOffline], ['after a server failure', keptByServer]] as const)('kept %s, then a new recording he cancels: only "cancelled" is said', async (_how, keep) => {
            render(<MicPage Recorder={Rec} flowV2={flowV2} />);
            await keep();
            expect(screen.getByText(/सुरक्षित आहे|जतन आहे/)).toBeInTheDocument(); // the result of THAT input is shown

            await tapMic();
            await act(async () => { fireEvent.click(screen.getByTestId('mic-cancel')); });

            expect(screen.getByTestId('mic-cancelled')).toBeInTheDocument();
            gone();
            expect(screen.queryByTestId('mic-error')).toBeNull();
        });

        it.each([['offline', keptOffline], ['after a server failure', keptByServer]] as const)('kept %s, then a mic that will not open: the mic error is said, nothing stale', async (_how, keep) => {
            render(<MicPage Recorder={Rec} flowV2={flowV2} />);
            await keep();
            micBroken();

            await tapMic();

            expect(screen.getByTestId('mic-error')).toHaveTextContent(REC_WORDS.micError);
            gone();
        });

        it('kept, then he opens the typing sheet: the line goes and does not come back when he closes it', async () => {
            render(<MicPage Recorder={Rec} flowV2={flowV2} />);
            await keptByServer();

            await act(async () => { fireEvent.click(screen.getByTestId('typed-link')); });
            gone();
            await act(async () => { fireEvent.click(screen.getByTestId('typed-close')); });
            gone();
        });
    });
});
