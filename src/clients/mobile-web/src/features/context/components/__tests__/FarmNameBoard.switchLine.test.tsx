// @vitest-environment jsdom
/**
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L1, the founder's farm switch "E", 17 Dec 2026; it replaces R16 P7's
 * colour line inside the board and its gold "शेत बदला" pill).
 * The board stays as it is: the farm's name on the green and brass. Under it, ONE quiet line: the role word in the farm's own colour,
 * underlined in that colour, the plots beside it in grey. The role is written once. With a second farm the line is a button (a tap area
 * of at least 48 px, a small ⌄) and it, or the board, opens the farms; with one farm it is plain text.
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

const line = () => screen.getByTestId('farm-role-line');
const word = () => screen.getByTestId('farm-role-line-word');
const underline = () => screen.getByTestId('farm-role-line-underline');

describe('FarmNameBoard (E): the board as today, one quiet role line under it', () => {
    it('the board no longer carries the colour line or the "शेत बदला" pill; the role is written once, under the board', () => {
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch />);
        const board = screen.getByTestId('farm-nameboard');
        expect(board).toHaveTextContent('Arve Farm');
        expect(screen.queryByTestId('farm-nameboard-line')).toBeNull();
        expect(screen.queryByTestId('farm-nameboard-switch')).toBeNull();
        expect(screen.queryByTestId('farm-nameboard-here')).toBeNull();
        expect(screen.queryByText('शेत बदला')).toBeNull();
        // the line is outside the board, after it
        expect(board).not.toContainElement(line());
        expect(board.compareDocumentPosition(line()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.getAllByText('मालक')).toHaveLength(1);
    });

    it('the role word is in the farm\'s colour and underlined in it; the plots beside it in grey', () => {
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch />);
        expect(word()).toHaveTextContent('मालक');
        expect(word().style.color).toBe(rgb(BROWN.ink));
        expect(underline().style.background).toBe(rgb(BROWN.ink));
        expect(underline()).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByTestId('farm-role-line-scope')).toHaveTextContent('सर्व प्लॉट');
        expect(screen.getByTestId('farm-role-line-scope').style.color).toBe('rgb(87, 83, 78)');
        expect(line()).toHaveAttribute('data-farm-colour', 'brown');
    });

    it('two farms: the line is a button of at least 48 px with a ⌄; it opens the farms, and so does the board', () => {
        const onOpen = vi.fn();
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch onOpenFarmSwitcher={onOpen} />);
        expect(line().tagName).toBe('BUTTON');
        expect(line()).toHaveAttribute('type', 'button');
        expect(line()).toHaveAttribute('aria-haspopup', 'dialog');
        expect(line().className).toContain('min-h-[48px]');
        expect(screen.getByTestId('farm-role-line-chevron')).toBeInTheDocument();
        fireEvent.click(line());
        expect(onOpen).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('farm-nameboard'));
        expect(onOpen).toHaveBeenCalledTimes(2);
    });

    it('the line shows a clear ring when reached with the keyboard', () => {
        render(<FarmNameBoard {...base} colour={BROWN} canSwitch />);
        expect(line().className).toContain('focus-visible:ring-[3px]');
        expect(line().className).toContain('focus-visible:ring-blue-600');
    });

    it('one farm: the line still says who he is, but it is plain text, no ⌄, nothing to tap', () => {
        const onOpen = vi.fn();
        render(<FarmNameBoard {...base} colour={GREEN} onOpenFarmSwitcher={onOpen} />);
        expect(line().tagName).toBe('DIV');
        expect(word()).toHaveTextContent('मालक');
        expect(word().style.color).toBe(rgb(GREEN.ink));
        expect(screen.queryByTestId('farm-role-line-chevron')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        fireEvent.click(line());
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('after a switch the line takes the new farm\'s colour and role', () => {
        const { rerender } = render(<FarmNameBoard {...base} colour={GREEN} canSwitch />);
        expect(underline().style.background).toBe(rgb(GREEN.ink));
        rerender(<FarmNameBoard {...base} farmName="Bhosale Vasti" hereLine="मुकादम · 2 प्लॉट" colour={BROWN} canSwitch />);
        expect(word()).toHaveTextContent('मुकादम');
        expect(word().style.color).toBe(rgb(BROWN.ink));
        expect(underline().style.background).toBe(rgb(BROWN.ink));
        // Marathi mode prints its numbers in Devanagari digits
        expect(screen.getByTestId('farm-role-line-scope')).toHaveTextContent('२ प्लॉट');
    });

    it('the role word alone (before the farm\'s plots are known): no plots, no stray dot', () => {
        render(<FarmNameBoard {...base} hereLine="कामगार" colour={BROWN} canSwitch />);
        expect(word()).toHaveTextContent('कामगार');
        expect(screen.queryByTestId('farm-role-line-scope')).toBeNull();
        expect(line().textContent).not.toContain('·');
    });

    it('no role known: no line at all (the board alone)', () => {
        render(<FarmNameBoard {...base} hereLine={null} colour={BROWN} canSwitch />);
        expect(screen.queryByTestId('farm-role-line')).toBeNull();
        expect(screen.getByTestId('farm-nameboard')).toBeInTheDocument();
    });

    it('a disabled header keeps the line but opens nothing', () => {
        const onOpen = vi.fn();
        render(<FarmNameBoard {...base} colour={GREEN} canSwitch disabled onOpenFarmSwitcher={onOpen} />);
        fireEvent.click(line());
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('English twin in DM Sans; Marathi in Noto Sans Devanagari; big letters (18 px role, 13 px plots)', () => {
        render(<FarmNameBoard {...base} language="en" hereLine="Owner · All plots" colour={GREEN} canSwitch />);
        expect(word()).toHaveTextContent('Owner');
        expect(screen.getByTestId('farm-role-line-scope')).toHaveTextContent('All plots');
        expect(line().style.fontFamily).toContain('DM Sans');
        expect(word().className).toContain('text-[18px]');
        expect(screen.getByTestId('farm-role-line-scope').className).toContain('text-[13px]');
        cleanup();
        render(<FarmNameBoard {...base} colour={GREEN} canSwitch />);
        expect(line().style.fontFamily).toContain('Noto Sans Devanagari');
    });

    it('without a colour (no farm list yet) the line is drawn in a plain dark ink', () => {
        render(<FarmNameBoard {...base} />);
        expect(word()).toHaveTextContent('मालक');
        expect(word().style.color).toBe('rgb(68, 64, 60)');
        expect(underline().style.background).toBe('rgb(68, 64, 60)');
    });
});
