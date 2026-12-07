// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Founder 7 Dec 2026: the brain screen's flow plays to its end however long it takes. The app keeps drawing that screen from the
 * answer until the scene says it is full; failures are never held, and nothing is held when no scene is animating.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppStatus } from '../../../types';
import { brainWait } from '../../../shared/utils/brainWait';
import { HOLD_FINISH_MS, HOLD_MARGIN_MS, useHeldStatus } from '../useHeldStatus';

const FLOW_END = 8800;
const held = () => renderHook(({ s }: { s: AppStatus }) => useHeldStatus(s), { initialProps: { s: 'processing' as AppStatus } });

beforeEach(() => { vi.useFakeTimers(); brainWait.end(); });
afterEach(() => { cleanup(); brainWait.end(); vi.useRealTimers(); });

describe('useHeldStatus', () => {
    it('keeps the brain screen after an early answer, until the scene is full', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        act(() => { vi.advanceTimersByTime(2000); });
        view.rerender({ s: 'success' });
        expect(view.result.current).toBe('processing');
        expect(brainWait.answered()).toBe(true);
        act(() => { vi.advanceTimersByTime(5000); });
        expect(view.result.current).toBe('processing');
        act(() => { brainWait.full(); });
        expect(view.result.current).toBe('success');
    });

    it('holds a result that asks to be confirmed in the same way', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        view.rerender({ s: 'confirming' });
        expect(view.result.current).toBe('processing');
    });

    it('holds the check-and-save answer, which arrives as idle after the voice hook marks it', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        brainWait.answerArrived();
        view.rerender({ s: 'idle' });
        expect(view.result.current).toBe('processing');
        act(() => { brainWait.full(); });
        expect(view.result.current).toBe('idle');
    });

    it('never holds idle (a failure), error or a new recording', () => {
        for (const next of ['idle', 'error', 'recording'] as AppStatus[]) {
            brainWait.begin(FLOW_END);
            const view = held();
            view.rerender({ s: next });
            expect(view.result.current).toBe(next);
            view.unmount();
        }
    });

    it.each(['error', 'recording'] as AppStatus[])('never holds %s, even after an answer was marked', (next) => {
        brainWait.begin(FLOW_END);
        const view = held();
        brainWait.answerArrived();
        view.rerender({ s: next });
        expect(view.result.current).toBe(next);
    });

    it('lets go at once if something else happens while it holds', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        view.rerender({ s: 'success' });
        view.rerender({ s: 'idle' });
        expect(view.result.current).toBe('idle');
    });

    it('holds nothing when no scene is animating', () => {
        const view = held();
        view.rerender({ s: 'success' });
        expect(view.result.current).toBe('success');
    });

    it('goes on by itself if the scene never draws another frame (a hidden tab)', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        view.rerender({ s: 'success' });
        act(() => { vi.advanceTimersByTime(FLOW_END + HOLD_FINISH_MS + HOLD_MARGIN_MS + 10); });
        expect(view.result.current).toBe('success');
    });

    it('lets go when the scene is taken down', () => {
        brainWait.begin(FLOW_END);
        const view = held();
        view.rerender({ s: 'success' });
        act(() => { brainWait.end(); });
        expect(view.result.current).toBe('success');
    });
});
