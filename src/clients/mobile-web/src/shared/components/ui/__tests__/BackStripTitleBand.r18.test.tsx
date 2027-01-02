// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Lane W10) - render tests of the two shared pieces this run changed:
 *   - BackStrip: while shown it is the page's back for the phone's back (`takePageBack`); a closed sheet's strip (`active` false) is not;
 *     a busy strip (`disabled`) waits; it is a way out drawn faint while the mic is open (`data-mic-exit`).
 *   - TitleBand: a line under the name may be a small piece (a chip, a coloured word), and a sheet's scroll can set its slim state.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BackStrip } from '../BackStrip';
import { TitleBand } from '../TitleBand';
import { __resetBackStackForTests, takePageBack } from '../../../../core/navigation/backStack';

beforeEach(() => __resetBackStackForTests());
afterEach(() => cleanup());

describe('BackStrip', () => {
    it('one मागे button at the bottom, a way out while the mic is open; a tap runs its back', () => {
        const onBack = vi.fn();
        render(<BackStrip onBack={onBack} testId="b" />);
        const button = screen.getByTestId('b');
        expect(button).toHaveTextContent('मागे');
        expect(button).toHaveAttribute('data-mic-exit');
        fireEvent.click(button);
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('while shown it is the newest page back; gone, it is not', () => {
        const first = vi.fn();
        const second = vi.fn();
        const { rerender } = render(<><BackStrip onBack={first} testId="one" /><BackStrip onBack={second} testId="two" /></>);
        expect(takePageBack()).toBe(true);
        expect(second).toHaveBeenCalledTimes(1);
        expect(first).not.toHaveBeenCalled();
        rerender(<BackStrip onBack={first} testId="one" />);
        expect(takePageBack()).toBe(true);
        expect(first).toHaveBeenCalledTimes(1);
        cleanup();
        expect(takePageBack()).toBe(false);
    });

    it('the newest back it was given runs (no stale closure)', () => {
        const old = vi.fn();
        const fresh = vi.fn();
        const { rerender } = render(<BackStrip onBack={old} />);
        rerender(<BackStrip onBack={fresh} />);
        takePageBack();
        expect(fresh).toHaveBeenCalledTimes(1);
        expect(old).not.toHaveBeenCalled();
    });

    it('a closed sheet (`active` false) is no page back', () => {
        const onBack = vi.fn();
        render(<BackStrip onBack={onBack} active={false} />);
        expect(takePageBack()).toBe(false);
        expect(onBack).not.toHaveBeenCalled();
    });

    it('busy (`disabled`): the button is off and the phone\'s back does nothing', () => {
        const onBack = vi.fn();
        render(<BackStrip onBack={onBack} disabled testId="b" />);
        expect(screen.getByTestId('b')).toBeDisabled();
        expect(takePageBack()).toBe(true); // taken (the app does not leave), but nothing runs
        expect(onBack).not.toHaveBeenCalled();
    });

    it('English screen reads Back', () => {
        render(<BackStrip onBack={vi.fn()} language="en" testId="b" />);
        expect(screen.getByTestId('b')).toHaveTextContent('Back');
    });
});

describe('TitleBand', () => {
    it('the line under the name may be a small piece (a coloured word with its own test id)', () => {
        render(<TitleBand title="दुरुस्ती" testId="t" sub={<span data-testid="state" className="text-emerald-700">पक्की</span>} />);
        expect(screen.getByTestId('t')).toHaveTextContent('दुरुस्ती');
        expect(screen.getByTestId('t-sub')).toContainElement(screen.getByTestId('state'));
    });

    it('a sheet draws its grab handle; the scroll can be told from outside (`scrolled`)', () => {
        const { rerender } = render(<TitleBand title="नवं बिल" variant="sheet" testId="t" />);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-variant', 'sheet');
        expect(screen.getByTestId('title-band').querySelector('[data-part="handle"]')).not.toBeNull();
        rerender(<TitleBand title="दिवस" testId="t" scrolled />);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-scrolled', 'yes');
        rerender(<TitleBand title="दिवस" testId="t" scrolled={false} />);
        expect(screen.getByTestId('title-band')).toHaveAttribute('data-scrolled', 'no');
    });
});
