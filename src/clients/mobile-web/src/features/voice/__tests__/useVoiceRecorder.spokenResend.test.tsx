// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — a spoken note the phone sends AGAIN as text (joined with his answer
 * to the server's question) carries the ORIGINAL recording's length in the existing `inputRawDurationMs` field, so the
 * server does not record it as typed. Typed words never carry a length; nothing else about the request changes.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../infrastructure/ai/TranscribeStreamConsumer', () => ({
    TranscribeStreamConsumer: class { consume = vi.fn(() => (async function* () { /* no events */ })()); },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import { useKeptInput } from '../keptInput';
import { OFFLINE_SAVED_MESSAGE } from '../../../infrastructure/ai/offlineVoiceQueue';
import { noteVoiceJourney, resetVoiceJourneyForTests } from '../../../infrastructure/voice/voiceJourneySignal';
import type { VoiceInput, VoiceParserPort, VoiceParseResult } from '../../../application/ports';
import type { AgriLogResponse, AudioData, CropProfile, FarmContext, FarmerProfile, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';

const answer = (over: Partial<AgriLogResponse>): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [],
    machinery: [], activityExpenses: [], missingSegments: [], questionsForUser: [], ...over,
} as unknown as AgriLogResponse);
const QUESTION = { id: 'q1', type: 'CONTEXT_CHECK' as const, target: 'CONTEXT' as const, text: 'कोणत्या पिकाला पाणी दिलं?' };
const asks = (words: string): VoiceParseResult => ({ success: true, data: answer({ dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: words, questionsForUser: [QUESTION] }) });
const done = (words: string): VoiceParseResult => ({ success: true, data: answer({ fullTranscript: words }) });

const recording = (durationMs: number): AudioData => ({
    blob: new Blob([new Uint8Array([durationMs % 251, 2, 3])], { type: 'audio/webm' }), base64: 'AwMDAw==', mimeType: 'audio/webm',
    recordedAtUtc: '2026-12-05T08:00:00.000Z', encodedLive: true, durationMs,
});

/** Answers the calls in turn; what it was sent is kept. */
function scripted(...replies: Array<VoiceParseResult | ((input: VoiceInput) => VoiceParseResult)>) {
    const sent: VoiceInput[] = [];
    const parseInput = vi.fn(async (input: VoiceInput): Promise<VoiceParseResult> => {
        sent.push(input);
        const reply = replies[sent.length - 1];
        if (!reply) return { success: false, error: 'stopped by the test' };
        return typeof reply === 'function' ? reply(input) : reply;
    });
    return { parser: { parseInput } as unknown as VoiceParserPort, sent };
}

const hook = (parser: VoiceParserPort) => renderHook(() => useVoiceRecorder({
    currentLogContext: { selection: [{ farmId: 'farm-1', cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
    logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
    hasActiveLogContext: true, crops: [] as CropProfile[], farmerProfile: { activeOperatorId: 'op-1', operators: [] } as unknown as FarmerProfile,
    setMode: vi.fn() as (m: InputMode) => void, parser, voicePreprocessor: { processBlobAsSingleBlob: vi.fn() } as unknown as VoicePreprocessor,
}));

type Sent = Extract<VoiceInput, { type: 'text' }>;
const textOf = (v: VoiceInput) => v as Sent;

afterEach(() => { cleanup(); resetVoiceJourneyForTests(); });

describe('a spoken note sent again as text after a question', () => {
    it('his typed / tapped answer: the joined words carry the first recording\'s length', async () => {
        const p = scripted(asks('पाणी दिलं'), done('पाणी दिलं द्राक्षाला'));
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleAudioReady(recording(20_000)); });
        await act(async () => { await h.result.current.handleTextReady('द्राक्षाला'); });

        expect(textOf(p.sent[1])).toMatchObject({ type: 'text', content: 'पाणी दिलं द्राक्षाला', inputRawDurationMs: 20_000 });
        expect(p.sent[1]).not.toHaveProperty('inputSpeechDurationMs');
        expect(p.sent[1]).not.toHaveProperty('segmentMetadataJson');
    });

    it('his spoken answer: the answer is parsed as a recording, then the joined words carry the ORIGINAL length', async () => {
        const p = scripted(asks('पाणी दिलं'), done('द्राक्षाला'), done('पाणी दिलं द्राक्षाला'));
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleAudioReady(recording(20_000)); });
        await act(async () => { await h.result.current.handleAudioReady(recording(5_000)); });

        expect(p.sent[1]).toMatchObject({ type: 'audio', inputRawDurationMs: 5_000 });
        expect(textOf(p.sent[2])).toMatchObject({ type: 'text', content: 'पाणी दिलं द्राक्षाला', inputRawDurationMs: 20_000 });
    });

    it('a second question about the joined words: the length stays with them', async () => {
        const p = scripted(asks('पाणी दिलं'), asks('पाणी दिलं द्राक्षाला'), done('पाणी दिलं द्राक्षाला दोन तास'));
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleAudioReady(recording(20_000)); });
        await act(async () => { await h.result.current.handleTextReady('द्राक्षाला'); });
        await act(async () => { await h.result.current.handleTextReady('दोन तास'); });

        expect(textOf(p.sent[2])).toMatchObject({ type: 'text', inputRawDurationMs: 20_000 });
    });

    it('a note he TYPED never carries a length: not alone, and not when joined with his answer', async () => {
        const p = scripted(asks('पाणी दिलं'), done('पाणी दिलं द्राक्षाला'), done('खत दिलं'));
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleTextReady('पाणी दिलं'); });
        await act(async () => { await h.result.current.handleTextReady('द्राक्षाला'); });
        await act(async () => { await h.result.current.handleTextReady('खत दिलं'); });

        expect(p.sent.map(s => s.type)).toEqual(['text', 'text', 'text']);
        p.sent.forEach(s => expect((s as { inputRawDurationMs?: number }).inputRawDurationMs).toBeUndefined());
    });

    it('after he skips the question, what he types next carries nothing of the recording', async () => {
        const p = scripted(asks('पाणी दिलं'), done('खत दिलं'));
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleAudioReady(recording(20_000)); });
        act(() => { h.result.current.handleResetVoice(); });
        await act(async () => { await h.result.current.handleTextReady('खत दिलं'); });

        expect(textOf(p.sent[1])).toMatchObject({ content: 'खत दिलं' });
        expect((p.sent[1] as { inputRawDurationMs?: number }).inputRawDurationMs).toBeUndefined();
    });

    it('if that re-send is only kept, it is still his spoken note: not called "typed"', async () => {
        const kept = (): VoiceParseResult => { noteVoiceJourney({ kind: 'kept', input: 'text' }); return { success: false, error: OFFLINE_SAVED_MESSAGE }; };
        const p = scripted(asks('पाणी दिलं'), kept);
        const h = hook(p.parser);
        await act(async () => { await h.result.current.handleAudioReady(recording(20_000)); });
        await act(async () => { await h.result.current.handleTextReady('द्राक्षाला'); });

        const note = renderHook(() => useKeptInput(OFFLINE_SAVED_MESSAGE));
        expect(note.result.current).toMatchObject({ typed: false, saved: true });
    });
});
