// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L4, P7 as the founder changed it, 16 Dec): "show more aesthetic design, just a
 * small switcher at the bottom, and the line and colour design that you had built earlier - a certain colour will always be there for a
 * different role / different farm when it's switched."
 * The board shows (1) a line in the farm's own colour carrying the role ("मालक · सर्व प्लॉट"), always, and (2) only for an account with more
 * than one farm, a small "शेत बदला" pill with a two-way arrow at the board's bottom edge.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import FarmNameBoard from '../FarmNameBoard';
import { FARM_PALETTE } from '../farmColour';

afterEach(() => cleanup());
const BROWN = FARM_PALETTE[2]!;
const GREEN = FARM_PALETTE[0]!;
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const base = { farmName: 'Arve Farm', onOpenFarmSwitcher: vi.fn(), hereLine: 'मालक · सर्व प्लॉट', language: 'mr' as const };

describe('FarmNameBoard: the farm colour line and the small switcher', () => {
    it('the role is written in a line in the farm\'s own colour, for one farm as well as many', () => {
        render(<FarmNameBoard {...base} colour={BROWN} />);
        const line = screen.getByTestId('farm-nameboard-line');
        expect(line.style.background).toBe(rgb(BROWN.ink));
        expect(line).toHaveAttribute('data-farm-colour', 'brown');
        expect(screen.getByTestId('farm-nameboard-here')).toHaveTextContent('मालक · सर्व प्लॉट');
        expect(line).toContainElement(screen.getByTestId('farm-nameboard-here'));
        expect(screen.queryByTestId('farm-nameboard-switch')).toBeNull();
    });

    it('after a switch the line takes the new farm\'s colour and role', () => {
        const { rerender } = render(<FarmNameBoard {...base} colour={GREEN} canSwitch />);
        expect(screen.getByTestId('farm-nameboard-line').style.background).toBe(rgb(GREEN.ink));
        rerender(<FarmNameBoard {...base} farmName="Bhosale Vasti" hereLine="मुकादम · 2 प्लॉट" colour={BROWN} canSwitch />);
        expect(screen.getByTestId('farm-nameboard-line').style.background).toBe(rgb(BROWN.ink));
        expect(screen.getByTestId('farm-nameboard-here')).toHaveTextContent('मुकादम · 2 प्लॉट');
    });

    it('a small pill "शेत बदला" with a two-way arrow sits at the bottom edge, only when there is a second farm; the old tiny chevron is gone', () => {
        const onOpen = vi.fn();
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch onOpenFarmSwitcher={onOpen} />);
        const pill = screen.getByTestId('farm-nameboard-switch');
        expect(pill).toHaveTextContent('शेत बदला');
        expect(pill.querySelector('svg')).not.toBeNull();
        expect(screen.queryByTestId('farm-nameboard-switch-mark')).toBeNull();
        expect(screen.getByTestId('farm-nameboard').tagName).toBe('BUTTON');
        fireEvent.click(pill);
        expect(onOpen).toHaveBeenCalledTimes(1);
        // at the bottom: it follows the name and the line in the board
        const board = screen.getByTestId('farm-nameboard');
        const all = Array.from(board.querySelectorAll('[data-testid]')).map(e => e.getAttribute('data-testid'));
        expect(all.indexOf('farm-nameboard-switch')).toBeGreaterThan(all.indexOf('farm-nameboard-line'));
    });

    it('English twin, and a disabled board keeps the pill but opens nothing', () => {
        const onOpen = vi.fn();
        render(<FarmNameBoard {...base} language="en" hereLine="Owner · All plots" colour={GREEN} canSwitch disabled onOpenFarmSwitcher={onOpen} />);
        expect(screen.getByTestId('farm-nameboard-switch')).toHaveTextContent('Switch farm');
        fireEvent.click(screen.getByTestId('farm-nameboard-switch'));
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('the pill and the line use the project fonts (Devanagari sans for Marathi), 11 px or more', () => {
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch />);
        expect(screen.getByTestId('farm-nameboard-switch').getAttribute('style')).toContain('Noto Sans Devanagari');
        for (const id of ['farm-nameboard-switch', 'farm-nameboard-here']) {
            expect(screen.getByTestId(id).className).not.toMatch(/text-\[(\d|10)(\.\d+)?px\]/);
        }
    });

    it('without a colour (no farm list yet) the role line is as it was: plain text, no coloured bar', () => {
        render(<FarmNameBoard {...base} />);
        expect(screen.getByTestId('farm-nameboard-here')).toHaveTextContent('मालक · सर्व प्लॉट');
        expect(screen.queryByTestId('farm-nameboard-line')).toBeNull();
    });
});
