// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — what the farmer sees when his input is KEPT but not understood yet
 * (offline, or the server failed). The waiting screen is replaced as soon as that answer comes, so the recorder itself
 * says "जतन झालं ✓" (the approved screen 4's mark) beside the kept message — only when this input's own 'kept' was sent,
 * which the save path does after the write. Typed words are called typed words, never "आवाज". The real hook, the real
 * `BackendAiClient` and the real recorder run; only the HTTP post is faked.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx, LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

import { useVoiceRecorder } from '../useVoiceRecorder';
import AudioRecorder from '../components/AudioRecorder';
import AudioRecorderStreaming from '../components/AudioRecorderStreaming';
import { VoiceLayer } from '../../logs/components/voiceFlowV2/VoiceLayer';
import { BackendAiClient } from '../../../infrastructure/ai/BackendAiClient';
import { OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE, setOfflineVoiceQueueGate } from '../../../infrastructure/ai/offlineVoiceQueue';
import { ONLINE_KEPT_MESSAGE } from '../../../infrastructure/voice/keptForLater';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { resetVoiceJourneyForTests } from '../../../infrastructure/voice/voiceJourneySignal';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';
import type { AudioData, CropProfile, FarmContext, FarmerProfile, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';

const FARM = '55555555-5555-4555-8555-555555555551';
const SOUND = new Blob([new Uint8Array([3, 3, 3, 3])], { type: 'audio/webm' });
const RECORDING: AudioData = { blob: SOUND, base64: 'AwMDAw==', mimeType: 'audio/webm', recordedAtUtc: '2026-12-05T08:00:00.000Z', encodedLive: true, durationMs: 20_000 };
const TYPED = 'आज द्राक्षाला पाणी दिलं';

const OFFLINE_VOICE_MR = 'आवाज फोनमध्ये सुरक्षित आहे. अजून समजलेलं नाही — चांगलं इंटरनेट मिळाल्यावर साथी समजून घेईल. सेट-अप केंद्र › आवाज नोंदी इथे दिसेल.';
const OFFLINE_TYPED_MR = 'तुम्ही लिहिलेलं फोनमध्ये सुरक्षित आहे. अजून समजलेलं नाही — चांगलं इंटरनेट मिळाल्यावर साथी समजून घेईल. सेट-अप केंद्र › आवाज नोंदी इथे दिसेल.';
const OFFLINE_TYPED_EN = 'What you typed is safe on this phone. It is not understood yet — Sathi will understand it once the internet is good. It waits in Setup › Voice notes.';
const SERVER_VOICE_MR = 'आवाज जतन आहे — साथी थोड्या वेळात समजून घेईल';
const SERVER_TYPED_MR = 'तुम्ही लिहिलेलं जतन आहे — साथी थोड्या वेळात समजून घेईल';
const SERVER_TYPED_EN = 'What you typed is kept — Sathi will understand it shortly';

const online = (v: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: v, configurable: true });
const httpError = (status: number, data: unknown = {}) => Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status, data } });

let post: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
    online(true);
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    SessionStore.setCurrentFarmId(FARM);
    resetVoiceJourneyForTests();
    setOfflineVoiceQueueGate(() => true);
    vi.spyOn(agriSyncClient, 'getConsent').mockResolvedValue({ fullHistoryJournal: true } as never);
    post = vi.spyOn(agriSyncClient.http, 'post');
});
afterEach(() => { cleanup(); lang.value = 'mr'; online(true); setOfflineVoiceQueueGate(() => true); vi.restoreAllMocks(); });

function hook() {
    return renderHook(() => useVoiceRecorder({
        currentLogContext: { selection: [{ farmId: FARM, cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
        logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
        hasActiveLogContext: true,
        crops: [] as CropProfile[],
        farmerProfile: { activeOperatorId: 'op-1', operators: [], motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile,
        setMode: vi.fn() as (m: InputMode) => void,
        parser: new BackendAiClient(),
        voicePreprocessor: { processBlobAsSingleBlob: vi.fn() } as unknown as VoicePreprocessor,
    }));
}
type Hook = ReturnType<typeof hook>;
const speak = async (h: Hook) => { await act(async () => { await h.result.current.handleAudioReady(RECORDING); }); };
const type = async (h: Hook) => { await act(async () => { await h.result.current.handleTextReady(TYPED); }); };
const jobs = () => getDatabase().pendingAiJobs.toArray();

/** The mic page after the answer came back: the recorder mounts anew with the hook's error, as the router draws it. */
const micPage = (h: Hook, Recorder: typeof AudioRecorderStreaming | typeof AudioRecorder = AudioRecorderStreaming, flowV2 = true) =>
    render(<Recorder onAudioCaptured={vi.fn()} onTextCaptured={vi.fn()} externalError={h.result.current.error} transcript={h.result.current.errorTranscript} flowV2={flowV2 ? { silenceHelp: true } : undefined} />);

describe.each([
    ['streaming recorder', AudioRecorderStreaming],
    ['batch recorder', AudioRecorder],
] as const)('kept offline (%s)', (_name, Recorder) => {
    it('a recording: written on the phone, then the calm offline words with "जतन झालं ✓" — no red box', async () => {
        online(false);
        const h = hook();
        await speak(h);

        expect(h.result.current.error).toBe(OFFLINE_SAVED_MESSAGE);
        expect((await jobs()).map(j => j.context.operation)).toEqual(['voice']);
        micPage(h, Recorder);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(OFFLINE_VOICE_MR);
        expect(screen.getByTestId('mic-kept-saved')).toHaveTextContent('जतन झालं ✓');
        expect(screen.queryByTestId('mic-error')).toBeNull();
    });

    it('typed words: written on the phone, then words about what he TYPED, with "जतन झालं ✓"', async () => {
        online(false);
        const h = hook();
        await type(h);

        expect((await jobs()).map(j => [j.context.operation, j.context.textTranscript])).toEqual([['text', TYPED]]);
        micPage(h, Recorder);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(OFFLINE_TYPED_MR);
        expect(screen.getByTestId('mic-kept')).not.toHaveTextContent('आवाज फोनमध्ये');
        expect(screen.getByTestId('mic-kept-saved')).toHaveTextContent('जतन झालं ✓');
    });
});

describe('kept after a server failure', () => {
    it('a recording: the calm voice words and the mark', async () => {
        post.mockRejectedValue(httpError(503));
        const h = hook();
        await speak(h);

        expect(h.result.current.error).toBe(ONLINE_KEPT_MESSAGE);
        micPage(h);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(SERVER_VOICE_MR);
        expect(screen.getByTestId('mic-kept-saved')).toBeInTheDocument();
    });

    it('typed words: the typed words and the mark, in the v2 flow and in the old screen\'s words', async () => {
        post.mockRejectedValue(httpError(503));
        const h = hook();
        await type(h);

        expect((await jobs()).map(j => j.context.operation)).toEqual(['text']);
        const v2 = micPage(h);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(SERVER_TYPED_MR);
        expect(screen.getByTestId('mic-kept-saved')).toBeInTheDocument();
        v2.unmount();

        micPage(h, AudioRecorderStreaming, false);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(SERVER_TYPED_MR);
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull(); // flow off: the old screen, no new part
    });

    it('English: what he typed, in English', async () => {
        lang.value = 'en';
        post.mockRejectedValue(httpError(503));
        const h = hook();
        await type(h);

        micPage(h);
        expect(screen.getByTestId('mic-kept')).toHaveTextContent(SERVER_TYPED_EN);
        expect(screen.getByTestId('mic-kept-saved')).toHaveTextContent('Saved ✓');
    });

    it('offline, old screen, typed words: today\'s red box, with the words about what he typed', async () => {
        lang.value = 'en';
        online(false);
        const h = hook();
        await type(h);

        micPage(h, AudioRecorderStreaming, false);
        expect(screen.getByTestId('mic-error')).toHaveTextContent(OFFLINE_TYPED_EN);
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    });
});

describe('the mark stands in the top right, where the approved screen draws it', () => {
    it('inside the voice layer it goes into the top row\'s right end', async () => {
        online(false);
        const h = hook();
        await speak(h);

        render(<VoiceLayer step="mic" placeLabel="द्राक्ष · प्लॉट १"><AudioRecorderStreaming onAudioCaptured={vi.fn()} externalError={h.result.current.error} flowV2={{ silenceHelp: true }} /></VoiceLayer>);

        expect(within(screen.getByTestId('voice-layer-top-right')).getByTestId('mic-kept-saved')).toHaveTextContent('जतन झालं ✓');
    });
});

describe('never "saved" when nothing was written', () => {
    it('the offline queue is closed (a change to a saved entry): nothing kept, no mark', async () => {
        online(false);
        setOfflineVoiceQueueGate(() => false);
        const h = hook();
        await speak(h);

        expect(h.result.current.error).toBe(OFFLINE_NOT_KEPT_MESSAGE);
        micPage(h);
        expect(screen.getByTestId('mic-error')).toBeInTheDocument();
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    });

    it('the write itself fails offline: no mark, even though an earlier input was kept', async () => {
        online(false);
        const h = hook();
        await type(h);
        vi.spyOn(getDatabase().pendingAiJobs, 'add').mockRejectedValue(new Error('QuotaExceededError'));
        await type(h);

        micPage(h);
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
        expect(screen.queryByTestId('mic-kept')).toBeNull();
    });

    it('a kept code with no \'kept\' of this input (nothing says it was written): no mark', async () => {
        const parser = { parseInput: vi.fn(async () => ({ success: false, error: OFFLINE_SAVED_MESSAGE })) };
        const h = renderHook(() => useVoiceRecorder({
            currentLogContext: null, logScope: { selectedCropIds: [], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
            hasActiveLogContext: false, crops: [], farmerProfile: { operators: [] } as unknown as FarmerProfile, setMode: vi.fn(), parser, voicePreprocessor: {} as VoicePreprocessor,
        }));
        await act(async () => { await h.result.current.handleTextReady(TYPED); });

        micPage(h as unknown as Hook);
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
        expect(screen.getByTestId('mic-error')).toHaveTextContent(OFFLINE_TYPED_MR); // today's box; still called typed
    });

    it('the server refuses the recording (not a kept answer): the red box, no mark', async () => {
        post.mockRejectedValue(httpError(400, { error: 'ShramSafal.InvalidCommand', message: 'no' }));
        const h = hook();
        await speak(h);

        micPage(h);
        expect(screen.getByTestId('mic-error')).toBeInTheDocument();
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    });

    it('the next input forgets the last mark', async () => {
        online(false);
        const h = hook();
        await speak(h);
        online(true);
        post.mockRejectedValue(httpError(400, { error: 'ShramSafal.InvalidCommand', message: 'no' }));
        await type(h);

        micPage(h);
        expect(screen.queryByTestId('mic-kept-saved')).toBeNull();
    });
});
