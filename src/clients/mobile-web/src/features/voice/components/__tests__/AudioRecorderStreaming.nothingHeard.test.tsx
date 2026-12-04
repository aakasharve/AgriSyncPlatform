// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (founder test, 4 Dec 2026): after a long silence the speech-to-text came back with a sentence the farmer never said.
 * The app must never present words he did not say.
 *
 *   - a recording in which nothing was heard is NOT sent to be turned into words; he is told so, his clip is kept on the
 *     phone (आवाज नोंदी) and he may send it anyway or speak again;
 *   - soft or distant speech is not silence: it is sent;
 *   - speech followed by minutes of silence: the long dead stretch does not travel, and the clip kept on the phone is
 *     still his whole original recording;
 *   - the microphone never stops by itself because of silence.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join, noise, RATE, speech } from './syntheticSound';

const h = vi.hoisted(() => ({
    pcm: new Float32Array(0),
    /** How long the recording ran, when it differs from the samples that arrived. */
    ranMs: null as number | null,
    playback: true,
    starts: 0,
    stops: 0,
    posts: [] as FormData[],
}));

vi.mock('../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k }),
    LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    StreamingPcmRecorder: class {
        get liveStream(): MediaStream | null { return { getTracks: () => [] } as unknown as MediaStream; }
        start = async () => { h.starts++; };
        stop = async () => { h.stops++; return { pcm: h.pcm, sampleRate: 16000, durationMs: h.ranMs ?? Math.round(h.pcm.length / 16) }; };
    },
}));
// The server edge only: the real request builder (`AiResource.parseVoiceLog`) runs, against a transport that keeps what was posted.
vi.mock('../../../../infrastructure/api/AgriSyncClient', async () => {
    const Ai = await import('../../../../infrastructure/api/resources/AiResource');
    const transport = {
        http: {
            post: async (_url: string, body: FormData) => {
                h.posts.push(body);
                return { headers: {}, data: { parsedLog: { summary: '', dayOutcome: 'WORK_RECORDED', inputs: [], cropActivities: [], irrigation: [], labour: [], machinery: [], activityExpenses: [], missingSegments: [] }, confidence: 0.9 } };
            },
        },
    };
    return {
        agriSyncClient: {
            getConsent: async () => ({ fullHistoryJournal: h.playback }),
            parseVoiceLog: (...args: unknown[]) => (Ai.parseVoiceLog as (...a: unknown[]) => unknown)(transport, ...args),
            parseTextLog: vi.fn(),
        },
    };
});
vi.mock('../../../../infrastructure/ai/BackendAiClient.helpers', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../../infrastructure/ai/BackendAiClient.helpers')>()),
    resolveFarmIdFromCache: async () => 'farm-1',
    resolveUserIdFromSession: () => 'user-1',
}));

import AudioRecorder from '../AudioRecorder';
import AudioRecorderStreaming from '../AudioRecorderStreaming';
import { understandPlanSpeech } from '../../../plannedWork/data/planVoice';
import { resetPlaybackSwitchForTests } from '../../../logs/components/voiceResult/playbackSwitch';
import { MIC_INSTRUCTION } from '../recorder/recorderWords';
import { liveEncodedUpload } from '../../liveEncodedUpload';
import { BackendAiClient } from '../../../../infrastructure/ai/BackendAiClient';
import { ContentHasher } from '../../../../infrastructure/voice/ContentHasher';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { markCoreConsentOnThisDevice } from '../../../consent/separation/coreConsentGate';
import { resetWireCopiesForTests } from '../../../../infrastructure/voice/wireCopy';
import type { AudioData, CropProfile, FarmerProfile, LogScope } from '../../../../types';

/** What the live encoder hands back: stands for his whole recording as encoded while he spoke. */
const ORIGINAL = 'the-whole-original-recording';

class FakeMediaRecorder {
    static isTypeSupported = (type: string) => type.startsWith('audio/webm');
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([ORIGINAL], { type: 'audio/webm' }) });
        this.onstop?.();
    }
}

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    await markCoreConsentOnThisDevice();
    watchClipWrites();
    resetWireCopiesForTests(); // every test's "original recording" is the same few bytes; on a phone no two recordings are
    h.pcm = new Float32Array(0);
    h.starts = 0;
    h.stops = 0;
    h.posts = [];
    h.ranMs = null;
    h.playback = true;
    resetPlaybackSwitchForTests();
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mount = () => {
    const onAudioCaptured = vi.fn();
    const onProcessingStart = vi.fn();
    render(<AudioRecorderStreaming onAudioCaptured={onAudioCaptured} onProcessingStart={onProcessingStart} />);
    return { onAudioCaptured, onProcessingStart };
};
const startSpeaking = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: MIC_INSTRUCTION })); }); };
const pressStop = async () => { await act(async () => { fireEvent.click(screen.getByTestId('mic-stop')); }); };
const record = async (pcm: Float32Array) => { h.pcm = pcm; await startSpeaking(); await pressStop(); };
const clips = () => getDatabase().voiceClips.toArray();
const bytesText = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());
/** The audio written with each clip row, taken as it is written (the in-memory test database does not copy a Blob's bytes). */
const written = new Map<string, Blob>();
const watchClipWrites = () => {
    written.clear();
    getDatabase().voiceClips.hook('creating', (key, row) => { if (row.localBlob) written.set(String(row.id ?? key), row.localBlob); });
    getDatabase().voiceClips.hook('updating', (changes, key) => { const blob = (changes as { localBlob?: Blob }).localBlob; if (blob) written.set(String(key), blob); return undefined; });
};

describe('a recording in which nothing was heard', () => {
    it('a minute of room silence is not sent to be turned into words', async () => {
        const { onAudioCaptured, onProcessingStart } = mount();
        await record(noise(60, 0.0004));

        expect(await screen.findByTestId('nothing-heard')).toBeInTheDocument();
        expect(onAudioCaptured).not.toHaveBeenCalled();
        expect(onProcessingStart).not.toHaveBeenCalled(); // no "understanding" screen for sound that is not sent
        expect(h.posts).toHaveLength(0);
    });

    it('he is told so in plain words, and may send it anyway or speak again', async () => {
        mount();
        await record(noise(20, 0.0004));

        const card = await screen.findByTestId('nothing-heard');
        expect(card).toHaveTextContent('काही ऐकू आलं नाही');
        expect(card).toHaveTextContent('हे रेकॉर्डिंग समजून घेण्यासाठी पाठवलं नाही.');
        expect(card).toHaveTextContent('तुमचा आवाज फोनमध्ये जतन आहे: सेट-अप केंद्र › आवाज नोंदी.');
        expect(screen.getByTestId('nothing-heard-again')).toHaveTextContent('पुन्हा बोला');
        expect(screen.getByTestId('nothing-heard-send')).toHaveTextContent('तरीही पाठवा');
    });

    it('his clip is kept on the phone, whole and unaltered, and is not queued to be sent later', async () => {
        mount();
        await record(noise(20, 0.0004));
        await screen.findByTestId('nothing-heard');

        const rows = await clips();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ status: 'recorded', mimeType: 'audio/webm', durationMs: 20_000 });
        expect(await bytesText(written.get(rows[0].id)!)).toBe(ORIGINAL);
        expect(await getDatabase().pendingAiJobs.count()).toBe(0);
    });

    it('"send it anyway" sends that same recording, under the same clip', async () => {
        const { onAudioCaptured, onProcessingStart } = mount();
        await record(noise(20, 0.0004));
        await screen.findByTestId('nothing-heard');
        const [kept] = await clips();

        await act(async () => { fireEvent.click(screen.getByTestId('nothing-heard-send')); });

        expect(onProcessingStart).toHaveBeenCalledTimes(1);
        expect(onAudioCaptured).toHaveBeenCalledTimes(1);
        const audio = onAudioCaptured.mock.calls[0][0] as AudioData;
        expect(await bytesText(audio.blob)).toBe(ORIGINAL);
        const prepared = await liveEncodedUpload(audio, { userId: 'user-1', farmId: 'farm-1', sessionId: 's-1' });
        expect(prepared.result.idempotencyKey).toBe(kept.id); // one recording, one clip: never a second row
        expect(screen.queryByTestId('nothing-heard')).not.toBeInTheDocument();
    });

    it('"speak again" opens the microphone and the card goes; the first clip stays', async () => {
        const { onAudioCaptured } = mount();
        await record(noise(20, 0.0004));
        await screen.findByTestId('nothing-heard');

        await act(async () => { fireEvent.click(screen.getByTestId('nothing-heard-again')); });

        expect(h.starts).toBe(2);
        expect(screen.getByTestId('mic-stop')).toBeInTheDocument();
        expect(screen.queryByTestId('nothing-heard')).not.toBeInTheDocument();
        expect(onAudioCaptured).not.toHaveBeenCalled();
        expect(await clips()).toHaveLength(1);
    });

    it('his own clip is there to listen to; with the playback switch off, the usual words stand instead', async () => {
        mount();
        await record(noise(20, 0.0004));
        expect(await screen.findByTestId('nothing-heard-play')).toBeInTheDocument();
        cleanup();
        h.playback = false;
        resetPlaybackSwitchForTests();
        mount();
        await record(noise(20, 0.0004));
        expect(await screen.findByTestId('nothing-heard-play-off')).toBeInTheDocument();
        expect(screen.queryByTestId('nothing-heard-play')).not.toBeInTheDocument();
    });

    it('where the clip may not be written (no consent mark on this phone) he is told it is not kept, and can still send it', async () => {
        await getDatabase().uiPrefs.clear();
        const { onAudioCaptured } = mount();
        await record(noise(20, 0.0004));

        const card = await screen.findByTestId('nothing-heard');
        expect(card).toHaveTextContent('हा आवाज फोनमध्ये जतन झाला नाही');
        expect(await clips()).toHaveLength(0);
        await act(async () => { fireEvent.click(screen.getByTestId('nothing-heard-send')); });
        expect(onAudioCaptured).toHaveBeenCalledTimes(1);
    });

    it('a recording whose live encoder failed is kept as his own sound, complete, when nothing was heard', async () => {
        vi.stubGlobal('MediaRecorder', undefined);
        const { onAudioCaptured } = mount();
        await record(noise(20, 0.0004));
        await screen.findByTestId('nothing-heard');

        const [row] = await clips();
        expect(row).toMatchObject({ mimeType: 'audio/wav', sizeBytes: 44 + 20 * RATE });
        expect(onAudioCaptured).not.toHaveBeenCalled();
    });

    it('where the samples stopped arriving but the live encoding went on, the phone cannot judge: it is sent as before', async () => {
        h.ranMs = 60_000; // one second of samples for a minute of recording
        const { onAudioCaptured } = mount();
        await record(noise(1, 0.0004));

        await waitFor(() => expect(onAudioCaptured).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('nothing-heard')).not.toBeInTheDocument();
    });

    it('a plan spoken into the form and sent anyway travels under the kept clip too', async () => {
        const { onAudioCaptured } = mount();
        await record(noise(20, 0.0004));
        await screen.findByTestId('nothing-heard');
        const [kept] = await clips();
        await act(async () => { fireEvent.click(screen.getByTestId('nothing-heard-send')); });
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        const parseInput = vi.fn().mockResolvedValue({ success: false });

        await understandPlanSpeech(onAudioCaptured.mock.calls[0][0] as AudioData, { parser: { parseInput }, crops: [], profile: {} as FarmerProfile });

        expect(parseInput.mock.calls[0][0]).toMatchObject({ idempotencyKey: kept.id });
    });

    it('the microphone does not stop by itself while there is only silence', async () => {
        vi.useFakeTimers();
        try {
            mount();
            h.pcm = noise(1, 0.0004);
            await startSpeaking();
            await act(async () => { vi.advanceTimersByTime(300_000); });
            expect(h.stops).toBe(0);
            expect(screen.getByTestId('mic-stop')).toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('soft or distant speech is not silence', () => {
    it.each([
        ['soft speech', 0.004, 0.0004],
        ['faint, distant speech in a quiet place', 0.0022, 0.0003],
    ])('%s is sent to be understood', async (_name, level, background) => {
        const { onAudioCaptured } = mount();
        await record(join(noise(3, background), speech(4, level, background), noise(3, background)));

        await waitFor(() => expect(onAudioCaptured).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('nothing-heard')).not.toBeInTheDocument();
    });

    it('one short word after a long silence is sent to be understood', async () => {
        const { onAudioCaptured } = mount();
        await record(join(noise(40, 0.0004), speech(0.5, 0.03), noise(5, 0.0004)));

        await waitFor(() => expect(onAudioCaptured).toHaveBeenCalledTimes(1));
    });
});

describe('speech followed by minutes of silence', () => {
    const SCOPE: LogScope = { selectedCropIds: ['grape'], selectedPlotIds: ['p1'], mode: 'single', applyPolicy: 'broadcast' };
    const PROFILE = { activeOperatorId: 'user-1', operators: [] } as unknown as FarmerProfile;

    /** The recording goes the whole real way: recorder -> upload material -> BackendAiClient -> the posted request. */
    const sendRecording = async (pcm: Float32Array) => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        vi.spyOn(BackendAiClient.prototype as unknown as { buildContext: () => unknown }, 'buildContext').mockReturnValue({});
        const { onAudioCaptured } = mount();
        await record(pcm);
        await waitFor(() => expect(onAudioCaptured).toHaveBeenCalledTimes(1));
        const audio = onAudioCaptured.mock.calls[0][0] as AudioData;
        const { result } = await liveEncodedUpload(audio, { userId: 'user-1', farmId: 'farm-1', sessionId: 's-1' });
        const answer = await new BackendAiClient().parseInput({
            type: 'audio', data: result.base64, mimeType: result.mimeType, idempotencyKey: result.idempotencyKey,
            requestPayloadHash: result.requestPayloadHash, segmentMetadataJson: result.segmentMetadataJson,
            inputSpeechDurationMs: result.inputSpeechDurationMs, inputRawDurationMs: result.inputRawDurationMs,
        }, SCOPE, [] as CropProfile[], PROFILE);
        expect(answer.success).toBe(true);
        expect(h.posts).toHaveLength(1);
        return { audio, result, posted: h.posts[0] };
    };

    it('the three silent minutes do not travel to speech-to-text: only what was heard, with a little room around it', async () => {
        const { result, posted } = await sendRecording(join(speech(10, 0.05), noise(180, 0.0004)));

        const sent = posted.get('audio') as Blob;
        const sentSeconds = (sent.size - 44) / (RATE * 2); // a plain 16-bit WAV at 16 kHz
        expect(sent.type).toBe('audio/wav');
        expect(sentSeconds).toBeGreaterThanOrEqual(10);
        expect(sentSeconds).toBeLessThan(14);
        // The request says honestly what it is: the whole length, how much is sent, and which original it was cut from.
        expect(posted.get('inputRawDurationMs')).toBe('190000');
        expect(Number(posted.get('inputSpeechDurationMs'))).toBe(Math.round(sentSeconds * 1000));
        expect(posted.get('requestPayloadHash')).toBe(result.requestPayloadHash);
        expect(JSON.parse(posted.get('segmentMetadata') as string)).toMatchObject({
            wireCopy: 'long-silence-shortened', originalContentSha256: result.requestPayloadHash, totalRawDurationMs: 190_000,
        });
    });

    it('the clip kept on the phone is still his whole original recording', async () => {
        const { audio, result } = await sendRecording(join(speech(10, 0.05), noise(180, 0.0004)));

        expect(await bytesText(audio.blob)).toBe(ORIGINAL);
        expect(await ContentHasher.hashBlob(audio.blob)).toBe(result.requestPayloadHash);
        const rows = await clips();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ id: result.idempotencyKey, mimeType: 'audio/webm', durationMs: 190_000 });
        expect(await bytesText(written.get(rows[0].id)!)).toBe(ORIGINAL);
    });

    it('speech that goes soft after a long silence is still in what is sent', async () => {
        const { posted } = await sendRecording(join(speech(5, 0.05), noise(60, 0.0004), speech(6, 0.0025), noise(60, 0.0004)));

        const sentSeconds = ((posted.get('audio') as Blob).size - 44) / (RATE * 2);
        expect(sentSeconds).toBeGreaterThanOrEqual(11); // both stretches of talk, whole
        expect(sentSeconds).toBeLessThan(19);
    });

    it('ordinary pauses are left alone: the recording goes exactly as recorded', async () => {
        const { posted } = await sendRecording(join(speech(8, 0.05), noise(5, 0.0004), speech(8, 0.05), noise(4, 0.0004)));

        expect(await bytesText(posted.get('audio') as Blob)).toBe(ORIGINAL);
        expect(posted.get('inputSpeechDurationMs')).toBe('25000');
    });
});

describe('the batch recorder (switched off today) holds the same rule', () => {
    /** Its samples are read back from the recording; this stands for the phone's decoder. */
    const decodesTo = (pcm: Float32Array) => vi.stubGlobal('AudioContext', class {
        decodeAudioData = async () => ({ numberOfChannels: 1, sampleRate: RATE, length: pcm.length, getChannelData: () => pcm });
        createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
        createAnalyser() { return { fftSize: 0, getByteTimeDomainData: () => undefined }; }
        close() { return Promise.resolve(); }
    });
    const recordBatch = async (pcm: Float32Array) => {
        decodesTo(pcm);
        Object.defineProperty(globalThis.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
        const onAudioCaptured = vi.fn();
        render(<AudioRecorder onAudioCaptured={onAudioCaptured} />);
        await startSpeaking();
        await pressStop();
        return onAudioCaptured;
    };

    it('nothing heard: not sent, kept, said', async () => {
        const onAudioCaptured = await recordBatch(noise(20, 0.0004));
        expect(await screen.findByTestId('nothing-heard')).toBeInTheDocument();
        expect(onAudioCaptured).not.toHaveBeenCalled();
        expect(await clips()).toHaveLength(1);
    });

    it('soft talk: sent', async () => {
        const onAudioCaptured = await recordBatch(speech(4, 0.004));
        await waitFor(() => expect(onAudioCaptured).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('nothing-heard')).not.toBeInTheDocument();
    });
});
