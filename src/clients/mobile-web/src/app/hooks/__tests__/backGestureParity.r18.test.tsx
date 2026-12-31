// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W10.3) - the phone's back (swipe or button) does what the back strip does:
 *   1. it goes where the strip goes (an inner page, a flow step one step back, a sheet closes first);
 *   2. on the home screen it does not leave the app where the strip would not: a flow step drawn on home takes it one step back;
 *      with no strip on screen it leaves as before.
 */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
    cb: null as null | (() => void),
    exitApp: vi.fn(async () => {}),
    minimizeApp: vi.fn(async () => {}),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/app', () => ({
    App: {
        addListener: async (_evt: string, cb: () => void) => { h.cb = cb; return { remove: async () => {} }; },
        exitApp: () => h.exitApp(),
        minimizeApp: () => h.minimizeApp(),
    },
}));

import { useAndroidBackButton } from '../useAndroidBackButton';
import { useAppNavigation } from '../useAppNavigation';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { __resetBackStackForTests } from '../../../core/navigation/backStack';
import { BackStrip } from '../../../shared/components/ui/BackStrip';

let nav: ReturnType<typeof useAppNavigation>;

/** A crop → plot flow drawn on the home screen: the strip shows on the plot step and goes one step back (the crop he picked stays). */
const Flow: React.FC = () => {
    const [step, setStep] = useState<'crop' | 'plot'>('plot');
    const [crop] = useState('grape');
    return (
        <div data-testid="flow" data-step={step} data-crop={crop}>
            {step === 'plot' && <BackStrip onBack={() => setStep('crop')} aboveTabs={false} testId="flow-back" />}
        </div>
    );
};

const Sheet: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    useBackDismiss(true, onClose);
    return <div data-testid="sheet"><BackStrip onBack={onClose} aboveTabs={false} testId="sheet-back" /></div>;
};

const App: React.FC<{ page?: React.ReactNode }> = ({ page }) => {
    nav = useAppNavigation();
    useAndroidBackButton({ goBack: nav.goBack, isBusy: () => false });
    return <>{page}</>;
};

const flush = () => act(async () => { await Promise.resolve(); });
const pressBack = async () => { await act(async () => { h.cb?.(); await Promise.resolve(); }); };

beforeEach(() => {
    __resetBackStackForTests();
    h.cb = null;
    h.exitApp.mockClear();
    h.minimizeApp.mockClear();
});
afterEach(() => cleanup());

describe("the phone's back does what the back strip does", () => {
    it('an inner page: back runs the strip\'s own back, exactly as a tap on it does', async () => {
        const onBack = vi.fn();
        const { rerender } = render(<App />);
        await flush();
        act(() => nav.setCurrentRoute('profile'));
        act(() => nav.setCurrentRoute('settings'));
        rerender(<App page={<BackStrip onBack={onBack} testId="page-back" />} />);

        fireEvent.click(screen.getByTestId('page-back'));
        expect(onBack).toHaveBeenCalledTimes(1);
        await pressBack();
        expect(onBack).toHaveBeenCalledTimes(2);
        expect(nav.currentRoute).toBe('settings'); // the strip decided, not the app's own history
        expect(h.exitApp).not.toHaveBeenCalled();
    });

    it('a flow step: back goes one step back and keeps his choice, the same state as tapping मागे', async () => {
        render(<App page={<Flow />} />);
        await flush();
        await pressBack();
        const byGesture = { step: screen.getByTestId('flow').dataset.step, crop: screen.getByTestId('flow').dataset.crop };
        cleanup();
        __resetBackStackForTests();
        render(<App page={<Flow />} />);
        await flush();
        fireEvent.click(screen.getByTestId('flow-back'));
        const byTap = { step: screen.getByTestId('flow').dataset.step, crop: screen.getByTestId('flow').dataset.crop };
        expect(byGesture).toEqual({ step: 'crop', crop: 'grape' });
        expect(byGesture).toEqual(byTap);
    });

    it('a sheet over a page: back closes the sheet first; the page under it stays', async () => {
        const pageBack = vi.fn();
        const closeSheet = vi.fn();
        render(<App page={<><BackStrip onBack={pageBack} testId="page-back" /><Sheet onClose={closeSheet} /></>} />);
        await flush();
        await pressBack();
        expect(closeSheet).toHaveBeenCalledTimes(1);
        expect(pageBack).not.toHaveBeenCalled();
    });

    it('a strip that is busy (a save in flight) does nothing on the phone\'s back either, and the app does not leave', async () => {
        const onBack = vi.fn();
        render(<App page={<BackStrip onBack={onBack} disabled testId="page-back" />} />);
        await flush();
        expect(screen.getByTestId('page-back')).toBeDisabled();
        await pressBack();
        expect(onBack).not.toHaveBeenCalled();
        expect(h.exitApp).not.toHaveBeenCalled();
    });

    it('a sheet kept mounted while closed (`active` false) never takes the back', async () => {
        const closedSheetBack = vi.fn();
        render(<App page={<BackStrip onBack={closedSheetBack} active={false} testId="closed-back" />} />);
        await flush();
        await pressBack();
        expect(closedSheetBack).not.toHaveBeenCalled();
        expect(h.exitApp).toHaveBeenCalledTimes(1); // home, nothing on screen to go back to: leaves as before
    });
});

describe('the home screen', () => {
    it('with a flow step shown on home, back goes one step back and does not leave the app', async () => {
        render(<App page={<Flow />} />);
        await flush();
        expect(nav.currentRoute).toBe('main');
        await pressBack();
        expect(screen.getByTestId('flow').dataset.step).toBe('crop');
        expect(h.exitApp).not.toHaveBeenCalled();
        // the step is back at its start (no strip): the next back leaves, as the home screen always did
        await pressBack();
        expect(h.exitApp).toHaveBeenCalledTimes(1);
    });

    it('with no strip on home, back leaves as before', async () => {
        render(<App />);
        await flush();
        await pressBack();
        expect(h.exitApp).toHaveBeenCalledTimes(1);
    });
});
