// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): a dead or suspended microphone is
 * never invisible. The watch names every way the sound can stop, keeps the clock honest, and the screens say it: on the recording
 * screen at once, and after Stop (a partial recording is never passed off as whole).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../i18n/LanguageContext', () => {
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k });
    return { useOptionalLanguage: ctx, useLanguage: ctx };
});

import { RESUME_WAIT_MS, STALL_MS, watchCapture, type CaptureState } from '../captureWatch';
import { holdScreenAwake } from '../wakeLock';
import { CaptureWarning } from '../CaptureWarning';
import { AfterStopNotice } from '../AfterStopNotice';
import { forgetRecordingEnding, noteRecordingCut, noteRecordingLimitEnded } from '../recordingEndings';

class FakeTrack extends EventTarget {
    readyState: 'live' | 'ended' = 'live';
    muted = false;
}
const streamOf = (...tracks: FakeTrack[]) => ({ getTracks: () => tracks, getAudioTracks: () => tracks }) as unknown as MediaStream;
const fire = (target: EventTarget, name: string) => target.dispatchEvent(new Event(name));

let hidden = false;
beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
    hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    forgetRecordingEnding();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('watchCapture — every way the sound can stop', () => {
    it('the microphone\'s track ends: dead and cut, and the captured time stands still', () => {
        const track = new FakeTrack();
        const seen: CaptureState[] = [];
        const watch = watchCapture({ stream: streamOf(track) }, s => seen.push(s));
        vi.advanceTimersByTime(5000);
        fire(track, 'ended');
        expect(seen.at(-1)).toEqual({ lost: 'ended', dead: true, cut: true, maybeCut: false });
        vi.advanceTimersByTime(60_000);
        expect(watch.capturedMs()).toBe(5000);
        watch.stop();
    });

    it('muted by the system, then back: said both times, and it stays "cut"; the muted time is not counted', () => {
        const track = new FakeTrack();
        const seen: CaptureState[] = [];
        const watch = watchCapture({ stream: streamOf(track) }, s => seen.push(s));
        vi.advanceTimersByTime(2000);
        fire(track, 'mute');
        expect(seen.at(-1)?.lost).toBe('muted');
        vi.advanceTimersByTime(7000);
        fire(track, 'unmute');
        expect(seen.at(-1)).toEqual({ lost: null, dead: false, cut: true, maybeCut: false });
        vi.advanceTimersByTime(1000);
        expect(watch.capturedMs()).toBe(3000);
        watch.stop();
    });

    it('a suspended audio context: one resume is tried; still suspended = a loss', () => {
        let state = 'running';
        let heard: (s: string) => void = () => undefined;
        const resume = vi.fn(async () => undefined);
        const seen: CaptureState[] = [];
        const watch = watchCapture({ context: { state: () => state, watch: l => { heard = l; return () => undefined; }, resume } }, s => seen.push(s));
        state = 'suspended';
        heard(state);
        expect(resume).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(RESUME_WAIT_MS);
        expect(seen.at(-1)?.lost).toBe('suspended');
        watch.stop();
    });

    it('frames stop arriving though nothing says why: "stalled"; a frame takes it back', () => {
        const seen: CaptureState[] = [];
        const watch = watchCapture({ context: { state: () => 'running', watch: () => () => undefined, resume: async () => undefined } }, s => seen.push(s));
        for (let i = 0; i < 20; i += 1) { vi.advanceTimersByTime(500); watch.frame(); }
        expect(seen).toHaveLength(0);
        vi.advanceTimersByTime(STALL_MS + 1100);
        expect(seen.at(-1)?.lost).toBe('stalled');
        watch.frame();
        expect(seen.at(-1)).toMatchObject({ lost: null, cut: true });
        watch.stop();
    });

    it('the app goes to the background: sound MAY be missing — never said as certain', () => {
        const seen: CaptureState[] = [];
        const watch = watchCapture({}, s => seen.push(s));
        hidden = true;
        fire(document, 'visibilitychange');
        expect(seen).toEqual([{ lost: null, dead: false, cut: false, maybeCut: true }]);
        watch.stop();
    });
});

describe('holdScreenAwake', () => {
    it('asks for the screen, releases after; a refusal, or no wake lock at all, changes nothing', async () => {
        const release = vi.fn(async () => undefined);
        const request = vi.fn(async () => ({ release }));
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
        const done = holdScreenAwake();
        await vi.advanceTimersByTimeAsync(0);
        expect(request).toHaveBeenCalledWith('screen');
        done();
        expect(release).toHaveBeenCalledTimes(1);

        request.mockRejectedValue(new Error('NotAllowedError'));
        const refused = holdScreenAwake();
        await vi.advanceTimersByTimeAsync(0);
        expect(() => refused()).not.toThrow();
        Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
        expect(() => holdScreenAwake()()).not.toThrow();
    });
});

describe('what the screens say', () => {
    const lost: CaptureState = { lost: 'ended', dead: true, cut: true, maybeCut: false };

    it('on the recording screen: at once, with what is kept, and his two choices', () => {
        const send = vi.fn();
        const again = vi.fn();
        render(<CaptureWarning capture={lost} seconds={42} onSend={send} onAgain={again} />);
        expect(screen.getByTestId('mic-capture-title')).toHaveTextContent('आवाज बंद झाला');
        expect(screen.getByTestId('mic-capture-kept')).toHaveTextContent('०:४२');
        fireEvent.click(screen.getByTestId('mic-capture-send'));
        fireEvent.click(screen.getByTestId('mic-capture-again'));
        expect(send).toHaveBeenCalledTimes(1);
        expect(again).toHaveBeenCalledTimes(1);
    });

    it('nothing wrong: nothing drawn', () => {
        const { container } = render(<><CaptureWarning capture={{ lost: null, dead: false, cut: false, maybeCut: false }} seconds={3} onSend={vi.fn()} /><AfterStopNotice /></>);
        expect(container).toBeEmptyDOMElement();
    });

    it('after Stop: the limit and a certain or possible cut are said; a new recording forgets them', () => {
        render(<AfterStopNotice />);
        act(() => { noteRecordingCut('possible'); });
        expect(screen.getByTestId('after-stop-cut')).toHaveAttribute('data-cut', 'possible');
        act(() => { noteRecordingCut('certain'); noteRecordingLimitEnded(); });
        expect(screen.getByTestId('after-stop-cut')).toHaveAttribute('data-cut', 'certain');
        expect(screen.getByTestId('ring-wait-limit')).toBeInTheDocument();
        act(() => { forgetRecordingEnding(); });
        expect(screen.queryByTestId('after-stop-notice')).toBeNull();
    });
});
