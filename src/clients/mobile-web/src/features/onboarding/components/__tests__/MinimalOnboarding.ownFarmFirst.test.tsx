// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - "नाही, मी स्वतः सुरू करतोय" is answered ONCE.
 *
 * The fault the founder met on the test APK: he chose "I am starting myself" before the SMS code, signed in, and the app
 * asked "तुम्ही इथे कसे आलात?" again. The 0-farm screen began every opening on the two doors and only a later effect moved
 * it to his own farm's name card - so the doors were drawn first (a committed frame, then the card).
 *
 * Proved here at the frame level, not by the final screen: the doors component must not be RENDERED at all when the wish is
 * held, on the first opening and when the screen opens later. And the doors stay the first step when nothing was chosen (P11:
 * a person who chose nothing sees exactly what he saw before).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ doorsRenders: 0 }));

vi.mock('../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => undefined }));
vi.mock('../../qr/inviteApi', () => ({
    bootstrapFirstFarm: () => Promise.resolve({}),
    isInviteApiError: (v: unknown) => typeof v === 'object' && v !== null && 'error' in v && 'status' in v,
}));
vi.mock('../../../../pages/onboarding/DawnScene', () => ({ default: () => null }));
// The doors, counted at RENDER time: a frame drawn and replaced a moment later still counts.
vi.mock('../FirstFarmDoors', () => ({
    default: (props: { onStartOwnFarm: () => void }) => {
        h.doorsRenders += 1;
        return (
            <div data-testid="first-farm-doors-title">
                तुम्ही इथे कसे आलात?
                <button type="button" data-testid="door-own-farm" onClick={props.onStartOwnFarm}>own</button>
            </div>
        );
    },
}));
vi.mock('../../../invitations/WaitingInvitations', () => ({ WaitingInvitations: () => null }));

import MinimalOnboarding from '../MinimalOnboarding';

const base = { onComplete: vi.fn(), onJoinViaQr: vi.fn() };

beforeEach(() => { h.doorsRenders = 0; });
afterEach(cleanup);

describe('his own farm first: the doors question is not asked again', () => {
    it('the very first frame is his farm name card, not the doors', () => {
        const html = renderToString(<MinimalOnboarding {...base} isOpen openOnCreate />);
        expect(h.doorsRenders).toBe(0);
        expect(html).not.toContain('तुम्ही इथे कसे आलात?');
        expect(html).toContain('तुमच्या शेताचं नाव काय आहे?');
    });

    it('opening later (the farm list answered "no farm") goes straight to the name card, no doors frame in between', () => {
        const view = render(<MinimalOnboarding {...base} isOpen={false} openOnCreate />);
        expect(h.doorsRenders).toBe(0);
        view.rerender(<MinimalOnboarding {...base} isOpen openOnCreate />);
        expect(h.doorsRenders).toBe(0);
        expect(screen.queryByTestId('first-farm-doors-title')).toBeNull();
        expect(screen.getByText('तुमच्या शेताचं नाव काय आहे?')).toBeInTheDocument();
    });

    it('the wish arriving a moment after the screen opened still lands on the name card', () => {
        const view = render(<MinimalOnboarding {...base} isOpen openOnCreate={false} />);
        expect(screen.getByTestId('first-farm-doors-title')).toBeInTheDocument();
        view.rerender(<MinimalOnboarding {...base} isOpen openOnCreate />);
        expect(screen.queryByTestId('first-farm-doors-title')).toBeNull();
        expect(screen.getByText('तुमच्या शेताचं नाव काय आहे?')).toBeInTheDocument();
    });

    it('nothing chosen before sign-in: the doors are the first step, as before', () => {
        render(<MinimalOnboarding {...base} isOpen />);
        expect(screen.getByTestId('first-farm-doors-title')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('door-own-farm'));
        expect(screen.getByText('तुमच्या शेताचं नाव काय आहे?')).toBeInTheDocument();
    });

    it('his "← मागे" from the name card still returns to the doors, and they stay (he asked for them)', () => {
        render(<MinimalOnboarding {...base} isOpen openOnCreate />);
        fireEvent.click(screen.getByRole('button', { name: /मागे/ }));
        expect(screen.getByTestId('first-farm-doors-title')).toBeInTheDocument();
    });
});
