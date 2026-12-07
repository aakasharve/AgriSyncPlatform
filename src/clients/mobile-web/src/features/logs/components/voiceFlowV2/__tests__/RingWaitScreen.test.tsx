// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (part 03, A4; founder 28 Nov) — the log tab's screen after stop:
 *   - "जतन झालं ✓" pops when his recording is really kept (the save path's 'kept' event), with ONE success buzz and ONE soft sound;
 *   - then the app's brain animation, waiting, with "श्रमसाथी समजून घेत आहे" (the name as the approved screen 4 writes it), for as long as the real answer is pending (no timer
 *     ends it: it leaves only when the app's status changes); it never tells or lights a part by itself.
 * Test-build repair 04 (founder 4 Dec 2026): the brain of the final design's screen 4 - the existing cinematic scene, not a new one.
 */
import '@testing-library/jest-dom/vitest';
import React, { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sound = vi.hoisted(() => ({ play: vi.fn(() => true) }));
/** The canvas scene itself cannot draw in jsdom: what is asked of it is recorded. */
const brain = vi.hoisted(() => ({ mounts: [] as Array<{ data: { nodes: Array<{ id: string; label: string; state: string }> }; opts: { waiting?: boolean; haptics?: unknown; sound?: boolean; coreWord?: string }; destroyed: boolean }> }));
vi.mock('../../shramsathi/understandingRing/cinematicEngine', () => ({
    mountCinematicRing: (_el: HTMLElement, data: never, opts: never) => {
        const m = { data, opts, destroyed: false };
        brain.mounts.push(m);
        return { ready: Promise.resolve(), duration: 0, play: () => undefined, seek: () => undefined, setSound: () => undefined, destroy: () => { m.destroyed = true; } };
    },
}));
vi.mock('../../../../../shared/utils/softChime', () => ({ playSoftChime: sound.play }));
vi.mock('../../../../../i18n/LanguageContext', () => {
    const ctx = () => ({ language: 'mr', setLanguage: () => undefined, t: (k: string) => k });
    return { useOptionalLanguage: ctx, useLanguage: ctx };
});

import { noteVoiceJourney, resetVoiceJourneyForTests } from '../../../../../infrastructure/voice/voiceJourneySignal';
import { hapticFeedback } from '../../../../../shared/utils/haptics';
import type { AgriLogResponse } from '../../../../../domain/types/log.types';
import { RingWaitScreen, SAVED_POP_MS } from '../RingWaitScreen';
import { VoiceLayer } from '../VoiceLayer';
import { forgetRecordingLimitEnd, noteRecordingLimitEnded } from '../../../../voice/components/recorder/RecordingLimit';

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const alive = () => brain.mounts.filter(m => !m.destroyed);
const told = () => alive().flatMap(m => m.data.nodes.filter(n => n.state !== 'neutral'));

let success: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    // Timers and the clock are faked; the ring's animation frames stay real (fast-forwarding minutes of frames is only slow, not a test).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-11-28T10:00:00.000Z'));
    resetVoiceJourneyForTests();
    sound.play.mockClear();
    brain.mounts.length = 0;
    forgetRecordingLimitEnd();
    success = vi.spyOn(hapticFeedback, 'success');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetVoiceJourneyForTests(); });

describe('A4 — the screen after stop', () => {
    it('the brain animation, waiting, with "श्रमसाथी समजून घेत आहे": the existing scene, eight parts, none told', () => {
        render(<RingWaitScreen />);
        // the approved screen 4: please wait over the brain, who is at work at its foot, "समजलं" (the default word) in the core
        expect(screen.getByTestId('ring-wait-head')).toHaveTextContent('थोडं थांबा…');
        expect(screen.getByTestId('ring-wait-head')).toHaveTextContent('पुन्हा बोलायची गरज नाही');
        expect(screen.getByTestId('ring-wait-line')).toHaveTextContent('श्रमसाथी समजून घेत आहे');
        expect(screen.getByTestId('ring-wait-line').textContent).not.toContain('श्रम साथी');
        expect(screen.getByTestId('ring-wait-brain').compareDocumentPosition(screen.getByTestId('ring-wait-line')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(alive()[0].opts.coreWord).toBeUndefined();
        expect(screen.getByTestId('ring-wait-brain')).toContainElement(screen.getByTestId('brain-waiting'));
        expect(alive()).toHaveLength(1);
        const [m] = alive();
        expect(m.opts.waiting).toBe(true);
        expect(m.opts.sound).toBe(false);
        // founder 7 Dec 2026: it buzzes through the app's own haptics, and tells the app when its flow has played out
        expect(typeof m.opts.haptics).toBe('function');
        expect((m.opts as { waitSignal?: unknown }).waitSignal).toBeDefined();
        // founder 7 Dec 2026: it moves even where the device asks for less motion (his PC saw a still picture)
        expect((m.opts as { ignoreReducedMotion?: boolean }).ignoreReducedMotion).toBe(true);
        expect(m.data.nodes.map(n => n.id)).toEqual(['work', 'labour', 'inputs', 'water', 'machinery', 'expenses', 'observations', 'reminders']);
        expect(m.data.nodes[0].label).toBe('झालेली कामे');
        // the two names with a stroke are drawn on two lines, as screen 4 has them
        expect(m.data.nodes.find(n => n.id === 'water')?.label).toBe('पाणी /<br>सिंचन');
        expect(m.data.nodes.find(n => n.id === 'machinery')?.label).toBe('यंत्र /<br>मशीनरी');
        expect(told()).toHaveLength(0);
        expect(screen.queryByTestId('sathi-ring')).not.toBeInTheDocument();
        expect(screen.queryByTestId('ring-wait-limit')).not.toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/\bAI\b/);
    });

    it('when the length limit ended the recording, the screen says so (never a silent stop)', () => {
        noteRecordingLimitEnded(Date.now() - 2_000);
        render(<RingWaitScreen />);
        expect(screen.getByTestId('ring-wait-limit')).toHaveTextContent('१० मिनिटांची मर्यादा झाली म्हणून रेकॉर्डिंग थांबलं');
    });

    it('"जतन झालं ✓" pops when the recording is really kept: ONE success buzz, ONE soft sound; then it steps aside, the brain stays', () => {
        render(<RingWaitScreen />);
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'audio', durationMs: 12_000 }); });
        expect(screen.getByTestId('saved-pop-title')).toHaveTextContent('जतन झालं ✓');
        expect(success).toHaveBeenCalledTimes(1);
        expect(sound.play).toHaveBeenCalledTimes(1);
        // the pop says only what is true now: no "आजचं काम जतन झालं" (the work is not understood yet)
        expect(screen.getByTestId('saved-pop')).not.toHaveTextContent('आजचं काम');
        advance(SAVED_POP_MS + 10);
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(screen.getByTestId('ring-wait')).toBeInTheDocument();
        // later real events never buzz or pop again, and never light a part here
        act(() => { noteVoiceJourney({ kind: 'understood', draft: { summary: 'x' } as unknown as AgriLogResponse }); });
        act(() => { noteVoiceJourney({ kind: 'written', logIds: ['L-1'] }); });
        expect(success).toHaveBeenCalledTimes(1);
        expect(sound.play).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(alive()).toHaveLength(1);
        expect(brain.mounts).toHaveLength(1);
        expect(told()).toHaveLength(0);
    });

    it('a tap closes the pop at once', () => {
        render(<RingWaitScreen />);
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'audio' }); });
        fireEvent.click(screen.getByTestId('saved-pop'));
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(screen.getByTestId('ring-wait-saved')).toHaveTextContent('जतन झालं ✓');
        expect(alive()).toHaveLength(1);
    });

    // register S8 — the approved screen 4's top right: "जतन झालं ✓", only once the recording is really on this phone
    it('after the pop, "जतन झालं ✓" stays in the top right for as long as the wait; never before the recording is kept', () => {
        render(<RingWaitScreen />);
        advance(30_000);
        expect(screen.queryByTestId('ring-wait-saved')).not.toBeInTheDocument();
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'audio' }); });
        expect(screen.queryByTestId('ring-wait-saved')).not.toBeInTheDocument();   // the pop is saying it
        advance(SAVED_POP_MS + 10);
        expect(screen.getByTestId('ring-wait-top')).toContainElement(screen.getByTestId('ring-wait-saved'));
        act(() => { noteVoiceJourney({ kind: 'understood', draft: { summary: 'x' } as unknown as AgriLogResponse }); });
        advance(10 * 60_000);
        expect(screen.getByTestId('ring-wait-saved')).toHaveTextContent(/^जतन झालं ✓$/);
    });

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — typed words' 'kept' is sent only after they are written on the phone.
    it('typed words: no mark until their "kept" (sent after the write), then the same pop, mark, one buzz', () => {
        render(<RingWaitScreen />);
        advance(30_000);
        expect(document.body.textContent).not.toContain('जतन झालं');
        expect(success).not.toHaveBeenCalled();
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'text' }); });
        expect(screen.getByTestId('saved-pop')).toHaveTextContent('जतन झालं ✓');
        expect(success).toHaveBeenCalledTimes(1);
        expect(sound.play).toHaveBeenCalledTimes(1);
        advance(SAVED_POP_MS + 10);
        expect(screen.getByTestId('ring-wait-saved')).toHaveTextContent(/^जतन झालं ✓$/);
    });

    it('in the voice layer the mark sits in the layer\'s top row, beside the place, where no other chip is', () => {
        render(<VoiceLayer step="processing" flush placeLabel="द्राक्ष 1"><RingWaitScreen /></VoiceLayer>);
        expect(screen.queryByTestId('ring-wait-top')).not.toBeInTheDocument();
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'audio' }); });
        advance(SAVED_POP_MS + 10);
        const mark = screen.getByTestId('ring-wait-saved');
        expect(screen.getByTestId('voice-layer-top-right')).toContainElement(mark);
        expect(screen.getByTestId('voice-layer-top')).toContainElement(screen.getByTestId('voice-layer-place'));
        expect(screen.queryByTestId('voice-layer-chip')).not.toBeInTheDocument();
        expect(screen.getByTestId('voice-layer-body').className).not.toMatch(/\bpx-4\b|\bpb-4\b/);   // the panel runs edge to edge
        expect(screen.getByTestId('voice-layer-top').className).toContain('min-h-[calc(52px');      // the drawing's top row
        expect(screen.getByTestId('voice-layer-top').className).toContain('pt-2.5');
    });

    it('control: every other step of the voice layer keeps its own top row', () => {
        render(<VoiceLayer step="other" placeLabel="द्राक्ष 1"><p>x</p></VoiceLayer>);
        const top = screen.getByTestId('voice-layer-top').className;
        expect(top).not.toContain('min-h-');
        expect(top).toMatch(/\bpt-2\b/);
        expect(top).not.toContain('pt-2.5');
    });

    it('with no top row of the layer\'s, the screen\'s own row is the drawing\'s 52 px', () => {
        render(<RingWaitScreen />);
        expect(screen.getByTestId('ring-wait-top').style.minHeight).toContain('52px');
    });

    it('nothing kept yet (offline, or a failure before the save): no pop, no buzz, no sound', () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
        render(<RingWaitScreen />);
        advance(60_000);
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(screen.queryByTestId('ring-wait-saved')).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
        expect(sound.play).not.toHaveBeenCalled();
    });

    it('a recording kept long before this screen (an earlier one) does not pop', () => {
        noteVoiceJourney({ kind: 'kept', input: 'audio' }, Date.now() - 10 * 60_000);
        render(<RingWaitScreen />);
        expect(screen.queryByTestId('saved-pop')).not.toBeInTheDocument();
        expect(success).not.toHaveBeenCalled();
    });

    it('it stays while the real answer is pending, however long: only the app\'s status takes it away (no timer)', async () => {
        let answer: () => void = () => undefined;
        const parse = new Promise<void>((resolve) => { answer = resolve; });
        const Router: React.FC = () => {
            const [status, setStatus] = useState<'processing' | 'success'>('processing');
            useEffect(() => { void parse.then(() => setStatus('success')); }, []);
            return status === 'processing' ? <RingWaitScreen /> : <p data-testid="result">result</p>;
        };
        render(<Router />);
        act(() => { noteVoiceJourney({ kind: 'kept', input: 'audio' }); });
        for (const ms of [5_000, 60_000, 10 * 60_000]) {
            advance(ms);
            expect(screen.getByTestId('ring-wait')).toBeInTheDocument();
            expect(alive()).toHaveLength(1);
            expect(told()).toHaveLength(0);
            expect(screen.queryByTestId('result')).not.toBeInTheDocument();
        }
        await act(async () => { answer(); await parse; });
        expect(screen.queryByTestId('ring-wait')).not.toBeInTheDocument();
        expect(screen.getByTestId('result')).toBeInTheDocument();
        expect(alive()).toHaveLength(0);
    });
});
