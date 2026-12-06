// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D13) — the recorder carries the server's suggestion word (`VoiceParseResult.serverSuggestedAction`)
 * with the exact draft it hands to the voice auto-save, unread; a parse result with none carries none. And (D10) a result
 * with no day outcome is handed over as it is — nothing is filled in on the way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('../../../infrastructure/ai/TranscribeStreamConsumer', () => ({
    TranscribeStreamConsumer: class {
        consume = vi.fn(() => (async function* () { /* no events */ })());
    },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import { draftSuggestion } from '../draftFacts';
import type { VoiceDraftSink } from '../useVoiceRecorder.types';
import type { VoiceParserPort, VoiceParseResult } from '../../../application/ports';
import type { AgriLogResponse, AudioData, CropProfile, FarmerProfile, FarmContext } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';

const parseNoDayNoConfidence = (): AgriLogResponse => ({
    summary: '', cropActivities: [{ id: 'a1', title: 'फवारणी' }], irrigation: [], inputs: [], machinery: [],
    activityExpenses: [], missingSegments: [], questionsForUser: [], labour: [], fullTranscript: 'फवारणी केली',
} as unknown as AgriLogResponse);

const AUDIO: AudioData = {
    blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
    base64: 'AQIDBA==',
    mimeType: 'audio/webm',
    recordedAtUtc: '2026-12-06T05:00:00.000Z',
} as AudioData;

const preprocessor = { processBlobAsSingleBlob: vi.fn(async () => { throw new Error('no worklet in tests'); }) } as unknown as VoicePreprocessor;

const props = (result: VoiceParseResult, onVoiceDraft: VoiceDraftSink) => ({
    currentLogContext: { selection: [{ farmId: 'farm-1', cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
    logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
    hasActiveLogContext: true,
    crops: [{ id: 'grapes', name: 'Grapes', plots: [] } as unknown as CropProfile],
    farmerProfile: { activeOperatorId: 'op-1', operators: [] } as unknown as FarmerProfile,
    setMode: vi.fn(),
    parser: { parseInput: vi.fn(async () => result) } as unknown as VoiceParserPort,
    voicePreprocessor: preprocessor,
    onVoiceDraft,
});

describe('useVoiceRecorder — the suggestion rides with the draft to the save gate', () => {
    beforeEach(() => {
        Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
    });

    it.each(['manual_review', 'save_as_draft', 'review_flagged', 'auto_confirm'])('%s: the draft handed over carries the word as sent', async word => {
        const sink = vi.fn<VoiceDraftSink>(async () => true);
        const { result } = renderHook(() => useVoiceRecorder(props({ success: true, data: parseNoDayNoConfidence(), provenance: { source: 'ai', timestamp: 'T' }, serverSuggestedAction: word }, sink)));
        await act(async () => { await result.current.handleAudioReady(AUDIO); });
        expect(sink).toHaveBeenCalledTimes(1);
        expect(draftSuggestion(sink.mock.calls[0][0])).toBe(word);
    });

    // Review fix (weak test): the "no confidence on the provenance" check moved to a test that goes through the REAL
    // BackendAiClient output (`useVoiceRecorder.realParser.test.tsx`, shipped in ai-patch.diff with the D10 fix it proves).
    it('a result with no suggestion hands over a draft with none, and no day outcome filled in', async () => {
        const sink = vi.fn<VoiceDraftSink>(async () => true);
        const { result } = renderHook(() => useVoiceRecorder(props({ success: true, data: parseNoDayNoConfidence(), provenance: { source: 'ai', timestamp: 'T' } }, sink)));
        await act(async () => { await result.current.handleAudioReady(AUDIO); });
        const [draft] = sink.mock.calls[0];
        expect(draftSuggestion(draft)).toBeUndefined();
        expect('dayOutcome' in draft).toBe(false);
    });
});
