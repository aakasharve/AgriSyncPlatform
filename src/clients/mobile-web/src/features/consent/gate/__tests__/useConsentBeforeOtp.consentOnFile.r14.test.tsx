// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
// spec: r14-test-build-review-repair-plan-2026-12-14 (B5) - D-218 + D-223, round 2 card 8 = B.
//
// Consent once per person, on any phone. Before the permissions page the phone asks the server one thing: has the person
// this number names already agreed to a notice version this phone still accepts (`POST /user/auth/consent-check`)? A yes
// skips the page and writes THAT version as this phone's mark; anything else (no, an error, a refusal, an old server's 404,
// or no answer within 2 s) shows the page as before. The SMS request still waits for the page or the skip.
//
// Real: the hook, the OTP client over a stubbed fetch (so the route, the body and the abort are read from the actual call),
// the OTP form and the permissions page in the harness, Dexie over fake-indexeddb for the mark. Mocked: the acceptance write
// (consentGateApi), the link store and the app language. Nothing here reaches a server.

import React, { useState } from 'react';
import Dexie from 'dexie';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

const h = vi.hoisted(() => ({
    record: vi.fn(),
    remember: vi.fn(),
    /** The server's answer to the consent check; receives the request's init. */
    check: vi.fn(),
    /** The API routes called, in order. */
    sent: [] as string[],
}));

vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t: translate } = await import('../../../../i18n/translations');
    const value = { language: 'mr' as const, setLanguage: () => undefined, t: (key: string) => translate(key, 'mr') };
    return {
        useLanguage: () => value,
        useOptionalLanguage: () => value,
        LanguageProvider: ({ children }: { children: React.ReactNode }) => children,
    };
});

vi.mock('../consentGateApi', () => ({
    recordConsentGateAcceptance: (...a: unknown[]) => h.record(...a),
    resolveConsentSource: () => 'web',
}));

vi.mock('../consentGateLinkReconciler', () => ({
    rememberConsentGateAcceptanceForLinking: (...a: unknown[]) => h.remember(...a),
    reconcileConsentGateLink: async () => 'nothing-pending',
    __resetConsentGateLinkReconcilerForTests: () => undefined,
}));

import { PermissionsDeclinedError, useConsentBeforeOtp, type ConsentBeforeOtp } from '../useConsentBeforeOtp';
import { ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT, PAGE_NOTICE_VERSION, PREVIOUS_PAGE_NOTICE_VERSIONS } from '../consentNotice';
import { hasCoreConsent, isStillCurrentNoticeVersion } from '../../separation/coreConsentGate';
import OtpLoginForm from '../../../auth/components/OtpLoginForm';
import PermissionsPageGate from '../../permissionsPage/PermissionsPageGate';
import { acceptPermissionsPage } from '../../permissionsPage/__tests__/permissionsPageDriver';
import { readHeldSwitchChoices } from '../../../../infrastructure/storage/HeldSwitchChoicesStore';
import { reminderWish } from '../../../experiments/reminders/reminderPermission';
import { getDatabase, resetDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { setActiveDatabaseName } from '../../../../infrastructure/storage/activeDatabaseName';
import { LEGACY_DATABASE_NAME, UNIDENTIFIED_DATABASE_NAME } from '../../../../infrastructure/storage/userDatabaseName';

const MARK_KEY = 'shramsafal_consent_gate_accepted_notice';
const PHONE_A = '9876543210';
const PHONE_B = '9123456780';
const IDS = { termsAcceptanceEventId: 't-1', consentGrantEventId: 'c-1' };
const ALL_OFF = { voicePlayback: false, improvement: false, reminders: false };
const START_OTP_RESPONSE = { phoneNumberNormalized: PHONE_A, expiresAtUtc: '2099-01-01T00:00:00Z', resendAfterSeconds: 30, provider: 'stub' };
/** A version the phone still accepts that is NOT the page's own: a mark of it can only have come from the server's answer. */
const HIS_EARLIER_PAGE = PREVIOUS_PAGE_NOTICE_VERSIONS[0];

const reply = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
});
const notKnown = () => reply(200, { agreedVersion: null });

type FetchFn = (input: unknown, init?: RequestInit) => Promise<unknown>;
let fetchMock: Mock<FetchFn>;

const isCheck = (url: unknown) => new URL(String(url)).pathname === '/user/auth/consent-check';
const checkCalls = () => fetchMock.mock.calls.filter(([u]) => isCheck(u));
const checkBodies = () => checkCalls().map(([, init]) => JSON.parse(String(init?.body)) as { phone: string; noticeVersions: string[] });
/** The route of every call whose body carried the number. */
const callsCarrying = (phone: string) =>
    fetchMock.mock.calls.filter(([, init]) => String(init?.body ?? '').includes(phone)).map(([u]) => new URL(String(u)).pathname);
const markInActiveDatabase = async (): Promise<unknown> => (await getDatabase().uiPrefs.get(MARK_KEY))?.value;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

type HookResult = { current: ConsentBeforeOtp };

/** The hook for the number on screen, with every `pageOpen` it ever rendered (a page that flashed open is a page shown). */
function renderConsent(phone: string) {
    const pageOpenSeen: boolean[] = [];
    const rendered = renderHook(
        ({ phone: onScreen }: { phone: string }) => {
            const value = useConsentBeforeOtp(onScreen);
            pageOpenSeen.push(value.pageOpen);
            return value;
        },
        { initialProps: { phone } },
    );
    return { ...rendered, pageOpenSeen };
}

/** Taps send. The pending call is returned WRAPPED: an awaited promise would adopt it and wait for the page's answer. */
function tapSend(result: HookResult): { call: Promise<void> } {
    let call: Promise<void> = Promise.resolve();
    act(() => { call = result.current.recordIfNeeded(); });
    call.catch(() => undefined); // a test that declines reads the rejection itself
    return { call };
}

/** How the pending call ended within `ms`. A call that never settles reads 'still waiting' instead of hanging the test. */
async function outcomeOf(call: Promise<void>, ms = 3000): Promise<string> {
    let outcome = 'still waiting';
    await act(async () => {
        outcome = await Promise.race([
            call.then(() => 'resolved', () => 'rejected'),
            new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), ms)),
        ]);
    });
    return outcome;
}

/** The login card's wiring (LoginPage.tsx): the OTP form, the page in its consent slot, and the hook told the typed number. */
function LoginCard({ onOtpSent }: { onOtpSent: () => void }) {
    const [typed, setTyped] = useState('');
    const consent = useConsentBeforeOtp(typed);
    return (
        <OtpLoginForm
            onOtpSent={onOtpSent}
            consentSlot={<PermissionsPageGate consent={consent} />}
            sendBlocked={!consent.canSend}
            beforeSend={consent.recordIfNeeded}
            onPhoneChange={setTyped}
        />
    );
}

const phoneInput = (): HTMLInputElement => {
    const el = document.querySelector<HTMLInputElement>('input[type="tel"]');
    if (!el) throw new Error('no phone input on screen');
    return el;
};
const sendButton = () => screen.getByRole('button', { name: /OTP पाठवा/ });

async function wipe(): Promise<void> {
    try { await resetDatabase(); } catch { /* nothing open */ }
    for (const name of [UNIDENTIFIED_DATABASE_NAME, LEGACY_DATABASE_NAME]) await Dexie.delete(name);
    localStorage.clear();
    await resetDatabase();
}

beforeEach(async () => {
    await wipe();
    setActiveDatabaseName(UNIDENTIFIED_DATABASE_NAME);
    h.record.mockReset();
    h.record.mockResolvedValue(IDS);
    h.remember.mockReset();
    h.remember.mockResolvedValue(undefined);
    h.check.mockReset();
    h.check.mockImplementation(async () => notKnown());
    h.sent.length = 0;

    fetchMock = vi.fn<FetchFn>(async (input, init) => {
        const url = String(input);
        if (url.includes('/legal/')) return { ok: true, status: 200, text: async () => '# Legal heading\n\nLegal body.' };
        const route = new URL(url).pathname;
        h.sent.push(route.replace('/user/auth/', ''));
        if (route === '/user/auth/consent-check') return h.check(init);
        if (route === '/user/auth/start-otp') return reply(200, START_OTP_RESPONSE);
        return reply(404, {});
    });
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    await wipe();
});

describe('R14 B5: a person who already agreed skips the page on any phone', () => {
    it('agreed number: no page, no acceptance record, the mark is the version the server named', async () => {
        expect(HIS_EARLIER_PAGE).not.toBe(PAGE_NOTICE_VERSION);
        expect(isStillCurrentNoticeVersion(HIS_EARLIER_PAGE)).toBe(true);
        h.check.mockImplementation(async () => reply(200, { agreedVersion: HIS_EARLIER_PAGE }));

        const { result, pageOpenSeen } = renderConsent(PHONE_A);
        const { call } = tapSend(result);
        expect(await outcomeOf(call)).toBe('resolved');

        expect(pageOpenSeen).not.toContain(true);
        expect(result.current.status).toBe('passed');
        // The one question, as the server reads it: this number, and the versions this phone still accepts.
        const [[url, init]] = checkCalls();
        expect(new URL(String(url)).pathname).toBe('/user/auth/consent-check');
        expect(init?.method).toBe('POST');
        expect(checkBodies()).toEqual([{ phone: PHONE_A, noticeVersions: [...ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT] }]);
        // Nothing new was accepted: no acceptance record, no link payload, no held switches, no reminder wish.
        expect(h.record).not.toHaveBeenCalled();
        expect(h.remember).not.toHaveBeenCalled();
        expect(await readHeldSwitchChoices()).toBeNull();
        expect(reminderWish()).toBeNull();
        // His version is this phone's mark, so the voice-storage guard speaks for him.
        expect(await markInActiveDatabase()).toBe(HIS_EARLIER_PAGE);
        await expect(hasCoreConsent()).resolves.toBe(true);

        // The same number again (back from the OTP step): no second check.
        await act(async () => { await result.current.recordIfNeeded(); });
        expect(checkCalls()).toHaveLength(1);
    });

    it.each([
        ['the server does not know him (unknown number or never agreed)', { agreedVersion: null }],
        ['the server names a version this phone no longer accepts', { agreedVersion: 'notice-2026-11-28.2' }],
        ['the answer carries no version at all', {}],
    ])('not agreed or unknown number: the page shows (%s)', async (_label, body) => {
        h.check.mockImplementation(async () => reply(200, body));
        const { result } = renderConsent(PHONE_A);
        tapSend(result);
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        expect(result.current.status).toBe('required');
        expect(checkCalls()).toHaveLength(1);
        expect(await markInActiveDatabase()).toBeUndefined();
        expect(h.record).not.toHaveBeenCalled();
    });

    describe('A_failed_or_slow_check_shows_the_page', () => {
        it.each([
            ['404 (an old server without the route, P11)', async () => reply(404, {})],
            ['429 (over the budget)', async () => reply(429, { error: 'consent_check.rate_limited', message: 'Too many checks' })],
            ['500', async () => reply(500, {})],
            ['offline', async () => { throw new TypeError('Failed to fetch'); }],
        ])('%s: the page shows and nothing is marked', async (_label, answer) => {
            h.check.mockImplementation(answer);
            const { result } = renderConsent(PHONE_A);
            tapSend(result);
            await waitFor(() => expect(result.current.pageOpen).toBe(true));
            expect(result.current.status).toBe('required');
            expect(checkCalls()).toHaveLength(1);
            expect(await markInActiveDatabase()).toBeUndefined();
        });

        it('slower than 2 s: the check is aborted and the page shows; a "yes" arriving later changes nothing', async () => {
            let signal: AbortSignal | null | undefined;
            // A network that ignores the abort and answers "yes" at 3 s: the page must not wait for it, nor obey it.
            const LATE_YES_MS = 3000;
            h.check.mockImplementation((init?: RequestInit) => {
                signal = init?.signal;
                return new Promise((resolve) => setTimeout(() => resolve(reply(200, { agreedVersion: PAGE_NOTICE_VERSION })), LATE_YES_MS));
            });
            const { result } = renderConsent(PHONE_A);
            const started = Date.now();
            tapSend(result);
            await waitFor(() => expect(result.current.pageOpen).toBe(true), { timeout: LATE_YES_MS, interval: 20 });
            const elapsed = Date.now() - started;
            expect(elapsed).toBeGreaterThanOrEqual(1900);
            expect(elapsed).toBeLessThan(LATE_YES_MS);
            expect(signal?.aborted).toBe(true);

            // Past the late "yes": it changes nothing.
            await act(async () => { await new Promise((r) => setTimeout(r, LATE_YES_MS + 300 - (Date.now() - started))); });
            expect(result.current.pageOpen).toBe(true);
            expect(result.current.status).toBe('required');
            expect(await markInActiveDatabase()).toBeUndefined();
        });
    });

    it('a double tap during the check sends one check and gets one promise', async () => {
        let answer: (value: unknown) => void = () => undefined;
        h.check.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
        const { result } = renderConsent(PHONE_A);
        const { call: first } = tapSend(result);
        let second: Promise<void> = Promise.resolve();
        act(() => { second = result.current.recordIfNeeded(); });
        expect(second).toBe(first);
        await waitFor(() => expect(checkCalls()).toHaveLength(1));
        expect(result.current.pageOpen).toBe(false);

        await act(async () => { answer(notKnown()); });
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        expect(checkCalls()).toHaveLength(1);
    });

    it('Another_number_on_the_same_phone_is_asked', async () => {
        h.check.mockImplementation(async (init?: RequestInit) => {
            const { phone } = JSON.parse(String(init?.body)) as { phone: string };
            return reply(200, { agreedVersion: phone === PHONE_A ? HIS_EARLIER_PAGE : null });
        });
        const { result, rerender } = renderConsent(PHONE_A);
        const { call: forA } = tapSend(result);
        expect(await outcomeOf(forA)).toBe('resolved');
        expect(result.current.status).toBe('passed');
        expect(result.current.pageOpen).toBe(false);
        expect(await markInActiveDatabase()).toBe(HIS_EARLIER_PAGE);

        // A was skipped; B types his number on the same phone. A's skip does not speak for B: B is checked again.
        rerender({ phone: PHONE_B });
        expect(result.current.status).toBe('required');
        const { call: forB } = tapSend(result);
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        expect(checkBodies().map((b) => b.phone)).toEqual([PHONE_A, PHONE_B]);

        // The server does not know B, so B reads the page and accepts it himself, as before.
        await act(async () => { result.current.accept(ALL_OFF); await forB; });
        expect(h.record).toHaveBeenCalledTimes(1);
        expect(result.current.status).toBe('passed');
        expect(await markInActiveDatabase()).toBe(PAGE_NOTICE_VERSION);
    });

    describe('only the check is sent before the page: no start-otp before the page or the skip', () => {
        it('not known: the page shows with only the check sent; the SMS is asked after his tap', async () => {
            const otpSent = vi.fn();
            render(<LoginCard onOtpSent={otpSent} />);
            fireEvent.change(phoneInput(), { target: { value: PHONE_A } });
            await waitFor(() => expect(sendButton()).toBeEnabled());
            fireEvent.click(sendButton());
            await screen.findByTestId('permissions-page', {}, { timeout: 5000 });
            await settle();
            expect(h.sent).toEqual(['consent-check']);
            expect(callsCarrying(PHONE_A)).toEqual(['/user/auth/consent-check']);

            await acceptPermissionsPage();
            await waitFor(() => expect(otpSent).toHaveBeenCalledTimes(1));
            expect(h.record).toHaveBeenCalledTimes(1);
            expect(h.sent).toEqual(['consent-check', 'start-otp']);
        });

        it('agreed: no page, and start-otp goes only after the check answered', async () => {
            let answer: (value: unknown) => void = () => undefined;
            h.check.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
            const otpSent = vi.fn();
            render(<LoginCard onOtpSent={otpSent} />);
            fireEvent.change(phoneInput(), { target: { value: PHONE_A } });
            await waitFor(() => expect(sendButton()).toBeEnabled());
            fireEvent.click(sendButton());
            await waitFor(() => expect(h.sent).toEqual(['consent-check']));
            await settle();
            expect(h.sent).toEqual(['consent-check']);

            await act(async () => { answer(reply(200, { agreedVersion: PAGE_NOTICE_VERSION })); });
            await waitFor(() => expect(otpSent).toHaveBeenCalledTimes(1));
            expect(h.sent).toEqual(['consent-check', 'start-otp']);
            expect(screen.queryByTestId('permissions-page')).toBeNull();
            expect(h.record).not.toHaveBeenCalled();
        });
    });

    it('a declined page holds nothing (existing behaviour)', async () => {
        const { result } = renderConsent(PHONE_A);
        const { call } = tapSend(result);
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        let caught: unknown = null;
        await act(async () => {
            result.current.decline();
            try { await call; } catch (e) { caught = e; }
        });
        expect(caught).toBeInstanceOf(PermissionsDeclinedError);
        expect(result.current.pageOpen).toBe(false);
        expect(result.current.status).toBe('required');
        expect(h.record).not.toHaveBeenCalled();
        expect(await markInActiveDatabase()).toBeUndefined();
        expect(await readHeldSwitchChoices()).toBeNull();

        // The phone keeps no list of numbers (P10): the next send asks the server again.
        tapSend(result);
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        expect(checkCalls()).toHaveLength(2);
    });
});
