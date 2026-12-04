// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026):
 *   - the app is told the mic is open from the first moment of OPENING; leaving mid-start closes the mic and sends nothing;
 *   - a restart before the old recording has finished leaves Stop working;
 *   - a microphone that dies is said at once, waits for his Stop, and what is sent is called cut;
 *   - the screen is kept awake while he records and released after.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeTrack extends EventTarget {
    readyState: 'live' | 'ended' = 'live';
    muted = false;
    stop() { this.readyState = 'ended'; }
}

interface Made { track: FakeTrack; open: () => void; close: () => void; stops: number }
const h = vi.hoisted(() => ({ made: [] as unknown[], holdStart: false, holdStop: false }));
const made = () => h.made as Made[];

vi.mock('../../../../i18n/LanguageContext', () => {
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../../infrastructure/voice/StreamingPcmRecorder', () => ({
    StreamingPcmRecorder: class {
        liveStream: MediaStream | null = null;
        track = new FakeTrack();
        stops = 0;
        open: () => void = () => undefined;
        close: () => void = () => undefined;
        constructor() { h.made.push(this); }
        start = () => new Promise<void>(resolve => {
            const opened = () => {
                const tracks = [this.track];
                this.liveStream = { getTracks: () => tracks, getAudioTracks: () => tracks } as unknown as MediaStream;
                resolve();
            };
            if (h.holdStart) this.open = opened; else opened();
        });
        stop = () => new Promise(resolve => {
            this.stops += 1;
            const closed = () => { this.liveStream = null; resolve({ pcm: new Float32Array(16000).fill(0.2), sampleRate: 16000, durationMs: 9000 }); };
            if (h.holdStop) this.close = closed; else closed();
        });
    },
}));

import AudioRecorderStreaming from '../AudioRecorderStreaming';
import { MIC_INSTRUCTION } from '../recorder/recorderWords';
import { forgetRecordingEnding, recordingCutJustEnded } from '../recorder/recordingEndings';
import { isMicOpen } from '../../../../shared/utils/recordingPathBusy';

const release = vi.fn(async () => undefined);
beforeEach(() => {
    h.made.length = 0;
    h.holdStart = false;
    h.holdStop = false;
    release.mockClear();
    forgetRecordingEnding();
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: vi.fn(async () => ({ release })) } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tapMic = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: MIC_INSTRUCTION })); }); };
const tap = async (testId: string) => { await act(async () => { fireEvent.click(screen.getByTestId(testId)); }); };
const settle = async (what: () => void) => { await act(async () => { what(); await new Promise(r => setTimeout(r, 0)); }); };
const recording = () => screen.getByTestId('mic-ui').getAttribute('data-recording');

describe('AudioRecorderStreaming — protection from the first moment', () => {
    it('the mic is "open" while it is still opening; leaving then closes it and sends nothing', async () => {
        h.holdStart = true;
        const sent = vi.fn();
        const view = render(<AudioRecorderStreaming onAudioCaptured={sent} />);
        await tapMic();
        expect(isMicOpen()).toBe(true);
        view.unmount();
        expect(isMicOpen()).toBe(false);
        await settle(() => made()[0].open());
        expect(made()[0].stops).toBeGreaterThan(0);
        expect(sent).not.toHaveBeenCalled();
        expect(isMicOpen()).toBe(false);
    });

    it('open while listening, and the screen is kept awake; both end after Stop', async () => {
        const sent = vi.fn();
        render(<AudioRecorderStreaming onAudioCaptured={sent} />);
        await tapMic();
        expect(recording()).toBe('yes');
        expect(isMicOpen()).toBe(true);
        await tap('mic-stop');
        await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(isMicOpen()).toBe(false));
        expect(release).toHaveBeenCalledTimes(1);
        expect(recordingCutJustEnded()).toBeNull();
    });

    it('cancel, then the mic again before the old one has closed: the new recording\'s Stop works', async () => {
        const sent = vi.fn();
        render(<AudioRecorderStreaming onAudioCaptured={sent} />);
        await tapMic();
        h.holdStop = true;
        await tap('mic-cancel');
        await tapMic(); // the first recording has not finished closing
        h.holdStop = false;
        await settle(() => made()[0].close());
        await waitFor(() => expect(recording()).toBe('yes'));
        expect(made()).toHaveLength(2);
        expect(isMicOpen()).toBe(true);
        await tap('mic-stop');
        await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
        expect(made()[1].stops).toBe(1);
    });
});

describe('AudioRecorderStreaming — a microphone that dies', () => {
    it('is said at once, nothing is sent until HIS tap, and what is sent is called cut', async () => {
        const sent = vi.fn();
        const processing = vi.fn(() => { expect(recordingCutJustEnded()).toBe('certain'); });
        render(<AudioRecorderStreaming onAudioCaptured={sent} onProcessingStart={processing} />);
        await tapMic();
        await settle(() => made()[0].track.dispatchEvent(new Event('ended')));
        expect(screen.getByTestId('mic-capture-title')).toHaveTextContent('आवाज बंद झाला');
        expect(screen.getByTestId('mic-clock')).toHaveAttribute('data-frozen', 'yes');
        expect(recording()).toBe('yes');
        expect(sent).not.toHaveBeenCalled();
        await tap('mic-capture-send');
        await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
        expect(processing).toHaveBeenCalledTimes(1);
    });

    it('"cancel and say it again": the dead one is dropped, a new one opens, nothing of the old is sent', async () => {
        const sent = vi.fn();
        render(<AudioRecorderStreaming onAudioCaptured={sent} />);
        await tapMic();
        await settle(() => made()[0].track.dispatchEvent(new Event('ended')));
        await tap('mic-capture-again');
        await waitFor(() => expect(made()).toHaveLength(2));
        await waitFor(() => expect(screen.queryByTestId('mic-capture-warning')).toBeNull());
        expect(recording()).toBe('yes');
        expect(sent).not.toHaveBeenCalled();
        expect(recordingCutJustEnded()).toBeNull();
    });
});
