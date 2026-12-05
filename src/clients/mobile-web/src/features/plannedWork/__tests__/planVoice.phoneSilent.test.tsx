// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (review B003) — when the PHONE itself judges a planning recording
 * silent (the recorder's own "काही ऐकू आलं नाही" card; nothing is sent), an earlier recording's "ऐकलं: ..." quote must
 * not remain beside that card. What the earlier recording filled stays. The real `PlanMic` and the real recorders run;
 * only the microphone and the understanding of the first, audible recording are faked.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noise, RATE, speech } from '../../voice/components/__tests__/syntheticSound';

const mic = vi.hoisted(() => ({ pcm: new Float32Array(0) }));
vi.mock('../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    StreamingPcmRecorder: class {
        get liveStream(): MediaStream | null { return { getTracks: () => [] } as unknown as MediaStream; }
        start = async () => undefined;
        stop = async () => ({ pcm: mic.pcm, sampleRate: 16000, durationMs: Math.round(mic.pcm.length / 16) });
    },
}));

import { PlanForm } from '../components/PlanForm';
import type { PlanSpeechResult } from '../data/planVoice';
import { useMakerVoice } from '../../scheduler/ownSchedule/form/makerBits';
import { MIC_INSTRUCTION } from '../../voice/components/recorder/recorderWords';
import { DEFAULT_VOICE_CONFIG } from '../../../infrastructure/voice/types';
import { getDatabase, resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { markCoreConsentOnThisDevice } from '../../consent/separation/coreConsentGate';
import type { CropProfile, FarmerProfile } from '../../../types';

const PROFILE = { operators: [], activeOperatorId: '', motors: [], waterResources: [], machineries: [] } as unknown as FarmerProfile;
const CROPS: CropProfile[] = [];
const HEARD = 'उद्या फवारणी करायची';

class FakeMediaRecorder {
    static isTypeSupported = () => true;
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['sound'], { type: 'audio/webm' }) });
        this.onstop?.();
    }
}
/** Stands for the phone's decoder (the batch recorder reads its samples back) and for the level meter. */
class FakeAudioContext {
    decodeAudioData = async () => ({ numberOfChannels: 1, sampleRate: RATE, length: mic.pcm.length, getChannelData: () => mic.pcm });
    createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData: () => undefined }; }
    close() { return Promise.resolve(); }
}

const streaming = DEFAULT_VOICE_CONFIG.streamingPcm.enabled;
beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    await markCoreConsentOnThisDevice();
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
});
afterEach(() => { cleanup(); DEFAULT_VOICE_CONFIG.streamingPcm.enabled = streaming; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const record = async (pcm: Float32Array) => {
    mic.pcm = pcm;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: MIC_INSTRUCTION })); });
    await act(async () => { fireEvent.click(screen.getByTestId('mic-stop')); });
};
const audible = () => record(speech(5, 0.05));
const silent = () => record(noise(20, 0.0004));

const understands = () => vi.fn(async (): Promise<PlanSpeechResult> => ({ ok: true, speech: { transcript: HEARD, words: HEARD, title: 'फवारणी', dueHint: null } } as unknown as PlanSpeechResult));
const form = (understand: ReturnType<typeof understands>) => render(
    <PlanForm farmId="f" userId="u" language="mr" crops={CROPS} farmerProfile={PROFILE} mayAssign={false} assignees={[]}
        today={new Date(2026, 11, 4)} onSaved={vi.fn()} understand={understand} />,
);
const workBox = () => (screen.getByTestId('plan-work-input') as HTMLInputElement).value;

describe.each([['streaming recorder', true], ['batch recorder (switched off today)', false]])('the phone judges the second recording silent (%s)', (_name, useStreaming) => {
    beforeEach(() => { DEFAULT_VOICE_CONFIG.streamingPcm.enabled = useStreaming; });

    it('the plan form: the earlier quote goes; what it filled stays', async () => {
        const understand = understands();
        form(understand);
        await audible();
        await waitFor(() => expect(screen.getByTestId('plan-heard')).toHaveTextContent(HEARD));

        await silent();

        expect(await screen.findByTestId('nothing-heard')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByTestId('plan-heard')).toBeNull());
        expect(workBox()).toBe('फवारणी');
        expect(understand).toHaveBeenCalledTimes(1); // the silent one was not sent
    });

    it('the plan form: an earlier "not understood" line does not stand beside the silent card either', async () => {
        form(vi.fn(async () => ({ ok: false, reason: 'failed' } as unknown as PlanSpeechResult)));
        await audible();
        await waitFor(() => expect(screen.getByTestId('plan-voice-failed')).toBeInTheDocument());

        await silent();

        expect(await screen.findByTestId('nothing-heard')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByTestId('plan-voice-failed')).toBeNull());
    });

    it('the own-schedule maker\'s mic: the same', async () => {
        const understand = understands();
        const onTitle = vi.fn();
        const Probe: React.FC = () => <>{useMakerVoice({ language: 'mr', crops: CROPS, farmerProfile: PROFILE, understand }).block(onTitle)}</>;
        render(<Probe />);
        await audible();
        await waitFor(() => expect(screen.getByTestId('own-heard')).toHaveTextContent(HEARD));

        await silent();

        expect(await screen.findByTestId('nothing-heard')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByTestId('own-heard')).toBeNull());
        expect(onTitle).toHaveBeenCalledTimes(1); // the name it filled is not touched
    });
});
