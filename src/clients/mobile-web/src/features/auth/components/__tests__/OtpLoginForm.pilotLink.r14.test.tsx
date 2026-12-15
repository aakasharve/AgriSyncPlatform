// @vitest-environment jsdom
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B6; founder round 1, answer 4 = C, D-219) — the pilot-code box is no longer
 * shown to everyone. A known number goes straight in with no code; the box opens from the link "माझ्याकडे पायलट कोड आहे", or by itself
 * when the server says this number needs one (PILOT_CODE_REQUIRED), with a plain line saying so. A wrong or used code keeps the
 * approved line. The server is unchanged: only it decides whether a number needs a code.
 *
 * The REAL form runs; only the OTP client's send is a stand-in, so what is asserted is what would be sent.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ startOtp: vi.fn(), language: 'mr' as 'mr' | 'en' }));
vi.mock('../../data/otpClient', () => ({ startOtp: h.startOtp }));
vi.mock('../../../consent/gate/useConsentBeforeOtp', () => ({ isPermissionsDeclined: () => false }));
vi.mock('../../../../i18n/LanguageContext', () => ({ useOptionalLanguage: () => ({ language: h.language }) }));

import OtpLoginForm from '../OtpLoginForm';
import { pilotCodeRefusalOf } from '../../pilotCode';

const START_OK = { phoneNumberNormalized: '9876543210', expiresAtUtc: '2099-01-01T00:00:00Z', resendAfterSeconds: 30, provider: 'p' };
const LINK = 'माझ्याकडे पायलट कोड आहे';
const NEEDED = 'हा नंबर अजून नोंदलेला नाही. पायलट कोड असेल तर खाली टाका.';
const BAD = 'हा कोड चालत नाही. कोड देणाऱ्याशी बोला.';
const HINT = 'हा कोड असेल तरच नवीन खातं उघडतं.';
const refusal = (error: string, status = 400) => ({ error, message: 'English server text that must never be shown', status });

const onOtpSent = vi.fn();
const mount = () => render(<OtpLoginForm onOtpSent={onOtpSent} />);
const typePhone = () => fireEvent.change(screen.getByLabelText('मोबाईल नंबर'), { target: { value: '9876543210' } });
const send = () => fireEvent.click(screen.getByRole('button', { name: 'OTP पाठवा' }));
const codeBox = () => screen.queryByTestId('otp-pilot-code') as HTMLInputElement | null;

beforeEach(() => {
    h.language = 'mr';
    h.startOtp.mockReset().mockResolvedValue(START_OK);
    onOtpSent.mockReset();
});
afterEach(cleanup);

describe('the pilot-code box opens from a link', () => {
    it('no code box until the link is tapped', () => {
        mount();
        expect(codeBox()).toBeNull();
        expect(screen.queryByText(HINT)).toBeNull();
        const link = screen.getByTestId('otp-pilot-code-link');
        expect(link).toHaveTextContent(LINK);
        expect(link).toHaveAttribute('type', 'button'); // a tap opens the box; it never sends the form
        fireEvent.click(link);
        expect(h.startOtp).not.toHaveBeenCalled();
        const box = codeBox()!;
        expect(box).toBeInTheDocument();
        expect(screen.getByLabelText('श्रमसफलने दिलेला कोड')).toBe(box);
        expect(screen.getByText(HINT)).toBeInTheDocument();
        expect(screen.queryByTestId('otp-pilot-code-link')).toBeNull(); // the link has done its job
        // He can type straight away: the opened box has the focus, and keeps it while he types.
        expect(document.activeElement).toBe(box);
        fireEvent.change(box, { target: { value: 'SS-AB' } });
        expect(document.activeElement).toBe(codeBox());
        expect(codeBox()).toHaveValue('SS-AB');
    });

    it('known number sends with no code', async () => {
        mount();
        typePhone();
        send();
        await waitFor(() => expect(onOtpSent).toHaveBeenCalledTimes(1));
        expect(h.startOtp).toHaveBeenCalledWith('9876543210', '');
        expect(onOtpSent).toHaveBeenCalledWith('9876543210', START_OK, '');
        expect(codeBox()).toBeNull();
    });

    it('new number without a code: plain line shown and box opens', async () => {
        h.startOtp.mockRejectedValueOnce(refusal('PILOT_CODE_REQUIRED'));
        mount();
        typePhone();
        send();
        expect(await screen.findByTestId('otp-pilot-code-needed')).toHaveTextContent(NEEDED);
        expect(codeBox()).toBeInTheDocument();
        expect(screen.queryByText(BAD)).toBeNull(); // he typed no code: "this code does not work" would be untrue
        expect(screen.queryByText('OTP पाठवणे अयशस्वी.')).toBeNull();
        expect(document.body.textContent).not.toContain('English server text');
        expect(screen.getByLabelText('मोबाईल नंबर')).toHaveValue('9876543210');
        expect(onOtpSent).not.toHaveBeenCalled();
        // He types the code he was given and sends again: the line goes, the code goes with the number.
        fireEvent.change(codeBox()!, { target: { value: 'SS-AB23-CD45' } });
        expect(screen.queryByTestId('otp-pilot-code-needed')).toBeNull();
        send();
        await waitFor(() => expect(onOtpSent).toHaveBeenCalledTimes(1));
        expect(h.startOtp).toHaveBeenLastCalledWith('9876543210', 'SS-AB23-CD45');
    });

    it.each([
        ['PILOT_CODE_INVALID', 400],
        ['PILOT_CODE_USED', 409],
    ])('wrong or used code keeps the approved bad line (%s)', async (error, status) => {
        h.startOtp.mockRejectedValueOnce(refusal(error, status));
        mount();
        typePhone();
        fireEvent.click(screen.getByTestId('otp-pilot-code-link'));
        fireEvent.change(codeBox()!, { target: { value: 'SS-WRONG-CODE' } });
        send();
        expect(await screen.findByTestId('otp-pilot-code-bad')).toHaveTextContent(BAD);
        expect(screen.queryByText(NEEDED)).toBeNull();
        expect(codeBox()).toHaveValue('SS-WRONG-CODE'); // still open, still typed, so he can correct one letter
        expect(screen.queryByText(HINT)).toBeNull(); // one line under the box, not two
        expect(onOtpSent).not.toHaveBeenCalled();
    });

    it('a typed code is sent with the number', async () => {
        mount();
        typePhone();
        fireEvent.click(screen.getByTestId('otp-pilot-code-link'));
        fireEvent.change(codeBox()!, { target: { value: ' SS-AB23-CD45 ' } });
        send();
        await waitFor(() => expect(onOtpSent).toHaveBeenCalledTimes(1));
        expect(h.startOtp).toHaveBeenCalledWith('9876543210', ' SS-AB23-CD45 ');
        expect(onOtpSent).toHaveBeenCalledWith('9876543210', START_OK, 'SS-AB23-CD45');
    });

    it('English mode has the link and the line in English only', async () => {
        h.language = 'en';
        h.startOtp.mockRejectedValueOnce(refusal('PILOT_CODE_REQUIRED'));
        mount();
        expect(screen.getByTestId('otp-pilot-code-link')).toHaveTextContent('I have a pilot code');
        fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));
        expect(await screen.findByTestId('otp-pilot-code-needed')).toHaveTextContent('This number is not registered yet. If you have a pilot code, type it below.');
        expect(document.body.textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});

describe('pilotCodeRefusalOf', () => {
    it('names the refusal from the server\'s string, whatever the status, and nothing else', () => {
        expect(pilotCodeRefusalOf(refusal('PILOT_CODE_REQUIRED', 403))).toBe('required');
        expect(pilotCodeRefusalOf(refusal('PILOT_CODE_INVALID'))).toBe('invalid');
        expect(pilotCodeRefusalOf(refusal('PILOT_CODE_USED', 409))).toBe('used');
        expect(pilotCodeRefusalOf(refusal('otp.rate_limited_pilot_code', 429))).toBeNull();
        expect(pilotCodeRefusalOf(new Error('boom'))).toBeNull();
        expect(pilotCodeRefusalOf(null)).toBeNull();
    });
});
