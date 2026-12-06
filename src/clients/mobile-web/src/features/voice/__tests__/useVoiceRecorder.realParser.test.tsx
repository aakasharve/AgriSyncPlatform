// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (D10 + D13, review fix "weak test") — through the REAL parser (`BackendAiClient`, only the network
 * call mocked) into the recorder's hand-off to the voice auto-save:
 *   - an answer with no confidence reaches the auto-save with NO confidence on its provenance (never 0) and no day outcome;
 *   - a stated confidence reaches it exactly as stated;
 *   - the server's suggestion word rides with the draft, as sent; none sent = none carried.
 * Proves the D10/D13 change in `infrastructure/ai/BackendAiClient.ts` (from ai-patch.diff): before it the provenance carried 0
 * and the suggestion word never reached the auto-save.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ parseTextLog: vi.fn() }));

vi.mock('../../../infrastructure/ai/TranscribeStreamConsumer', () => ({
    TranscribeStreamConsumer: class {
        consume = vi.fn(() => (async function* () { /* no events */ })());
    },
}));
vi.mock('../../../infrastructure/ai/BackendAiClient.helpers', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../infrastructure/ai/BackendAiClient.helpers')>()),
    resolveFarmIdFromCache: async () => 'farm-1',
    resolveUserIdFromSession: () => 'user-1',
}));
vi.mock('../../../infrastructure/api/AgriSyncClient', () => ({
    agriSyncClient: { parseTextLog: h.parseTextLog, parseVoiceLog: vi.fn() },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import { draftSuggestion } from '../draftFacts';
import type { VoiceDraftSink } from '../useVoiceRecorder.types';
import { BackendAiClient } from '../../../infrastructure/ai/BackendAiClient';
import type { CropProfile, FarmerProfile, FarmContext } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';

const ANSWER = {
    summary: '', fullTranscript: 'आज फवारणी केली', cropActivities: [{ title: 'फवारणी', status: 'completed' }],
    irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
};

const props = (onVoiceDraft: VoiceDraftSink) => ({
    currentLogContext: { selection: [{ farmId: 'farm-1', cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
    logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
    hasActiveLogContext: true,
    crops: [{ id: 'grapes', name: 'Grapes', plots: [] } as unknown as CropProfile],
    farmerProfile: { activeOperatorId: 'op-1', operators: [] } as unknown as FarmerProfile,
    setMode: vi.fn(),
    parser: new BackendAiClient(),
    voicePreprocessor: { processBlobAsSingleBlob: vi.fn() } as unknown as VoicePreprocessor,
    onVoiceDraft,
});

describe('real BackendAiClient -> recorder -> auto-save hand-off', () => {
    let context: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
        context = vi.spyOn(BackendAiClient.prototype as unknown as { buildContext: () => unknown }, 'buildContext').mockReturnValue({});
        h.parseTextLog.mockReset();
    });
    afterEach(() => { context.mockRestore(); });

    const run = async (extra: object) => {
        h.parseTextLog.mockResolvedValue({ success: true, modelUsed: 'm', promptVersion: 'v', parsedLog: structuredClone(ANSWER), fieldConfidences: {}, ...extra });
        const sink = vi.fn<VoiceDraftSink>(async () => true);
        const { result } = renderHook(() => useVoiceRecorder(props(sink)));
        await act(async () => { await result.current.handleTextReady('आज फवारणी केली'); });
        expect(sink).toHaveBeenCalledTimes(1);
        return sink.mock.calls[0];
    };

    it('no confidence and no day outcome from the server: none reaches the auto-save (never 0, never a default)', async () => {
        const [draft, provenance] = await run({});
        expect(provenance?.source).toBe('ai');
        expect(provenance && 'confidenceScore' in provenance).toBe(false);
        expect('dayOutcome' in draft).toBe(false);
        expect(draftSuggestion(draft)).toBeUndefined();
    });

    it('a stated confidence and suggestion reach the auto-save exactly as stated', async () => {
        const [draft, provenance] = await run({ confidence: 0.9, suggestedAction: 'manual_review' });
        expect(provenance?.confidenceScore).toBe(0.9);
        expect(draftSuggestion(draft)).toBe('manual_review');
    });
});
