// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: voice-flow-v2-2026-11-23 (Task 3 + amendments Verifier 1, H4, H5) — calm hints while he is silent, a nudge
 * to stop when he is done; ONE fixed hint slot from t=0 so the stop never moves; no live region while the mic is open.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecorderFace, type RecorderFaceProps } from '../RecorderFace';
import { VOICE_FLOW_MR } from '../../../flowV2/voiceFlowWords';
import { AUTO_STOP_SEC, AUTO_STOP_WARN_SEC } from '../recorderWords';
import { __resetBackStackForTests, dismissTopOverlay } from '../../../../../core/navigation/backStack';
import { isMicOpen } from '../../../../../shared/utils/recordingPathBusy';

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

function face(over: Partial<RecorderFaceProps> = {}) {
    const props: RecorderFaceProps = {
        isRecording: true, seconds: 0, level: undefined, onStart: vi.fn(), onStop: vi.fn(), onCancel: vi.fn(),
        flowV2: { silenceHelp: true }, ...over,
    };
    const view = render(<RecorderFace {...props} />);
    return { props, rerender: (o: Partial<RecorderFaceProps>) => view.rerender(<RecorderFace {...props} {...o} />) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); __resetBackStackForTests(); });

describe('RecorderFace — silence help (flowV2.silenceHelp)', () => {
    it('the hint slot is there from t=0, before the stop, quiet for screen readers', () => {
        face({ level: 0.02 });
        const slot = screen.getByTestId('mic-hint-slot');
        expect(slot).toHaveAttribute('role', 'note');
        expect(slot).toHaveAttribute('aria-live', 'off');
        expect(slot.textContent).toBe('');
        // in the flow ABOVE the stop ring, never over it
        expect(slot.compareDocumentPosition(screen.getByTestId('mic-stop')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        advance(9000);
        expect(screen.getByTestId('mic-hint-slot')).toBe(slot);
        expect(screen.queryAllByRole('status')).toHaveLength(0);
    });

    it('no hint at all while the level is not measurable', () => {
        face({ level: undefined });
        advance(20_000);
        expect(screen.getByTestId('mic-hint-slot').textContent).toBe('');
    });

    it('one example at 4 s, three prompts at 9 s, the stop note at 16 s', () => {
        face({ level: 0.02 });
        advance(3900);
        expect(screen.queryByTestId('mic-hint-coachOne')).not.toBeInTheDocument();
        advance(100);
        expect(screen.getByTestId('mic-hint-coachOne')).toHaveTextContent(VOICE_FLOW_MR.coachOne);
        advance(5000);
        const prompts = screen.getByTestId('mic-hint-prompts');
        VOICE_FLOW_MR.prompts.forEach(p => expect(prompts).toHaveTextContent(p.q));
        advance(7000);
        expect(screen.getByTestId('mic-hint-stopNote')).toHaveTextContent(VOICE_FLOW_MR.stopNote);
    });

    it('undefined first, real levels after: the hints still come', () => {
        const { rerender } = face({ level: undefined });
        advance(300);
        rerender({ level: 0.03 });
        advance(3700);
        expect(screen.getByTestId('mic-hint-coachOne')).toBeInTheDocument();
    });

    it('after speech then 5 s of quiet: "finished?" above the stop, the stop pulses and still stops in one tap', () => {
        const { props, rerender } = face({ level: 0.02 });
        rerender({ level: 0.3 });
        advance(500);
        rerender({ level: 0 });
        advance(4400);
        expect(screen.queryByTestId('mic-hint-doneAsk')).not.toBeInTheDocument();
        advance(600);
        const ask = screen.getByTestId('mic-hint-doneAsk');
        expect(ask).toHaveTextContent(VOICE_FLOW_MR.doneAskTitle);
        expect(ask).toHaveTextContent(VOICE_FLOW_MR.doneAskBody);
        expect(screen.getByTestId('mic-stop-attention')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('mic-stop'));
        expect(props.onStop).toHaveBeenCalledTimes(1);
        rerender({ level: 0.3 });
        advance(500);
        expect(screen.queryByTestId('mic-hint-doneAsk')).not.toBeInTheDocument();
    });

    it('the old 10 s stop hint never shows with the silence help', () => {
        const { rerender } = face({ level: 0.3 });
        rerender({ seconds: 11, level: 0.3 });
        advance(11_000);
        expect(screen.queryByTestId('mic-stop-hint')).not.toBeInTheDocument();
    });

    it('without flowV2 the face is today\'s: no slot, the old hint at 10 s', () => {
        const { rerender } = face({ flowV2: undefined, level: 0.02 });
        expect(screen.queryByTestId('mic-hint-slot')).not.toBeInTheDocument();
        rerender({ seconds: 10 });
        expect(screen.getByTestId('mic-stop-hint')).toBeInTheDocument();
        expect(screen.getByTestId('mic-stop-attention')).toBeInTheDocument();
    });
});

/**
 * spec: plr-d10-redesign-real-integration-2026-10-25, test-build repair 03 (founder 4 Dec 2026) — the microphone never stops on its
 * own: not on a pause, not on silence, not on a level it cannot measure, not on the phone's back button. Only his stop (or cancel)
 * ends it; the one length limit is said for a whole minute first.
 */
describe('RecorderFace — only he ends the recording (repair 03)', () => {
    // Timers and the clock are faked; the ring's animation frames stay real (fast-forwarding minutes of frames is only slow).
    beforeEach(() => { vi.useRealTimers(); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });

    const FACES: Array<[string, RecorderFaceProps['flowV2']]> = [
        ['the log tab\'s listening screen', { silenceHelp: true, listening: true, card: { armSeq: 1, placeLabel: () => 'द्राक्ष' } }],
        ['the earlier v2 recording screen', { silenceHelp: true }],
        ['today\'s recorder (flag off)', undefined],
    ];

    it.each(FACES)('%s: speech, then two minutes of quiet — still recording, nothing stopped or cancelled', (_n, flowV2) => {
        const { props, rerender } = face({ level: 0.02, flowV2 });
        rerender({ level: 0.3 });
        advance(1500);
        rerender({ level: 0.02 });
        advance(120_000);
        expect(props.onStop).not.toHaveBeenCalled();
        expect(props.onCancel).not.toHaveBeenCalled();
        expect(screen.getByTestId('mic-ui')).toHaveAttribute('data-recording', 'yes');
        expect(screen.queryByTestId('mic-stop-quiet')).not.toBeInTheDocument();
        expect(document.body.textContent).not.toContain('आपोआप थांब');
    });

    it.each([['a quiet room', 0.02], ['a level stuck at exactly 0', 0], ['no level at all', undefined]] as const)(
        'an AUTO-started recording with %s is never thrown away', async (_n, level) => {
            const flowV2 = { silenceHelp: true, listening: true, card: { armSeq: 1, placeLabel: () => 'द्राक्ष' } };
            const { props, rerender } = face({ isRecording: false, flowV2 });
            await act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); });
            rerender({ isRecording: true, level, flowV2 });
            advance(90_000);
            expect(props.onCancel).not.toHaveBeenCalled();
            expect(props.onStop).not.toHaveBeenCalled();
        });

    it('his one tap on the red stop ends it', () => {
        const { props } = face({ level: 0.02 });
        advance(30_000);
        fireEvent.click(screen.getByTestId('mic-stop'));
        expect(props.onStop).toHaveBeenCalledTimes(1);
    });

    it('while the mic is open the phone\'s back button is swallowed and the page swipe is told; both end with the recording', () => {
        const { props, rerender } = face({ level: 0.3 });
        expect(isMicOpen()).toBe(true);
        act(() => { expect(dismissTopOverlay()).toBe(true); });
        act(() => { expect(dismissTopOverlay()).toBe(true); });
        expect(props.onStop).not.toHaveBeenCalled();
        expect(props.onCancel).not.toHaveBeenCalled();
        rerender({ isRecording: false });
        expect(isMicOpen()).toBe(false);
        expect(dismissTopOverlay()).toBe(false);
    });

    it('the length limit is said for its whole last minute, clearly, and not before', () => {
        const { rerender } = face({ level: 0.3, seconds: AUTO_STOP_WARN_SEC - 1 });
        expect(screen.queryByTestId('mic-limit-warning')).not.toBeInTheDocument();
        rerender({ seconds: AUTO_STOP_WARN_SEC });
        expect(AUTO_STOP_SEC - AUTO_STOP_WARN_SEC).toBe(60);
        expect(screen.getByTestId('mic-limit-warning')).toHaveTextContent('१० मिनिटांची मर्यादा जवळ आली');
        expect(screen.getByTestId('mic-auto-stop')).toHaveTextContent('६० सेकंदात आपोआप थांबेल');
    });
});
