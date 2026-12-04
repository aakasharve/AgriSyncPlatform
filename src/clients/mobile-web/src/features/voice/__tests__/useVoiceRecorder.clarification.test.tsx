// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3) - the clarification the server asks for
 * (`questionsForUser` CONTEXT_CHECK on an answer with nothing placed) is joined to his answer ONCE.
 * Before the fix the pending words were read from React state inside the same render that cleared them, so the answer was
 * joined to them again on every re-entry: one parse after another, for as long as the parser answered.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../infrastructure/ai/TranscribeStreamConsumer', () => ({
    TranscribeStreamConsumer: class {
        consume = vi.fn(() => (async function* () { /* no events */ })());
    },
}));

import { useVoiceRecorder } from '../useVoiceRecorder';
import type { VoiceParserPort, VoiceParseResult } from '../../../application/ports';
import type { AgriLogResponse, CropProfile, FarmerProfile, FarmContext, InputMode } from '../../../types';
import type { LogScope } from '../../../domain/types/log.types';
import type { VoicePreprocessor } from '../../../infrastructure/voice/VoicePreprocessor';

const answer = (over: Partial<AgriLogResponse>): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [],
    machinery: [], activityExpenses: [], missingSegments: [], questionsForUser: [], ...over,
} as unknown as AgriLogResponse);

const QUESTION = { id: 'q1', type: 'CONTEXT_CHECK' as const, target: 'CONTEXT' as const, text: 'कोणत्या पिकाला पाणी दिलं?' };

/** First call: asks. Later calls: hears back what it was sent. Stops answering after a few calls, so a loop ends. */
function askingParser(): { parser: VoiceParserPort; sent: string[] } {
    const sent: string[] = [];
    const parseInput = vi.fn(async (input: { content?: string }): Promise<VoiceParseResult> => {
        sent.push(input.content ?? '');
        if (sent.length === 1) {
            return { success: true, data: answer({ dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: input.content, questionsForUser: [QUESTION] }) };
        }
        if (sent.length > 5) return { success: false, error: 'stopped by the test' };
        return { success: true, data: answer({ fullTranscript: input.content }) };
    });
    return { parser: { parseInput } as unknown as VoiceParserPort, sent };
}

function hookProps(parser: VoiceParserPort) {
    return {
        currentLogContext: { selection: [{ farmId: 'farm-1', cropId: 'grapes', selectedPlotIds: ['plot-1'] }] } as unknown as FarmContext,
        logScope: { selectedCropIds: ['grapes'], selectedPlotIds: ['plot-1'], mode: 'single', applyPolicy: 'broadcast' } as unknown as LogScope,
        hasActiveLogContext: true,
        crops: [{ id: 'grapes', name: 'Grapes', plots: [] } as unknown as CropProfile],
        farmerProfile: { activeOperatorId: 'op-1', operators: [] } as unknown as FarmerProfile,
        setMode: vi.fn() as (m: InputMode) => void,
        parser,
        voicePreprocessor: {} as VoicePreprocessor,
    };
}

describe('the question the server asks, and his answer to it', () => {
    it('is held for the screen, with nothing saved or drafted', async () => {
        const { parser } = askingParser();
        const { result } = renderHook(() => useVoiceRecorder(hookProps(parser)));
        await act(async () => { await result.current.handleTextReady('पाणी दिलं'); });

        expect(result.current.clarificationNeeded?.text).toBe(QUESTION.text);
        expect(result.current.draftLog).toBeNull();
        expect(result.current.status).toBe('idle');
    });

    it('joins his answer to what he first said once, and parses once', async () => {
        const { parser, sent } = askingParser();
        const { result } = renderHook(() => useVoiceRecorder(hookProps(parser)));
        await act(async () => { await result.current.handleTextReady('पाणी दिलं'); });
        await act(async () => { await result.current.handleTextReady('द्राक्षाला'); });

        expect(sent).toEqual(['पाणी दिलं', 'पाणी दिलं द्राक्षाला']);
        expect(result.current.clarificationNeeded).toBeNull();
        expect(result.current.draftLog?.fullTranscript).toBe('पाणी दिलं द्राक्षाला');
    });

    it('is dropped when he skips it: what he says next stands alone', async () => {
        const { parser, sent } = askingParser();
        const { result } = renderHook(() => useVoiceRecorder(hookProps(parser)));
        await act(async () => { await result.current.handleTextReady('पाणी दिलं'); });
        act(() => { result.current.handleResetVoice(); });
        await act(async () => { await result.current.handleTextReady('द्राक्षाला खत दिलं'); });

        expect(sent).toEqual(['पाणी दिलं', 'द्राक्षाला खत दिलं']);
    });
});
