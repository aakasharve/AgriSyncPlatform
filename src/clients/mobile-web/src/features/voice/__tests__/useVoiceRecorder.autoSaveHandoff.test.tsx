// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — the recorder hands a parsed RECORDING to the
 * voice auto-save. Lane L6b (founder design `sendTyped`): what he TYPES to Sathi goes there too, marked typed and
 * carrying no recording. Any parse the auto-save declines keeps today's review form (nothing he said is ever lost).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('../../../infrastructure/ai/TranscribeStreamConsumer', () => ({
    TranscribeStreamConsumer: class {
        consume = vi.fn(() => (async function* () { /* no events */ })());
    },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import { brainWait } from '../../../shared/utils/brainWait';
import type { VoiceDraftSink } from '../useVoiceRecorder.types';
import type { VoiceParserPort, VoiceParseResult } from '../../../application/ports';
import type { AgriLogResponse, AudioData, CropProfile, FarmerProfile, FarmContext, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';

const PARSE = {
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], inputs: [], machinery: [],
    activityExpenses: [], missingSegments: [], questionsForUser: [],
    labour: [{ id: 'l1', type: 'HIRED', count: 4 }], fullTranscript: 'चार मजूर आले',
} as unknown as AgriLogResponse;

const AUDIO: AudioData = {
    blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
    base64: 'AQIDBA==',
    mimeType: 'audio/webm',
    recordedAtUtc: '2026-10-26T05:00:00.000Z',
} as AudioData;

const parser = (): VoiceParserPort => ({
    parseInput: vi.fn(async (): Promise<VoiceParseResult> => ({ success: true, data: PARSE, provenance: { source: 'ai', timestamp: 'T' } })),
} as unknown as VoiceParserPort);

// The heavy pre-processing falls back to the raw clip (as it does when the worklet is unavailable).
const preprocessor = { processBlobAsSingleBlob: vi.fn(async () => { throw new Error('no worklet in tests'); }) } as unknown as VoicePreprocessor;

const props = (onVoiceDraft: VoiceDraftSink | undefined, setMode = vi.fn() as (m: InputMode) => void) => ({
    currentLogContext: { selection: [{ farmId: 'farm-1', cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
    logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
    hasActiveLogContext: true,
    crops: [{ id: 'grapes', name: 'Grapes', plots: [] } as unknown as CropProfile],
    farmerProfile: { activeOperatorId: 'op-1', operators: [] } as unknown as FarmerProfile,
    setMode,
    parser: parser(),
    voicePreprocessor: preprocessor,
    onVoiceDraft,
});

describe('useVoiceRecorder → voice auto-save hand-off', () => {
    beforeEach(() => {
        Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
    });

    it('a parsed RECORDING goes to the auto-save with the recording it came from; no review form opens', async () => {
        const sink = vi.fn<VoiceDraftSink>(async () => true);
        const setMode = vi.fn();
        const { result } = renderHook(() => useVoiceRecorder(props(sink, setMode)));
        await act(async () => { await result.current.handleAudioReady(AUDIO); });

        expect(sink).toHaveBeenCalledTimes(1);
        const [draft, , recording] = sink.mock.calls[0];
        expect(draft.fullTranscript).toBe('चार मजूर आले');
        expect(recording.recordedAtUtc).toBe(AUDIO.recordedAtUtc);
        expect(result.current.draftLog).toBeNull();
        expect(setMode).not.toHaveBeenCalledWith('manual');
    });

    it('a parse the auto-save DECLINES lands in today\'s review form, untouched', async () => {
        const sink = vi.fn<VoiceDraftSink>(async () => false);
        const setMode = vi.fn();
        const { result } = renderHook(() => useVoiceRecorder(props(sink, setMode)));
        await act(async () => { await result.current.handleAudioReady(AUDIO); });

        expect(sink).toHaveBeenCalledTimes(1);
        expect(result.current.draftLog?.fullTranscript).toBe('चार मजूर आले');
        expect(setMode).toHaveBeenCalledWith('manual');
        expect(result.current.status).toBe('idle');
    });

    it('founder 7 Dec: with the brain scene on screen, the review form waits until the brain has filled', async () => {
        let answer!: () => void;
        const waiting = new Promise<void>(resolve => { answer = resolve; });
        const sink = vi.fn<VoiceDraftSink>(async () => { await waiting; return false; });
        const view = renderHook(() => useVoiceRecorder(props(sink)));
        let run!: Promise<unknown>;
        await act(async () => { run = view.result.current.handleAudioReady(AUDIO); });
        expect(view.result.current.status).toBe('processing');
        brainWait.begin(8800); // the scene is up while the words are being understood
        await act(async () => { answer(); await run; });

        expect(view.result.current.draftLog?.fullTranscript).toBe('चार मजूर आले'); // nothing is lost while it waits
        expect(view.result.current.status).toBe('processing');
        act(() => { brainWait.full(); });
        expect(view.result.current.status).toBe('idle');
        view.unmount();
        brainWait.end();
    });

    it('L6b: TYPED text goes to the same auto-save, marked typed, never carrying the last recording', async () => {
        const sink = vi.fn<VoiceDraftSink>(async () => true);
        const setMode = vi.fn();
        const { result } = renderHook(() => useVoiceRecorder(props(sink, setMode)));
        // A recording first, so a stale "last recording" cannot leak into the typed entry.
        await act(async () => { await result.current.handleAudioReady(AUDIO); });
        sink.mockClear();
        setMode.mockClear();
        await act(async () => { await result.current.handleTextReady('चार मजूर आले'); });

        expect(sink).toHaveBeenCalledTimes(1);
        const [draft, , recording] = sink.mock.calls[0];
        expect(draft.fullTranscript).toBe('चार मजूर आले');
        expect(recording.typed).toBe(true);
        expect(recording.clipId).toBeUndefined(); // no recording behind it, so no clip to link
        expect(recording.recordedAtUtc).not.toBe(AUDIO.recordedAtUtc);
        expect(result.current.draftLog).toBeNull(); // no review form
        expect(setMode).not.toHaveBeenCalledWith('manual');
    });

    it('L6b: a typed parse the auto-save DECLINES still lands in the review form (never lost)', async () => {
        const sink = vi.fn<VoiceDraftSink>(async () => false);
        const { result } = renderHook(() => useVoiceRecorder(props(sink)));
        await act(async () => { await result.current.handleTextReady('चार मजूर आले'); });
        expect(sink).toHaveBeenCalledTimes(1);
        expect(result.current.draftLog?.fullTranscript).toBe('चार मजूर आले');
    });

    it('with no auto-save wired, every parse goes to the review form as before (P11)', async () => {
        const { result } = renderHook(() => useVoiceRecorder(props(undefined)));
        await act(async () => { await result.current.handleAudioReady(AUDIO); });
        expect(result.current.draftLog?.fullTranscript).toBe('चार मजूर आले');
    });
});
