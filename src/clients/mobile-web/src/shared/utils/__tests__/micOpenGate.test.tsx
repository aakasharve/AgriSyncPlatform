// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): ONE fact, "a recorder holds the
 * microphone", and while it holds, no tap outside the recorder, no back button, no tab and no route change takes his recording away.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdMicOpen, isMicOpen, refuseTapWhileMicOpen } from '../recordingPathBusy';
import { __resetBackStackForTests, dismissTopOverlay, registerBackDismiss } from '../../../core/navigation/backStack';
import { useAppNavigation } from '../../../app/hooks/useAppNavigation';

const releases: Array<() => void> = [];
const open = () => { const done = holdMicOpen(); releases.push(done); return done; };
afterEach(() => { releases.splice(0).forEach(done => done()); cleanup(); __resetBackStackForTests(); });

describe('the shared "mic is open" fact', () => {
    it('is counted: two holders, each released once', () => {
        const a = open();
        const b = open();
        a(); a();
        expect(isMicOpen()).toBe(true);
        expect(document.body.getAttribute('data-mic-open')).toBe('yes');
        b();
        expect(isMicOpen()).toBe(false);
        expect(document.body.hasAttribute('data-mic-open')).toBe(false);
    });

    it('a screen that holds a mic refuses every tap outside the recorder while it is open', () => {
        const leave = vi.fn();
        const stop = vi.fn();
        render(
            <div onClickCapture={refuseTapWhileMicOpen}>
                <button type="button" onClick={leave}>leave</button>
                <div data-mic-safe><button type="button" onClick={stop}>stop</button></div>
            </div>,
        );
        const done = open();
        fireEvent.click(screen.getByText('leave'));
        fireEvent.click(screen.getByText('stop'));
        expect(leave).not.toHaveBeenCalled();
        expect(stop).toHaveBeenCalledTimes(1);
        done();
        fireEvent.click(screen.getByText('leave'));
        expect(leave).toHaveBeenCalledTimes(1);
    });

    it('the phone\'s back is swallowed: nothing is dismissed, and the app is not left', () => {
        const dismiss = vi.fn();
        registerBackDismiss(dismiss);
        const done = open();
        expect(dismissTopOverlay()).toBe(true);
        expect(dismiss).not.toHaveBeenCalled();
        done();
        expect(dismissTopOverlay()).toBe(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it('routes and home tabs do not move while it is open', () => {
        const { result } = renderHook(() => useAppNavigation());
        act(() => { result.current.setMainView('log'); });
        const route = result.current.currentRoute;
        const view = result.current.mainView;
        const done = open();
        act(() => {
            result.current.setCurrentRoute('labour');
            result.current.openPlace('profile');
            result.current.setMainView('reflect');
            result.current.navigateTo('settings');
            result.current.goBackOr('labour');
            expect(result.current.goBack()).toBe(true);
        });
        expect(result.current.currentRoute).toBe(route);
        expect(result.current.mainView).toBe(view);
        done();
        act(() => { result.current.setCurrentRoute('labour'); });
        expect(result.current.currentRoute).toBe('labour');
    });
});
