// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L1, the founder's farm switch "E", 17 Dec 2026). The role line (or the
 * board) opens a FULL screen of his farms, grouped by his role there: "मालक म्हणून", "मुकादम म्हणून", "कामगार म्हणून" (only groups that
 * have a farm). Each farm shows its colour (a round mark with its first letter), its name and his role; the open farm says "सध्या इथे".
 * The join door stays at the end; "शेती तयार करा" stays hidden for someone who owns a farm (R14 B8, pinned in
 * FarmContextSwitcher.hideCreate.r14.test.tsx). ✕ closes. Keyboard: ✕, every farm and the door are buttons in order, with a ring.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FarmSwitcherSheet } from '../FarmContextSwitcher';
import { forgetSwitchMoment, lastSwitchMoment } from '../farmSwitchMoment';
import type { MeContext, MeFarm } from '../../../../core/session/MeContextService';
import { ownsAFarm, ownsNoFarm, switcherRows } from '../../../relationships/relationshipModel';

const seat = (over: Partial<MeFarm> & { farmId: string }): MeFarm => ({
    name: 'पाटील फार्म', farmCode: 'K7M2QP', ownerAccountId: 'acc', role: 'Worker', status: 'Active', joinedVia: 'QrScan',
    plan: 'Free', planValidUntilUtc: null,
    capabilities: { canInvite: false, canVerify: false, canAddCost: true, canSeeBilling: false },
    permissions: [], authorities: [], plotScope: 'OwnWork', plotNames: [],
    ...over,
});
const me = (farms: MeFarm[]): MeContext => ({
    me: { userId: 'u', displayName: 'रामराव', phoneMasked: '******1234', phoneVerifiedAtUtc: null, preferredLanguage: 'mr', authMode: 'Otp' },
    farms,
    share: { referralCode: null, referralsTotal: 0, referralsQualified: 0, benefitsEarned: 0 },
    alerts: [], serverTimeUtc: new Date().toISOString(),
});

// The prototype's four farms: two of his own, one where he is मुकादम, one where he is कामगार (listed out of order on purpose).
const PATIL = seat({ farmId: 'p', name: 'Patil Test Farm', role: 'Worker', plotScope: 'OwnWork' });
const ARVE = seat({ farmId: 'a', name: 'Arve Farms Khardi', role: 'Mukadam', label: 'Mukadam', plotScope: 'ChosenPlots', plotNames: ['G1', 'G2', 'G3'] });
const HOME = seat({ farmId: 'h', name: 'पुरुषोत्तमशेत, खार्डी', role: 'PrimaryOwner', plotScope: 'AllPlots' });
const TANALI = seat({ farmId: 't', name: 'Tanali Farm', role: 'PrimaryOwner', plotScope: 'AllPlots' });
const ALL = me([PATIL, ARVE, HOME, TANALI]);

afterEach(() => { cleanup(); forgetSwitchMoment(); });

const open = (current = 'h', over: Partial<React.ComponentProps<typeof FarmSwitcherSheet>> = {}, language: 'mr' | 'en' = 'mr') => {
    const props = {
        farms: [], currentFarmId: current, onClose: vi.fn(), onSwitch: vi.fn(), onCreateFarm: vi.fn(), onJoinViaQr: vi.fn(),
        rows: switcherRows(ALL, current, language), ownsNoFarm: ownsNoFarm(ALL), hideCreateFarm: ownsAFarm(ALL), language,
        ...over,
    };
    render(<FarmSwitcherSheet {...props} />);
    return props;
};

describe('the farms screen (E): a full screen, grouped by his role', () => {
    it('covers the whole screen as a dialog titled "तुमच्या शेती", with the one मागे strip (R18 W10.2: the ✕ went)', () => {
        open();
        const sheet = screen.getByTestId('farm-switcher-sheet');
        expect(sheet).toHaveAttribute('role', 'dialog');
        expect(sheet).toHaveAttribute('aria-modal', 'true');
        expect(sheet.className).toContain('fixed');
        expect(sheet.className).toContain('inset-0');
        expect(sheet.className).toContain('bg-white');
        expect(screen.getByTestId('farm-switcher-title')).toHaveTextContent('तुमच्या शेती');
        expect(sheet).toHaveAccessibleName('तुमच्या शेती');
        const close = screen.getByTestId('farm-switcher-close');
        expect(close).toHaveAccessibleName('मागे');
        expect(close.style.height).toBe('56px');
    });

    it('headings "मालक म्हणून", "मुकादम म्हणून", "कामगार म्हणून", in that order, each over its own farms; no empty group', () => {
        open();
        const groups = screen.getAllByTestId('farm-switcher-group');
        expect(groups.map(g => within(g).getByTestId('farm-switcher-group-heading').textContent)).toEqual([
            'मालक म्हणून', 'मुकादम म्हणून', 'कामगार म्हणून',
        ]);
        const idsIn = (g: HTMLElement) => within(g).getAllByTestId(/^farm-switcher-row-[a-z]$/).map(r => r.getAttribute('data-testid'));
        expect(idsIn(groups[0]!)).toEqual(['farm-switcher-row-h', 'farm-switcher-row-t']);
        expect(idsIn(groups[1]!)).toEqual(['farm-switcher-row-a']);
        expect(idsIn(groups[2]!)).toEqual(['farm-switcher-row-p']);
        expect(screen.queryByText('सहमालक म्हणून')).toBeNull();
        expect(screen.queryByText('कुटुंब म्हणून')).toBeNull();
    });

    it('each farm: a round mark in its colour with its first letter, its name, his role and plots; the open one says "सध्या इथे"', () => {
        open('h');
        const home = screen.getByTestId('farm-switcher-row-h');
        const mark = within(home).getByTestId('farm-switcher-row-mark');
        expect(mark).toHaveTextContent('पु');
        expect(mark.className).toContain('rounded-full');
        expect(mark).toHaveAttribute('aria-hidden', 'true');
        expect(within(home).getByTestId('farm-switcher-row-name')).toHaveTextContent('पुरुषोत्तमशेत, खार्डी');
        expect(within(home).getByTestId('farm-switcher-row-word')).toHaveTextContent('मालक');
        expect(within(home).getByTestId('farm-switcher-row-plots')).toHaveTextContent('सर्व प्लॉट');
        expect(within(home).getByTestId('farm-switcher-row-current')).toHaveTextContent('सध्या इथे');
        expect(home).toHaveAttribute('aria-current', 'true');

        const arve = screen.getByTestId('farm-switcher-row-a');
        expect(within(arve).getByTestId('farm-switcher-row-mark')).toHaveTextContent('A');
        expect(within(arve).getByTestId('farm-switcher-row-word')).toHaveTextContent('मुकादम');
        // Marathi digits
        expect(within(arve).getByTestId('farm-switcher-row-plots')).toHaveTextContent('३ प्लॉट');
        expect(within(arve).queryByTestId('farm-switcher-row-current')).toBeNull();
        expect(arve).not.toHaveAttribute('aria-current');
        expect(within(screen.getByTestId('farm-switcher-row-p')).getByTestId('farm-switcher-row-plots')).toHaveTextContent('स्वतःचं काम');
    });

    it('the open farm is tinted and edged in its colour; the mark is its colour on its tint; the others are plain white', () => {
        open('h');
        const home = screen.getByTestId('farm-switcher-row-h');
        const mark = within(home).getByTestId('farm-switcher-row-mark');
        const ink = mark.style.color;
        expect(ink).toMatch(/^rgb\(/);
        expect(home.style.background).toBe(mark.style.background);
        expect(home.style.borderColor).toBe(ink);
        expect(within(home).getByTestId('farm-switcher-row-current').style.background).toBe(ink);
        expect(within(home).getByTestId('farm-switcher-row-current').style.color).toBe('rgb(255, 255, 255)');
        const tanali = screen.getByTestId('farm-switcher-row-t');
        expect(tanali.style.background).toBe('rgb(255, 255, 255)');
        expect(tanali.style.borderColor).toBe('transparent');
        expect(tanali).toHaveAttribute('data-farm-colour');
    });

    it('the join door is at the end, after every farm; no "शेती तयार करा" for an owner (R14 B8)', () => {
        open();
        const join = screen.getByTestId('farm-switcher-join');
        expect(join).toHaveTextContent('कोड किंवा QR ने सामील व्हा');
        for (const r of screen.getAllByTestId(/^farm-switcher-row-[a-z]$/)) {
            expect(r.compareDocumentPosition(join) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        expect(screen.queryByText('शेती तयार करा')).toBeNull();
    });

    it('✕ closes; Escape closes; a tap on a farm switches', () => {
        const props = open('h');
        fireEvent.click(screen.getByTestId('farm-switcher-close'));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(props.onClose).toHaveBeenCalledTimes(2);
        fireEvent.click(screen.getByTestId('farm-switcher-row-a'));
        expect(props.onSwitch).toHaveBeenCalledWith('a');
    });

    it('English twin: "Your farms", "As Owner", "As Mukadam", "As Worker", "Current"; no Marathi but the names', () => {
        open('h', {}, 'en');
        const text = screen.getByTestId('farm-switcher-sheet').textContent ?? '';
        expect(screen.getAllByTestId('farm-switcher-group-heading').map(h => h.textContent)).toEqual(['As Owner', 'As Mukadam', 'As Worker']);
        expect(text).toContain('Your farms');
        expect(text).toContain('Current');
        expect(text.replace('पुरुषोत्तमशेत, खार्डी', '').replace(/पु/, '')).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('the farms screen: keyboard', () => {
    it('opening moves the focus to the back strip; closing gives it back to what opened it', () => {
        const opener = document.createElement('button');
        opener.textContent = 'opener';
        document.body.appendChild(opener);
        opener.focus();
        const { unmount } = render(
            <FarmSwitcherSheet farms={[]} currentFarmId="h" onClose={vi.fn()} onSwitch={vi.fn()} onCreateFarm={vi.fn()} onJoinViaQr={vi.fn()}
                rows={switcherRows(ALL, 'h', 'mr')} hideCreateFarm language="mr" />,
        );
        expect(document.activeElement).toBe(screen.getByTestId('farm-switcher-close'));
        unmount();
        expect(document.activeElement).toBe(opener);
        opener.remove();
    });

    it('each farm, the join door and the back strip are buttons, in that order; the farms and the door each with a clear ring', () => {
        open();
        const buttons = within(screen.getByTestId('farm-switcher-sheet')).getAllByRole('button');
        expect(buttons.map(b => b.getAttribute('data-testid'))).toEqual([
            'farm-switcher-row-h', 'farm-switcher-row-t', 'farm-switcher-row-a', 'farm-switcher-row-p', 'farm-switcher-join', 'farm-switcher-close',
        ]);
        for (const b of buttons) expect(b).toHaveAttribute('type', 'button');
        for (const b of buttons.slice(0, -1)) expect(b.className).toContain('focus-visible:ring-[3px]');
        // every farm is a large target
        for (const r of screen.getAllByTestId(/^farm-switcher-row-[a-z]$/)) expect(r.className).toContain('min-h-[76px]');
    });

    it('Tab stays inside the screen: from the back strip (last) to the first farm, and Shift+Tab from the first farm to the strip', () => {
        open();
        const sheet = screen.getByTestId('farm-switcher-sheet');
        const close = screen.getByTestId('farm-switcher-close');
        const first = screen.getByTestId('farm-switcher-row-h');
        close.focus();
        fireEvent.keyDown(sheet, { key: 'Tab' });
        expect(document.activeElement).toBe(first);
        fireEvent.keyDown(sheet, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(close);
    });
});

describe('the farms screen leaves a note for the seal (which role, and whether it changed)', () => {
    it('to a farm where his role is different: that farm, that role, role changed', () => {
        open('h');
        fireEvent.click(screen.getByTestId('farm-switcher-row-a'));
        expect(lastSwitchMoment()).toMatchObject({ farmId: 'a', name: 'Arve Farms Khardi', role: 'मुकादम', roleChanged: true });
    });

    it('to another farm of his own: the same role, not changed', () => {
        open('h');
        fireEvent.click(screen.getByTestId('farm-switcher-row-t'));
        expect(lastSwitchMoment()).toMatchObject({ farmId: 't', name: 'Tanali Farm', role: 'मालक', roleChanged: false });
    });

    it('a tap on the farm already open is not a switch: no note', () => {
        open('h');
        fireEvent.click(screen.getByTestId('farm-switcher-row-h'));
        expect(lastSwitchMoment()).toBeNull();
    });
});
