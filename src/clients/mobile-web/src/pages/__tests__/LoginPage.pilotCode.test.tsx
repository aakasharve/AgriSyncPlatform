// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane B1, task 2) — the sign-in screen with the pilot code,
 * exactly as the approved drawing `plot-v2.cjs` ("code" screen): the phone number and "श्रमसफलने दिलेला कोड" on ONE screen.
 *
 * The REAL number form, OTP form and OTP client run; only the network (fetch) is replaced, so what is asserted is the request
 * body the server would receive. Nothing here calls a server.
 *
 *   - a returning farmer leaves the code empty: start-otp and verify-otp carry NO `pilotCode` key (P11) and nothing blocks him;
 *   - a new person types it: both calls carry it;
 *   - PILOT_CODE_REQUIRED / INVALID / USED all read as ONE line: "हा कोड चालत नाही. कोड देणाऱ्याशी बोला." — and he stays on the
 *     number screen with his number still typed, never on a generic "failed" line.
 *
 * R14 B6 (founder round 1, answer 4 = C, D-219): the code box is no longer drawn for everyone. It opens from the link
 * "माझ्याकडे पायलट कोड आहे", or by itself when the server says the number needs a code; with NO code typed that refusal reads
 * "हा नंबर अजून नोंदलेला नाही. पायलट कोड असेल तर खाली टाका." (a typed code that fails keeps the one line above).
 * The form's own cases are in `features/auth/components/__tests__/OtpLoginForm.pilotLink.r14.test.tsx`.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
    language: 'mr' as 'mr' | 'en',
    /** What the fake server answers, per route. */
    startAnswer: null as null | { status: number; body: Record<string, unknown> },
    verifyAnswer: null as null | { status: number; body: Record<string, unknown> },
}));

vi.mock('../../app/providers/AuthProvider', () => ({
    useAuth: () => ({ login: vi.fn(), isLoading: false, authError: null, clearAuthError: vi.fn() }),
}));
vi.mock('../../core/session/MeContextService', () => ({ invalidateMeContext: vi.fn() }));
vi.mock('../../features/consent/gate/useConsentBeforeOtp', () => ({
    isPermissionsDeclined: () => false,
    useConsentBeforeOtp: () => ({
        status: 'passed', ticked: false, setTicked: vi.fn(), canSend: true, recording: false, language: 'mr',
        noticeOpen: false, setNoticeOpen: vi.fn(), pageOpen: false, accept: vi.fn(), decline: vi.fn(), setLanguage: vi.fn(),
        recordIfNeeded: vi.fn(async () => undefined),
    }),
}));
vi.mock('../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: h.language, setLanguage: vi.fn(), t: (key: string) => key }),
    useOptionalLanguage: () => ({ language: h.language, setLanguage: vi.fn(), t: (key: string) => key }),
}));
vi.mock('../../infrastructure/storage/DeviceIdStore', () => ({
    getOrCreateDeviceId: () => 'device-1', readDeviceId: () => 'device-1', writeDeviceId: vi.fn(),
}));
vi.mock('../../infrastructure/storage/RefreshSessionStore', () => ({
    isNativeSecureRefreshEnabled: () => false,
    setNativeRefreshSession: vi.fn(async () => undefined),
    getNativeRefreshSession: vi.fn(async () => null),
    clearNativeRefreshSession: vi.fn(async () => undefined),
}));
vi.mock('../../infrastructure/storage/AuthTokenStore', () => ({
    setAuthSession: vi.fn(), getAuthSession: vi.fn(() => null), clearAuthSession: vi.fn(),
    AUTH_SESSION_CHANGED_EVENT: 'agrisync:auth-session-changed',
}));
vi.mock('../../infrastructure/api/AgriSyncClient', () => ({
    agriSyncClient: { completePendingLogout: vi.fn(async () => undefined) },
}));

import LoginPage from '../LoginPage';

const START_OK = { phoneNumberNormalized: '9876543210', expiresAtUtc: '2099-01-01T00:00:00Z', resendAfterSeconds: 30, provider: 'p' };
const VERIFY_OK = { userId: 'u1', accessToken: 'a', expiresAtUtc: '2099-01-01T00:00:00Z', createdNewUser: false };

const fetchMock = vi.fn();
const reply = (status: number, body: Record<string, unknown>) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const callsTo = (route: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(route));
const bodyOf = (route: string, n = 0) => JSON.parse(String((callsTo(route)[n][1] as RequestInit).body)) as Record<string, unknown>;

beforeEach(() => {
    h.language = 'mr';
    h.startAnswer = null;
    h.verifyAnswer = null;
    window.sessionStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
        if (String(url).endsWith('/start-otp')) return h.startAnswer ? reply(h.startAnswer.status, h.startAnswer.body) : reply(200, START_OK);
        if (String(url).endsWith('/verify-otp')) return h.verifyAnswer ? reply(h.verifyAnswer.status, h.verifyAnswer.body) : reply(200, VERIFY_OK);
        return reply(404, {});
    });
    global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(cleanup);

const BAD_LINE = 'हा कोड चालत नाही. कोड देणाऱ्याशी बोला.';
const HINT_LINE = 'हा कोड असेल तरच नवीन खातं उघडतं.';
const LINK = 'माझ्याकडे पायलट कोड आहे';
const NEEDED_LINE = 'हा नंबर अजून नोंदलेला नाही. पायलट कोड असेल तर खाली टाका.';

const typePhone = () => fireEvent.change(screen.getByLabelText('मोबाईल नंबर'), { target: { value: '9876543210' } });
/** Opens the box from the link when it is still closed (R14 B6), then types. */
const typeCode = (value: string) => {
    const link = screen.queryByRole('button', { name: LINK });
    if (link) fireEvent.click(link);
    fireEvent.change(screen.getByLabelText('श्रमसफलने दिलेला कोड'), { target: { value } });
};
const send = () => fireEvent.click(screen.getByRole('button', { name: 'OTP पाठवा' }));
const typeSmsAndVerify = async () => {
    const field = await screen.findByLabelText('६-अंकी कोड');
    fireEvent.change(field, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'पडताळा' }));
};

describe('the sign-in screen: number and code on ONE screen', () => {
    it('shows the number and the code link; the link opens the box with the drawing\'s words (R14 B6)', () => {
        render(<LoginPage onBack={vi.fn()} startingNew />);
        expect(screen.getByRole('heading', { name: 'सुरू करा' })).toBeInTheDocument();
        expect(screen.getByLabelText('मोबाईल नंबर')).toBeInTheDocument();
        expect(screen.queryByLabelText('श्रमसफलने दिलेला कोड')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: LINK }));
        const code = screen.getByLabelText('श्रमसफलने दिलेला कोड');
        expect(code).toHaveAttribute('placeholder', 'तुमचा कोड');
        expect(screen.getByText(HINT_LINE)).toBeInTheDocument();
        expect(screen.queryByText(BAD_LINE)).toBeNull();
        expect(screen.getByRole('button', { name: 'OTP पाठवा' })).toBeInTheDocument();
    });

    it('a person starting new sees no password line and no worker-QR line (they are for someone who signs in)', () => {
        render(<LoginPage onBack={vi.fn()} startingNew />);
        expect(screen.queryByText('पासवर्डने लॉग इन करा')).toBeNull();
        expect(screen.queryByTestId('login-join')).toBeNull();
    });

    it('a person who chose "login" keeps the password line and the join door, and the code link is there too', () => {
        render(<LoginPage onBack={vi.fn()} />);
        expect(screen.getByRole('heading', { name: 'लॉग इन करा' })).toBeInTheDocument();
        expect(screen.getByText('पासवर्डने लॉग इन करा')).toBeInTheDocument();
        expect(screen.getByTestId('login-join')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: LINK })).toBeInTheDocument();
    });

    it('does not block a returning farmer: with a number and an empty code the button is live', () => {
        render(<LoginPage onBack={vi.fn()} />);
        typePhone();
        expect(screen.getByRole('button', { name: 'OTP पाठवा' })).toBeEnabled();
    });
});

describe('the requests', () => {
    it('a known phone with the code left empty sends the OLD body to both routes: no pilotCode key at all', async () => {
        render(<LoginPage onBack={vi.fn()} />);
        typePhone();
        send();
        await waitFor(() => expect(callsTo('/start-otp')).toHaveLength(1));
        expect(bodyOf('/start-otp')).toEqual({ phone: '9876543210' });
        await typeSmsAndVerify();
        await waitFor(() => expect(callsTo('/verify-otp')).toHaveLength(1));
        expect('pilotCode' in bodyOf('/verify-otp')).toBe(false);
    });

    it('a code of only spaces counts as empty', async () => {
        render(<LoginPage onBack={vi.fn()} />);
        typePhone();
        typeCode('   ');
        send();
        await waitFor(() => expect(callsTo('/start-otp')).toHaveLength(1));
        expect(bodyOf('/start-otp')).toEqual({ phone: '9876543210' });
    });

    it('a new person\'s code goes with the number to start-otp AND again to verify-otp', async () => {
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        typeCode('SS-AB23-CD45');
        send();
        await waitFor(() => expect(callsTo('/start-otp')).toHaveLength(1));
        expect(bodyOf('/start-otp')).toEqual({ phone: '9876543210', pilotCode: 'SS-AB23-CD45' });
        await typeSmsAndVerify();
        await waitFor(() => expect(callsTo('/verify-otp')).toHaveLength(1));
        expect(bodyOf('/verify-otp')).toMatchObject({ phone: '9876543210', otp: '123456', pilotCode: 'SS-AB23-CD45' });
    });
});

describe('a refused code is ONE line', () => {
    it.each([
        ['PILOT_CODE_REQUIRED', 400],
        ['PILOT_CODE_INVALID', 400],
        ['PILOT_CODE_USED', 409],
        ['PILOT_CODE_USED', 403],
    ])('%s (HTTP %i) shows the one line under the code, keeps the number, and moves nowhere', async (error, status) => {
        h.startAnswer = { status, body: { error, message: 'English server text that must never be shown' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        typeCode('SS-AB23-CD45');
        send();
        expect(await screen.findByText(BAD_LINE)).toBeInTheDocument();
        // Still on the number screen, number still typed, the code still typed so he can correct one letter.
        expect(screen.getByLabelText('मोबाईल नंबर')).toHaveValue('9876543210');
        expect(screen.getByLabelText('श्रमसफलने दिलेला कोड')).toHaveValue('SS-AB23-CD45');
        expect(screen.queryByText('OTP टाका')).toBeNull();
        // Not the generic send-failed line, and never the server's English text.
        expect(screen.queryByText('OTP पाठवणे अयशस्वी.')).toBeNull();
        expect(document.body.textContent).not.toContain('English server text');
        // The hint line gives way to the refusal (one line, not two).
        expect(screen.queryByText(HINT_LINE)).toBeNull();
    });

    it('typing in the code field again takes the line away', async () => {
        h.startAnswer = { status: 403, body: { error: 'PILOT_CODE_INVALID', message: 'm' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        typeCode('SS-WRONG-CODE');
        send();
        await screen.findByText(BAD_LINE);
        typeCode('SS-AB23-CD45');
        expect(screen.queryByText(BAD_LINE)).toBeNull();
        expect(screen.getByText(HINT_LINE)).toBeInTheDocument();
    });

    it('a refusal that comes back from verify-otp reads the same, on the OTP step', async () => {
        h.verifyAnswer = { status: 403, body: { error: 'PILOT_CODE_USED', message: 'm' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        typeCode('SS-AB23-CD45');
        send();
        await typeSmsAndVerify();
        expect(await screen.findByText(BAD_LINE)).toBeInTheDocument();
        expect(screen.queryByText('OTP पडताळणी अयशस्वी.')).toBeNull();
    });

    it('other failures keep their own lines (a code line is not a catch-all)', async () => {
        h.startAnswer = { status: 429, body: { error: 'otp.rate_limited', message: 'm' } };
        render(<LoginPage onBack={vi.fn()} />);
        typePhone();
        send();
        expect(await screen.findByText('खूप जास्त विनंत्या. काही वेळाने प्रयत्न करा.')).toBeInTheDocument();
        expect(screen.queryByText(BAD_LINE)).toBeNull();
    });

    it('the guess limiter of the server (429 otp.rate_limited_pilot_code, lane A1) says "too many", never "this code does not work"', async () => {
        h.startAnswer = { status: 429, body: { error: 'otp.rate_limited_pilot_code', message: 'Too many wrong pilot codes. Try again later.' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        typeCode('SS-AB23-CD45');
        send();
        expect(await screen.findByText('खूप जास्त विनंत्या. काही वेळाने प्रयत्न करा.')).toBeInTheDocument();
        expect(screen.queryByText(BAD_LINE)).toBeNull();
    });

    it('English mode says it in English, and only then', async () => {
        h.language = 'en';
        h.startAnswer = { status: 403, body: { error: 'PILOT_CODE_INVALID', message: 'm' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
        fireEvent.click(screen.getByRole('button', { name: 'I have a pilot code' }));
        fireEvent.change(screen.getByLabelText('Code given by ShramSafal'), { target: { value: 'SS-WRONG-CODE' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));
        expect(await screen.findByText('This code does not work. Talk to the person who gave it to you.')).toBeInTheDocument();
        expect(screen.queryByText(BAD_LINE)).toBeNull();
    });
});

describe('a number that needs a code, sent with none (R14 B6)', () => {
    it('PILOT_CODE_REQUIRED with no code typed opens the box with the plain line, not "this code does not work"', async () => {
        h.startAnswer = { status: 400, body: { error: 'PILOT_CODE_REQUIRED', message: 'English server text that must never be shown' } };
        render(<LoginPage onBack={vi.fn()} startingNew />);
        typePhone();
        send();
        expect(await screen.findByText(NEEDED_LINE)).toBeInTheDocument();
        expect(screen.getByLabelText('श्रमसफलने दिलेला कोड')).toHaveValue('');
        expect(screen.queryByText(BAD_LINE)).toBeNull();
        expect(screen.queryByText(HINT_LINE)).toBeNull();
        expect(screen.getByLabelText('मोबाईल नंबर')).toHaveValue('9876543210');
        expect(screen.queryByText('OTP टाका')).toBeNull();
        expect(document.body.textContent).not.toContain('English server text');
    });
});
