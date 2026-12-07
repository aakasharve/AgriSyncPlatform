// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — the test sign-in link (founder, 7 Dec 2026).
 *
 * `?signin=password` is honoured in the field-test build and in no other build, so the approved first-run order
 * (स्वागत, join questions, number) is untouched for everyone else.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testSigninLinkWanted } from '../testSigninLink';

const openWith = (search: string) => window.history.pushState({}, '', `/${search}`);

describe('testSigninLinkWanted', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        openWith('');
    });

    it('is on in the field-test build with ?signin=password', () => {
        vi.stubEnv('MODE', 'fieldtest');
        openWith('?signin=password');
        expect(testSigninLinkWanted()).toBe(true);
    });

    it('is off in the field-test build without the parameter', () => {
        vi.stubEnv('MODE', 'fieldtest');
        openWith('');
        expect(testSigninLinkWanted()).toBe(false);
    });

    it('is off for any other value of the parameter', () => {
        vi.stubEnv('MODE', 'fieldtest');
        openWith('?signin=otp');
        expect(testSigninLinkWanted()).toBe(false);
    });

    it('is ignored in a production build even with the parameter', () => {
        vi.stubEnv('MODE', 'production');
        openWith('?signin=password');
        expect(testSigninLinkWanted()).toBe(false);
    });
});
