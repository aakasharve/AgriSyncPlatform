// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L1, the founder's farm switch "E", 17 Dec 2026). After a switch a round
 * seal in the new farm's colour says "तुम्ही इथे", the role and the farm, like a stamp. It stays 2.4 s when his role changed and 1.6 s
 * when it did not; a tap puts it away sooner; then the focus goes back to the role line. It replaces the 1.8 s "आता: ‹शेत›" note.
 * (No motion under "reduce motion": every animation of E is inside a no-preference block, checked at the end.)
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FARM_SWITCH_NOTE_MS, FarmSwitchNote } from '../FarmSwitchNote';
import { FARM_PALETTE } from '../farmColour';
import { forgetSwitchMoment, noteSwitchMoment, ROLE_LINE_TEST_ID, SEAL_MS_ROLE_CHANGED, SEAL_MS_SAME_ROLE } from '../farmSwitchMoment';

const BROWN = FARM_PALETTE[2]!;
const BROWN_RGB = 'rgb(180, 83, 9)';

let roleLine: HTMLButtonElement;
beforeEach(() => {
    vi.useFakeTimers();
    // the header's role line, which takes the focus back when the seal goes
    roleLine = document.createElement('button');
    roleLine.setAttribute('data-testid', ROLE_LINE_TEST_ID);
    document.body.appendChild(roleLine);
});
afterEach(() => { cleanup(); roleLine.remove(); forgetSwitchMoment(); vi.useRealTimers(); });

const seal = () => screen.queryByTestId('farm-switch-seal');
const wait = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

describe('the seal after a switch', () => {
    it('a round seal in the farm\'s colour: "तुम्ही इथे", the role big, the farm\'s name; no "आता:"', () => {
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        render(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        const veil = seal()!;
        expect(veil).toHaveAttribute('role', 'status');
        expect(veil).toHaveTextContent('तुम्ही इथे');
        expect(veil.textContent).not.toContain('आता');
        const disc = screen.getByTestId('farm-switch-seal-disc');
        expect(disc.className).toContain('rounded-full');
        expect(disc.style.background).toBe(BROWN_RGB);
        expect(disc.style.color).toBe('rgb(255, 255, 255)');
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('मुकादम');
        expect(screen.getByTestId('farm-switch-seal-role').className).toContain('text-[40px]');
        expect(screen.getByTestId('farm-switch-seal-farm')).toHaveTextContent('Arve Farms Khardi');
        // drawn on the page itself, over everything, never inside the blurred header
        expect(veil.parentElement).toBe(document.body);
        expect(veil.className).toContain('fixed');
        expect(veil.className).toContain('inset-0');
    });

    it('2.4 s when his role changed', async () => {
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        render(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        await wait(2399);
        expect(seal()).toBeInTheDocument();
        await wait(1);
        expect(seal()).toBeNull();
    });

    it('1.6 s when his role is the same', async () => {
        noteSwitchMoment({ farmId: 't', name: 'Tanali Farm', role: 'मालक', roleChanged: false });
        render(<FarmSwitchNote farmName="Tanali Farm" colour={BROWN} language="mr" />);
        await wait(1599);
        expect(seal()).toBeInTheDocument();
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('मालक');
        await wait(1);
        expect(seal()).toBeNull();
    });

    it('the times are the founder\'s: 2.4 s and 1.6 s; the header keeps it at most 2.4 s', () => {
        expect(SEAL_MS_ROLE_CHANGED).toBe(2400);
        expect(SEAL_MS_SAME_ROLE).toBe(1600);
        expect(FARM_SWITCH_NOTE_MS).toBe(2400);
    });

    it('a tap puts it away at once; Escape does too', async () => {
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        render(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        fireEvent.click(seal()!);
        expect(seal()).toBeNull();
        cleanup();
        noteSwitchMoment({ farmId: 't', name: 'Tanali Farm', role: 'मालक', roleChanged: false });
        render(<FarmSwitchNote farmName="Tanali Farm" colour={BROWN} language="mr" />);
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(seal()).toBeNull();
    });

    it('when it goes, the focus is back on the role line (after the time, and after a tap)', async () => {
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        render(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        expect(document.activeElement).not.toBe(roleLine);
        await wait(2400);
        expect(document.activeElement).toBe(roleLine);

        cleanup();
        roleLine.blur();
        noteSwitchMoment({ farmId: 't', name: 'Tanali Farm', role: 'मालक', roleChanged: false });
        render(<FarmSwitchNote farmName="Tanali Farm" colour={BROWN} language="mr" />);
        fireEvent.click(seal()!);
        expect(document.activeElement).toBe(roleLine);
    });

    it('a second switch while it shows starts it again with the new farm', async () => {
        noteSwitchMoment({ farmId: 't', name: 'Tanali Farm', role: 'मालक', roleChanged: false });
        const { rerender } = render(<FarmSwitchNote farmName="Tanali Farm" colour={BROWN} language="mr" />);
        await wait(1000);
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        rerender(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('मुकादम');
        await wait(2399);
        expect(seal()).toBeInTheDocument();
        await wait(1);
        expect(seal()).toBeNull();
    });

    it('a farm with no note from the farms screen: the seal says only "तुम्ही इथे" and the farm, never a guessed role, for 1.6 s', async () => {
        render(<FarmSwitchNote farmName="Kadam Mala" colour={BROWN} language="mr" />);
        expect(seal()).toHaveTextContent('तुम्ही इथे');
        expect(screen.getByTestId('farm-switch-seal-farm')).toHaveTextContent('Kadam Mala');
        expect(screen.queryByTestId('farm-switch-seal-role')).toBeNull();
        await wait(1600);
        expect(seal()).toBeNull();
    });

    it('English twin: "You are here", the role, the farm', () => {
        noteSwitchMoment({ farmId: 'k', name: 'Kadam Mala', role: 'Worker', roleChanged: true });
        render(<FarmSwitchNote farmName="Kadam Mala" colour={BROWN} language="en" />);
        expect(seal()).toHaveTextContent('You are here');
        expect(screen.getByTestId('farm-switch-seal-role')).toHaveTextContent('Worker');
        expect(seal()!.textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('reduce motion: nothing moves', () => {
    it('every animation of E (the screen sliding up, the seal fading and stamping) is inside a no-preference block', () => {
        const css = readFileSync(resolve(__dirname, '../farmSwitch.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '');
        expect(css).toMatch(/animation:/);
        expect(outside).not.toMatch(/animation:/);
        for (const cls of ['.farm-switch-screen', '.farm-seal-veil', '.farm-seal']) expect(css).toContain(cls);
    });

    it('the seal and the screen carry those classes', () => {
        noteSwitchMoment({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
        render(<FarmSwitchNote farmName="Arve Farms Khardi" colour={BROWN} language="mr" />);
        expect(seal()!.className).toContain('farm-seal-veil');
        expect(screen.getByTestId('farm-switch-seal-disc').className).toContain('farm-seal');
        expect(seal()!.getAttribute('style')).toContain('--seal-ms: 2400ms');
    });
});
