// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 phone test, note on N-G/H: "the back navigation is overlapped") - the one back strip मागे
 * is never covered. A floating note (a toast, the setup hub's error note) sits at the bar's room; while the strip rides on the
 * tabs that room is under the strip, so the note rises above the strip (`useNoteBottom`). The strip says where it is on screen
 * (`useBackStripPlace`) only while it really shows: a closed sheet's strip, or one stepped away while he types, is not there.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { BackStrip, BACK_STRIP_ON_TABS_CLEARANCE, useBackStripPlace, useNoteBottom } from '../BackStrip';
import ActionToast from '../ActionToast';
import { BOTTOM_BAR_CLEARANCE } from '../../../utils/bottomBar';
import { __resetBackStackForTests } from '../../../../core/navigation/backStack';

/** The app's bottom bar, as `BottomNavigation` draws it (the strip reads its `data-hidden`). */
const Tabs: React.FC<{ hidden?: boolean }> = ({ hidden = false }) => <nav data-testid="bottom-nav" data-hidden={hidden ? 'yes' : 'no'} />;

const Probe: React.FC = () => {
    const place = useBackStripPlace();
    const bottom = useNoteBottom();
    return <p data-testid="probe" data-place={place ?? 'none'} data-bottom={bottom} />;
};
const probe = () => screen.getByTestId('probe');

beforeEach(() => __resetBackStackForTests());
afterEach(() => cleanup());

describe('the back strip says where it is; a floating note rises above it on the tabs', () => {
    it('no strip: the note sits at the bar\'s room', () => {
        render(<><Tabs /><Probe /></>);
        expect(probe()).toHaveAttribute('data-place', 'none');
        expect(probe()).toHaveAttribute('data-bottom', BOTTOM_BAR_CLEARANCE);
    });

    it('a strip riding on the tabs: the note rises above the strip', () => {
        render(<><Tabs /><BackStrip onBack={vi.fn()} testId="b" /><Probe /></>);
        expect(screen.getByTestId('back-strip')).toHaveAttribute('data-place', 'tabs');
        expect(probe()).toHaveAttribute('data-place', 'tabs');
        expect(probe()).toHaveAttribute('data-bottom', BACK_STRIP_ON_TABS_CLEARANCE);
        // the room is counted from the same parts the strip is drawn with: the bar's row, the strip's lane and a gap
        expect(BACK_STRIP_ON_TABS_CLEARANCE).toMatch(/^calc\(\d+px \+ var\(--safe-area-inset-bottom/);
        expect(Number(/calc\((\d+)px/.exec(BACK_STRIP_ON_TABS_CLEARANCE)?.[1])).toBeGreaterThan(78 + 68);
    });

    it('a strip on the screen\'s edge (no tabs under it): the bar\'s room is already above it', () => {
        render(<><Tabs hidden /><BackStrip onBack={vi.fn()} aboveTabs={false} /><Probe /></>);
        expect(probe()).toHaveAttribute('data-place', 'edge');
        expect(probe()).toHaveAttribute('data-bottom', BOTTOM_BAR_CLEARANCE);
    });

    it('a closed sheet\'s strip (`active` false) is not on screen; a strip that went away is not either', () => {
        const { rerender } = render(<><Tabs /><BackStrip onBack={vi.fn()} active={false} /><Probe /></>);
        expect(probe()).toHaveAttribute('data-place', 'none');
        rerender(<><Tabs /><BackStrip onBack={vi.fn()} /><Probe /></>);
        expect(probe()).toHaveAttribute('data-place', 'tabs');
        rerender(<><Tabs /><Probe /></>);
        expect(probe()).toHaveAttribute('data-place', 'none');
    });

    it('while he types the strip steps away: the note goes back to the bar\'s room', () => {
        vi.useFakeTimers();
        try {
            render(<><Tabs /><input data-testid="field" /><BackStrip onBack={vi.fn()} /><Probe /></>);
            expect(probe()).toHaveAttribute('data-place', 'tabs');
            act(() => { screen.getByTestId('field').focus(); });
            expect(screen.getByTestId('back-strip')).toHaveAttribute('data-away', 'yes');
            expect(probe()).toHaveAttribute('data-place', 'none');
        } finally {
            vi.useRealTimers();
        }
    });

    it('the app toast (ActionToast) reads that room: above the strip while it rides on the tabs', () => {
        const { container, rerender } = render(<><Tabs /><ActionToast message="जतन झालं" onDismiss={vi.fn()} duration={0} /></>);
        const toast = () => container.querySelector<HTMLElement>('[data-testid="action-toast"]');
        expect(toast()).toHaveAttribute('data-bottom', BOTTOM_BAR_CLEARANCE);
        rerender(<><Tabs /><BackStrip onBack={vi.fn()} /><ActionToast message="जतन झालं" onDismiss={vi.fn()} duration={0} /></>);
        expect(toast()).toHaveAttribute('data-bottom', BACK_STRIP_ON_TABS_CLEARANCE);
    });
});
