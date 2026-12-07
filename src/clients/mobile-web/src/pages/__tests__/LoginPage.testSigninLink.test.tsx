// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — the test sign-in link (founder, 7 Dec 2026).
 *
 * Proves, on the real LoginPage: with `?signin=password` in the field-test build the page opens straight on the
 * number-and-password form; without the parameter, or in a production build, it opens on the OTP form as approved (E01).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../app/providers/AuthProvider', () => ({
    useAuth: () => ({ login: vi.fn(), isLoading: false, authError: null, clearAuthError: vi.fn() }),
}));
vi.mock('../../features/auth/components/OtpLoginForm', () => ({
    default: () => <div data-testid="otp-login-form" />,
}));
vi.mock('../../features/auth/components/OtpVerifyForm', () => ({
    default: () => <div data-testid="otp-verify-form" />,
}));
vi.mock('../../core/session/MeContextService', () => ({ invalidateMeContext: vi.fn() }));
vi.mock('../../features/consent/gate/useConsentBeforeOtp', () => ({
    useConsentBeforeOtp: () => ({
        status: 'passed', ticked: false, setTicked: vi.fn(), canSend: true, language: 'mr',
        noticeOpen: false, setNoticeOpen: vi.fn(), recordIfNeeded: vi.fn(async () => undefined),
    }),
}));
vi.mock('../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: vi.fn(), t: (key: string) => key }),
}));
import LoginPage from '../LoginPage';

const openWith = (search: string) => window.history.pushState({}, '', `/${search}`);

describe('LoginPage: the test sign-in link', () => {
    afterEach(() => {
        cleanup();
        vi.unstubAllEnvs();
        openWith('');
    });

    it('opens on the number-and-password form in the field-test build with ?signin=password', () => {
        vi.stubEnv('MODE', 'fieldtest');
        openWith('?signin=password');
        render(<LoginPage />);
        expect(screen.getByRole('button', { name: 'पासवर्ड दाखवा' })).toBeInTheDocument();
        expect(screen.queryByTestId('otp-login-form')).not.toBeInTheDocument();
    });

    it('opens on the OTP form without the parameter', () => {
        vi.stubEnv('MODE', 'fieldtest');
        openWith('');
        render(<LoginPage />);
        expect(screen.getByTestId('otp-login-form')).toBeInTheDocument();
    });

    it('ignores the parameter in a production build', () => {
        vi.stubEnv('MODE', 'production');
        openWith('?signin=password');
        render(<LoginPage />);
        expect(screen.getByTestId('otp-login-form')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'पासवर्ड दाखवा' })).not.toBeInTheDocument();
    });
});
