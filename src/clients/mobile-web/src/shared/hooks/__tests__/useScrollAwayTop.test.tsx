// @vitest-environment jsdom
/** spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026) - the top menu slides away with the finger. */
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLIM_BAR_PX, useScrollAwayTop } from '../useScrollAwayTop';
import { readFullScreenTrial } from '../../../infrastructure/storage/FullScreenTrialStore';

const MENU = 200;

const Harness: React.FC<{ enabled?: boolean; screenKey?: string }> = ({ enabled = true, screenKey = 'home' }) => {
    const scrollRef = React.useRef<HTMLElement>(null);
    const topRef = React.useRef<HTMLDivElement>(null);
    const away = useScrollAwayTop(enabled, scrollRef, topRef, screenKey);
    return (
        <>
            <div ref={topRef} data-testid="top">menu</div>
            <main ref={scrollRef} data-testid="page">page</main>
            <output data-testid="state">{`${away.height}|${away.hidden}`}</output>
            <button type="button" onClick={away.show}>show</button>
        </>
    );
};

const page = () => screen.getByTestId('page');
const top = () => screen.getByTestId('top');
const scrollTo = (y: number) => {
    page().scrollTop = y;
    act(() => { page().dispatchEvent(new Event('scroll')); });
};

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MENU);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    window.localStorage.clear();
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the top menu that slides away', () => {
    it('moves up exactly as far as the page has been scrolled, and is gone after its own height', () => {
        render(<Harness />);
        scrollTo(60);
        expect(top().style.transform).toBe('translateY(-60px)');
        expect(page().style.getPropertyValue('--top-shown')).toBe(`${MENU - 60}px`);

        scrollTo(450);
        expect(top().style.transform).toBe(`translateY(-${MENU}px)`);
        expect(page().style.getPropertyValue('--top-shown')).toBe(`${SLIM_BAR_PX}px`);
        expect(screen.getByTestId('state').textContent).toBe(`${MENU}|true`);
    });

    it('comes back as soon as the finger goes the other way, deep in the page', () => {
        render(<Harness />);
        scrollTo(900);
        scrollTo(850);
        expect(top().style.transform).toBe(`translateY(-${MENU - 50}px)`);
    });

    it('is back without moving the page when the slim bar asks for it', () => {
        render(<Harness />);
        scrollTo(600);
        act(() => { screen.getByRole('button', { name: 'show' }).click(); });
        expect(top().style.transform).toBe('');
        expect(page().scrollTop).toBe(600);
        expect(screen.getByTestId('state').textContent).toBe(`${MENU}|false`);
    });

    it('puts itself back after a very small swipe', () => {
        render(<Harness />);
        scrollTo(20);
        act(() => { vi.advanceTimersByTime(200); });
        expect(top().style.transform).toBe('');
    });

    it('finishes a real swipe, so one swipe gives the whole screen', () => {
        render(<Harness />);
        const glide = vi.fn();
        page().scrollTo = glide as unknown as HTMLElement['scrollTo'];
        scrollTo(110);
        act(() => { vi.advanceTimersByTime(200); });
        expect(glide).toHaveBeenCalledWith({ top: MENU, behavior: 'smooth' });
    });

    it('opens a new screen with the menu in place', () => {
        const view = render(<Harness screenKey="home" />);
        scrollTo(600);
        view.rerender(<Harness screenKey="reflect" />);
        expect(top().style.transform).toBe('');
    });

    it('does nothing at all while the trial is off', () => {
        render(<Harness enabled={false} />);
        scrollTo(600);
        expect(top().style.transform).toBe('');
        expect(screen.getByTestId('state').textContent).toBe('0|false');
    });
});

describe('who sees the trial', () => {
    it('only a phone that asked for it, until it asks to stop', () => {
        expect(readFullScreenTrial('')).toBe(false);
        expect(readFullScreenTrial('?fullscreen=1')).toBe(true);
        expect(readFullScreenTrial('')).toBe(true);
        expect(readFullScreenTrial('?fullscreen=0')).toBe(false);
        expect(readFullScreenTrial('')).toBe(false);
    });
});
