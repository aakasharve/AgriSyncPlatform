// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — the planning mics (the plan form and the own-schedule
 * maker) have the log's own recorder, so its "send it anyway" reaches them too. When the server answers that nothing
 * could be heard they say exactly that — never "what you said was not understood" — fill nothing, queue nothing, and the
 * clip is not "parsed". The real `BackendAiClient` parse runs; only the HTTP post is faked.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioData, CropProfile, FarmerProfile } from '../../../types';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SessionStore } from '../../../infrastructure/storage/SessionStore';
import { nothingHeardWords } from '../../voice/components/recorder/recorderWords';
import { understandPlanSpeech, type PlanSpeechResult } from '../data/planVoice';
import { PlanForm } from '../components/PlanForm';
import { useMakerVoice } from '../../scheduler/ownSchedule/form/makerBits';

vi.mock('../components/PlanMic', () => ({
    PlanMic: ({ onAudio }: { onAudio: (a: unknown) => void }) => (
        <button type="button" data-testid="plan-mic" onClick={() => onAudio({ base64: 'eA==', mimeType: 'audio/webm' })}>mic</button>
    ),
}));

const FARM = '55555555-5555-4555-8555-555555555551';
const SOUND = new Blob(['x'], { type: 'audio/webm' });
const PROFILE = { operators: [], activeOperatorId: '', motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const CROPS: CropProfile[] = [];
const SILENT = {
    summary: 'काही ऐकू आलं नाही.', dayOutcome: 'IRRELEVANT_INPUT', fullTranscript: '',
    cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], observations: [], plannedTasks: [], missingSegments: [],
};
const answer = (parsedLog: unknown) => ({ data: { parsedLog, confidence: 0.9, fieldConfidences: {}, suggestedAction: 'AutoSave', modelUsed: 'm', promptVersion: 'v1', providerUsed: 'Sarvam', fallbackUsed: false, latencyMs: 5, validationOutcome: 'Passed', sourceAiJobId: 'job-1' } });

beforeEach(async () => {
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    await resetDatabase();
    await Promise.all([getDatabase().voiceClips.clear(), getDatabase().mutationQueue.clear(), getDatabase().pendingAiJobs.clear()]);
    SessionStore.setCurrentFarmId(FARM);
    vi.spyOn(agriSyncClient.http, 'post').mockResolvedValue(answer(SILENT));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('understandPlanSpeech', () => {
    it('sent anyway: "nothing heard", and the kept clip is not "parsed"', async () => {
        const audio: AudioData = { blob: SOUND, base64: 'eA==', mimeType: 'audio/webm', recordedAtUtc: '2026-12-04T08:00:00.000Z', clipId: 'kept-clip' };

        expect(await understandPlanSpeech(audio, { crops: CROPS, profile: PROFILE })).toEqual({ ok: false, reason: 'nothingHeard' });

        const clips = await getDatabase().voiceClips.toArray();
        expect(clips.map(c => [c.id, c.status])).toEqual([['kept-clip', 'recorded']]);
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
        expect(await getDatabase().mutationQueue.count()).toBe(0);
    });

    it('a plain recording from the planning mic (no id of its own): the same, its clip is not "parsed"', async () => {
        const audio: AudioData = { blob: SOUND, base64: 'eA==', mimeType: 'audio/webm' };

        expect(await understandPlanSpeech(audio, { crops: CROPS, profile: PROFILE })).toEqual({ ok: false, reason: 'nothingHeard' });

        const clips = await getDatabase().voiceClips.toArray();
        expect(clips.map(c => c.status)).toEqual(['recorded']);
    });
});

const nothingHeard = vi.fn(async (): Promise<PlanSpeechResult> => ({ ok: false, reason: 'nothingHeard' } as unknown as PlanSpeechResult));

describe.each(['mr', 'en'] as const)('what the planning mics say (%s)', language => {
    const words = nothingHeardWords(language);

    it('the plan form: nothing was heard; the work box and the quote stay empty', async () => {
        render(<PlanForm farmId={FARM} userId="u" language={language} crops={CROPS} farmerProfile={PROFILE} mayAssign={false} assignees={[]}
            today={new Date(2026, 11, 4)} onSaved={vi.fn()} understand={nothingHeard} />);

        fireEvent.click(screen.getByTestId('plan-mic'));

        await waitFor(() => expect(screen.getByTestId('plan-voice-nothing-heard')).toHaveTextContent(words.title));
        expect(screen.getByTestId('plan-voice-nothing-heard')).toHaveTextContent(words.kept);
        expect(screen.queryByTestId('plan-voice-failed')).toBeNull();
        expect(screen.queryByTestId('plan-heard')).toBeNull();
        expect((screen.getByTestId('plan-work-input') as HTMLInputElement).value).toBe('');
    });

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — an earlier recording's "heard: ..." quote must not remain beside
    // "nothing heard": it would read as what was heard this time. What the earlier recording filled stays.
    const heardThenNothing = () => vi.fn()
        .mockResolvedValueOnce({ ok: true, speech: { transcript: 'उद्या फवारणी करायची', words: 'उद्या फवारणी करायची', title: 'फवारणी', dueHint: null } })
        .mockResolvedValueOnce({ ok: false, reason: 'nothingHeard' });

    it('the plan form: a second recording with nothing in it takes the earlier quote away; the work box keeps its words', async () => {
        render(<PlanForm farmId={FARM} userId="u" language={language} crops={CROPS} farmerProfile={PROFILE} mayAssign={false} assignees={[]}
            today={new Date(2026, 11, 4)} onSaved={vi.fn()} understand={heardThenNothing()} />);

        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(screen.getByTestId('plan-heard')).toHaveTextContent('उद्या फवारणी करायची'));
        fireEvent.click(screen.getByTestId('plan-mic'));

        await waitFor(() => expect(screen.getByTestId('plan-voice-nothing-heard')).toHaveTextContent(words.title));
        expect(screen.queryByTestId('plan-heard')).toBeNull();
        expect((screen.getByTestId('plan-work-input') as HTMLInputElement).value).toBe('फवारणी');
    });

    it('the own-schedule maker\'s mic: the same', async () => {
        const understand = heardThenNothing();
        const onTitle = vi.fn();
        const Probe: React.FC = () => <>{useMakerVoice({ language, crops: CROPS, farmerProfile: PROFILE, understand }).block(onTitle)}</>;
        render(<Probe />);

        fireEvent.click(screen.getByTestId('plan-mic'));
        await waitFor(() => expect(screen.getByTestId('own-heard')).toHaveTextContent('उद्या फवारणी करायची'));
        fireEvent.click(screen.getByTestId('plan-mic'));

        await waitFor(() => expect(screen.getByTestId('own-voice-nothing-heard')).toHaveTextContent(words.title));
        expect(screen.queryByTestId('own-heard')).toBeNull();
        expect(onTitle).toHaveBeenCalledTimes(1);
    });

    it('the own-schedule maker\'s mic: with nothing heard at the first try, the same', async () => {
        const onTitle = vi.fn();
        const Probe: React.FC = () => <>{useMakerVoice({ language, crops: CROPS, farmerProfile: PROFILE, understand: nothingHeard }).block(onTitle)}</>;
        render(<Probe />);

        fireEvent.click(screen.getByTestId('plan-mic'));

        await waitFor(() => expect(screen.getByTestId('own-voice-nothing-heard')).toHaveTextContent(words.title));
        expect(screen.queryByTestId('own-voice-failed')).toBeNull();
        expect(screen.queryByTestId('own-heard')).toBeNull();
        expect(onTitle).not.toHaveBeenCalled();
    });
});
