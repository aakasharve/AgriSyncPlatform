// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) - what the plan form hears of the place, the person and how many,
 * through the REAL `BackendAiClient.parseInput` (only the HTTP boundary is stubbed): read from the SAME planned item the work's title
 * came from, never borrowed from another; a value the server took off (`unsaidRemoved`) is not reported as never said.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioData, CropProfile, FarmerProfile } from '../../../types';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { setOfflineVoiceQueueGate } from '../../../infrastructure/ai/offlineVoiceQueue';
import { understandPlanSpeech, type PlanSpeech } from '../data/planVoice';

const FARM = '55555555-5555-4555-8555-555555555551';
const AUDIO: AudioData = { blob: new Blob(['x']), base64: 'eA==', mimeType: 'audio/webm', recordedAtUtc: '2026-12-05T06:30:00.000Z' };
const PROFILE = { operators: [], activeOperatorId: '', motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const CROPS: CropProfile[] = [];
const item = (title: string, extra: Record<string, unknown> = {}) => ({ title, dueHint: null, category: 'general', sourceText: 's', systemInterpretation: 'i', ...extra });
const answer = (plannedTasks: unknown[], fullTranscript: string) => ({ data: { parsedLog: { cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks, missingSegments: [], fullTranscript }, confidence: 0.9, fieldConfidences: {}, suggestedAction: 'AutoSave', modelUsed: 'm', promptVersion: 'legacy-2026-12-05', providerUsed: 'Gemini', fallbackUsed: false, latencyMs: 5, validationOutcome: 'Passed', sourceAiJobId: 'job-1' } });

let post: ReturnType<typeof vi.spyOn>;
beforeEach(async () => { await resetDatabase(); SessionStore.setCurrentFarmId(FARM); post = vi.spyOn(agriSyncClient.http, 'post'); });
afterEach(() => { vi.restoreAllMocks(); setOfflineVoiceQueueGate(() => true); });

const speechOf = async (plannedTasks: unknown[]): Promise<PlanSpeech> => {
    post.mockResolvedValueOnce(answer(plannedTasks, 'उद्या G2 मध्ये ठिबकची लाइन दुरुस्त करायची'));
    const result = await understandPlanSpeech(AUDIO, { crops: CROPS, profile: PROFILE });
    if (!result.ok) throw new Error(result.reason);
    return result.speech;
};

describe('the plan speech carries what was heard', () => {
    it('the three values of the titled item', async () => {
        const speech = await speechOf([item('ठिबकची लाइन दुरुस्ती', { placeWords: ' G2 मध्ये ', assigneeWords: 'मुकादमाला', headcount: 2 })]);
        expect(speech.heard).toEqual({ placeWords: 'G2 मध्ये', assigneeWords: 'मुकादमाला', headcount: 2 });
        expect(speech.placeNotKept).toBeUndefined();
    });

    it('nothing heard: no key at all, and another item\'s values are never borrowed', async () => {
        const speech = await speechOf([item('ठिबकची लाइन दुरुस्ती'), item('खत टाकणे', { placeWords: 'G3', headcount: 4 })]);
        expect(speech).not.toHaveProperty('heard');
    });

    it('a tagged item\'s values are never used', async () => {
        const speech = await speechOf([item('सुतळी आणणे', { taskWordsMissing: true, assigneeWords: 'रमेश' }), item('खत टाकणे', { headcount: 3 })]);
        expect(speech.title).toBe('खत टाकणे');
        expect(speech.heard).toEqual({ headcount: 3 });
    });

    it('a place the server could not keep is said so, never reported as not said', async () => {
        const speech = await speechOf([item('खत टाकणे', { unsaidRemoved: ['placeWords'] })]);
        expect(speech.placeNotKept).toBe(true);
        expect(speech).not.toHaveProperty('heard');
    });
});
