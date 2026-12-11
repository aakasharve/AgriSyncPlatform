/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane B1) — the pilot code on the two OTP calls.
 *
 * P11 (both ways): an old-style body (no `pilotCode`) is exactly what a returning farmer sends, so the field is OMITTED when the
 * person typed nothing — never sent as an empty string or null. The network is mocked; nothing here calls a server.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
}));
vi.mock('../../../../infrastructure/storage/RefreshSessionStore', () => ({
    setNativeRefreshSession: vi.fn(() => Promise.resolve()),
    isNativeSecureRefreshEnabled: () => false,
    getNativeRefreshSession: vi.fn(() => Promise.resolve(null)),
    clearNativeRefreshSession: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../../../infrastructure/storage/DeviceIdStore', () => ({
    getOrCreateDeviceId: vi.fn(() => 'device-1'),
    readDeviceId: vi.fn(() => 'device-1'),
    writeDeviceId: vi.fn(),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch as typeof global.fetch;

import { startOtp, verifyOtp } from '../otpClient';
import { isPilotCodeRefusal, PILOT_CODE_ERRORS } from '../../pilotCode';

const ok = (body: Record<string, unknown>): Response => ({ ok: true, status: 200, json: () => Promise.resolve(body) }) as unknown as Response;
const sentBody = (): Record<string, unknown> => JSON.parse((mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string) as Record<string, unknown>;

beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(ok({ phoneNumberNormalized: '9876543210', expiresAtUtc: 'x', resendAfterSeconds: 30, provider: 'p', userId: 'u', accessToken: 't', createdNewUser: false }));
});

describe('startOtp — pilot code', () => {
    it('a returning farmer sends the old body: only the phone, no pilotCode key at all', async () => {
        await startOtp('9876543210');
        expect(sentBody()).toEqual({ phone: '9876543210' });
        expect('pilotCode' in sentBody()).toBe(false);
    });

    it('an empty or blank code is omitted, never sent as ""', async () => {
        await startOtp('9876543210', '');
        expect(sentBody()).toEqual({ phone: '9876543210' });
        mockFetch.mockClear();
        await startOtp('9876543210', '   ');
        expect(sentBody()).toEqual({ phone: '9876543210' });
    });

    it('a typed code goes with the phone, trimmed and nothing else changed', async () => {
        await startOtp('9876543210', '  SS-AB23-CD45 ');
        expect(sentBody()).toEqual({ phone: '9876543210', pilotCode: 'SS-AB23-CD45' });
    });
});

describe('verifyOtp — pilot code', () => {
    it('without a code the body has no pilotCode key (old-style body)', async () => {
        await verifyOtp('9876543210', '123456', undefined, { rememberDevice: true, deviceId: 'device-1', platform: 'web' });
        expect('pilotCode' in sentBody()).toBe(false);
    });

    it('with a code it is sent next to the SMS code', async () => {
        await verifyOtp('9876543210', '123456', 'रामू', { rememberDevice: true, deviceId: 'device-1', platform: 'web', pilotCode: 'SS-AB23-CD45' });
        expect(sentBody()).toMatchObject({ phone: '9876543210', otp: '123456', pilotCode: 'SS-AB23-CD45' });
    });

    it('a blank code is omitted', async () => {
        await verifyOtp('9876543210', '123456', undefined, { pilotCode: '  ' });
        expect('pilotCode' in sentBody()).toBe(false);
    });
});

describe('the three refusals', () => {
    it('are the exact strings the server sends, and only those', () => {
        expect([...PILOT_CODE_ERRORS]).toEqual(['PILOT_CODE_REQUIRED', 'PILOT_CODE_INVALID', 'PILOT_CODE_USED']);
    });

    it('are recognised by the `error` string whatever the HTTP status', () => {
        for (const status of [400, 403, 409, 422, 429]) {
            expect(isPilotCodeRefusal({ error: 'PILOT_CODE_USED', message: 'm', status })).toBe(true);
        }
        expect(isPilotCodeRefusal({ error: 'PILOT_CODE_REQUIRED', message: 'm', status: 400 })).toBe(true);
        expect(isPilotCodeRefusal({ error: 'PILOT_CODE_INVALID', message: 'm', status: 400 })).toBe(true);
    });

    it('other errors (and non-errors) are not pilot refusals', () => {
        expect(isPilotCodeRefusal({ error: 'otp.mismatch', message: 'm', status: 401 })).toBe(false);
        expect(isPilotCodeRefusal({ error: 'otp.rate_limited', message: 'm', status: 429 })).toBe(false);
        // The server's guess limiter (lane A1: too many WRONG codes from one address) is a limit, not a refusal of the code.
        expect(isPilotCodeRefusal({ error: 'otp.rate_limited_pilot_code', message: 'm', status: 429 })).toBe(false);
        expect(isPilotCodeRefusal(new Error('boom'))).toBe(false);
        expect(isPilotCodeRefusal(null)).toBe(false);
        expect(isPilotCodeRefusal(undefined)).toBe(false);
    });
});
