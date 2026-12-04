// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — the LIVE road, which is also "send it anyway" on the
 * phone's own nothing-heard card: the recording goes through the real `BackendAiClient` (only the HTTP post is faked) and
 * the server answers that nothing could be heard. Nothing is saved, no question is asked about it, its clip is not
 * "parsed", and the recorder says plainly that nothing was heard, with his recording and the mic. Irrelevant talk that
 * was heard keeps its behaviour.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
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
import { nothingHeardWords } from '../components/recorder/recorderWords';
import { BackendAiClient } from '../../../infrastructure/ai/BackendAiClient';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { resetPlaybackSwitchForTests } from '../../logs/components/voiceResult/playbackSwitch';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';
import type { AudioData, CropProfile, FarmContext, FarmerProfile, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';

const FARM = '55555555-5555-4555-8555-555555555551';
const CLIP = 'clip-sent-anyway';
const SOUND = new Blob([new Uint8Array([3, 3, 3, 3])], { type: 'audio/webm' });
/** What the recorder hands on when he taps "send it anyway": the kept clip's own id travels with it. */
const SENT_ANYWAY: AudioData = { blob: SOUND, base64: 'AwMDAw==', mimeType: 'audio/webm', recordedAtUtc: '2026-12-04T08:00:00.000Z', encodedLive: true, durationMs: 20_000, clipId: CLIP };

const EMPTY_PARTS = { cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [], missingSegments: [] };
const SILENT = { summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '', ...EMPTY_PARTS };
const TALK = { summary: 'शेतीचं काम नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: 'आज क्रिकेट छान झालं', ...EMPTY_PARTS };
const answer = (parsedLog: unknown) => ({ data: { parsedLog, confidence: 0.9, fieldConfidences: {}, suggestedAction: 'AutoSave', modelUsed: 'm', promptVersion: 'v1', providerUsed: 'Sarvam', fallbackUsed: false, latencyMs: 5, validationOutcome: 'Passed', sourceAiJobId: 'job-1' } });

let post: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    SessionStore.setCurrentFarmId(FARM);
    resetPlaybackSwitchForTests();
    vi.spyOn(agriSyncClient, 'getConsent').mockResolvedValue({ fullHistoryJournal: true } as never);
    post = vi.spyOn(agriSyncClient.http, 'post');
    // the clip the phone's nothing-heard card kept (`keepUnheard`)
    await getDatabase().voiceClips.put({
        id: CLIP, farmId: FARM, recordedAtUtc: SENT_ANYWAY.recordedAtUtc, durationMs: 20_000, mimeType: 'audio/webm', sizeBytes: SOUND.size, localBlob: SOUND,
        status: 'recorded', retentionPolicy: 'processing_30d', expiresAtUtc: '2027-01-03T08:00:00.000Z', createdAt: SENT_ANYWAY.recordedAtUtc, updatedAt: SENT_ANYWAY.recordedAtUtc,
    } as never);
});
afterEach(() => { cleanup(); lang.value = 'mr'; vi.restoreAllMocks(); });

function hook() {
    const onVoiceDraft = vi.fn(async () => true);
    const setMode = vi.fn() as (m: InputMode) => void;
    const rendered = renderHook(() => useVoiceRecorder({
        currentLogContext: { selection: [{ farmId: FARM, cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
        logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
        hasActiveLogContext: true,
        crops: [] as CropProfile[],
        farmerProfile: { activeOperatorId: 'op-1', operators: [], motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile,
        setMode,
        parser: new BackendAiClient(),
        voicePreprocessor: { processBlobAsSingleBlob: vi.fn() } as unknown as VoicePreprocessor,
        onVoiceDraft,
    }));
    return { ...rendered, onVoiceDraft, setMode };
}
const send = async (h: ReturnType<typeof hook>) => { await act(async () => { await h.result.current.handleAudioReady(SENT_ANYWAY); }); };
const clip = () => getDatabase().voiceClips.get(CLIP);

describe('the server answers "nothing could be heard" to a recording he sent anyway', () => {
    it('saves nothing, asks nothing, shows no quote and no old form, and the clip is not "parsed"', async () => {
        post.mockResolvedValue(answer(SILENT));
        const h = hook();

        await send(h);

        expect(post).toHaveBeenCalledTimes(1);
        expect(h.onVoiceDraft).not.toHaveBeenCalled();
        expect(h.result.current.draftLog).toBeNull();
        expect(h.result.current.status).toBe('idle');
        expect(h.result.current.errorTranscript || undefined).toBeUndefined();
        expect(h.setMode).not.toHaveBeenCalled();
        expect((await clip())?.status).toBe('recorded');
        expect((await clip())?.localBlob).toBeDefined();
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
        expect(await getDatabase().logs.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
    });

    it('a question the answer carries about it is never asked: there is nothing it could be about', async () => {
        post.mockResolvedValue(answer({ ...SILENT, questionsForUser: [{ id: 'q', type: 'CONTEXT_CHECK', target: 'GENERAL', text: 'हे पाणी पिकाला होतं का?' }] }));
        const h = hook();

        await send(h);

        expect(h.result.current.clarificationNeeded).toBeNull();
        expect(h.result.current.error).toBeTruthy();
    });

    it.each([
        ['mr', 'streaming', AudioRecorderStreaming], ['en', 'streaming', AudioRecorderStreaming], ['mr', 'batch', AudioRecorder],
    ] as const)('%s, %s recorder: says nothing was heard, with his recording and the mic — no red box, no "send"', async (language, _name, Recorder) => {
        lang.value = language;
        const words = nothingHeardWords(language);
        post.mockResolvedValue(answer(SILENT));
        const h = hook();
        await send(h);

        render(<Recorder onAudioCaptured={vi.fn()} externalError={h.result.current.error} transcript={h.result.current.errorTranscript} flowV2={{ silenceHelp: true }} />);

        const card = screen.getByTestId('nothing-heard-answer');
        expect(card).toHaveTextContent(words.title);
        await waitFor(() => expect(card).toHaveTextContent(words.kept));
        expect(await screen.findByTestId('nothing-heard-play')).toBeInTheDocument();
        expect(screen.getByTestId('nothing-heard-answer-again')).toHaveTextContent(words.again);
        expect(screen.queryByTestId('mic-error')).toBeNull();
        expect(screen.queryByTestId('nothing-understood')).toBeNull();
        expect(screen.queryByTestId('nu-meter')).toBeNull();
        expect(screen.queryByTestId('nothing-heard-send')).toBeNull();
        expect(card).not.toHaveTextContent(words.notSent);
        expect(document.body.textContent).not.toMatch(/“\s*”|""/);
        expect(document.body.textContent).not.toContain('voice.nothing_heard');
    });
});

describe('irrelevant talk that was heard keeps its behaviour', () => {
    it('the server\'s own line with his words; the clip "parsed"; no nothing-heard card', async () => {
        post.mockResolvedValue(answer(TALK));
        const h = hook();

        await send(h);

        expect(h.result.current.error).toBe(TALK.summary);
        expect(h.result.current.errorTranscript).toBe(TALK.fullTranscript);
        expect((await clip())?.status).toBe('parsed');
        render(<AudioRecorderStreaming onAudioCaptured={vi.fn()} externalError={h.result.current.error} transcript={h.result.current.errorTranscript} flowV2={{ silenceHelp: true }} />);
        expect(screen.getByTestId('nothing-understood')).toHaveTextContent(TALK.fullTranscript);
        expect(screen.queryByTestId('nothing-heard-answer')).toBeNull();
    });
});
