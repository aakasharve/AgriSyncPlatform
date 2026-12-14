// @vitest-environment jsdom
import 'fake-indexeddb/auto';
// spec: FIS R1 (D-207) - the reminder switch is the person's wish kept on the phone: it never joins the held server
// switches. (Who is asked again is decided by the notice versions, checked here too.)

import React from 'react';
import Dexie from 'dexie';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ record: vi.fn(), remember: vi.fn(), ask: vi.fn() }));

vi.mock('../../../i18n/LanguageContext', () => {
    const value = { language: 'mr' as const, setLanguage: () => undefined, t: (key: string) => key };
    return {
        useLanguage: () => value,
        useOptionalLanguage: () => value,
        LanguageProvider: ({ children }: { children: React.ReactNode }) => children,
    };
});

vi.mock('../gate/consentGateApi', () => ({
    recordConsentGateAcceptance: (...a: unknown[]) => h.record(...a),
    resolveConsentSource: () => 'web',
}));

vi.mock('../gate/consentGateLinkReconciler', () => ({
    rememberConsentGateAcceptanceForLinking: (...a: unknown[]) => h.remember(...a),
    reconcileConsentGateLink: async () => 'nothing-pending',
    __resetConsentGateLinkReconcilerForTests: () => undefined,
}));

// spec: r14-test-build-review-repair-plan-2026-12-14 (B5) - the consent check before the page: the server does not know the
// number, so the page opens as before.
vi.mock('../../auth/data/otpClient', () => ({ checkConsentOnFile: async () => null }));

vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: { requestPermissions: (...a: unknown[]) => h.ask(...a), checkPermissions: (...a: unknown[]) => h.ask(...a) },
}));

import { useConsentBeforeOtp } from '../gate/useConsentBeforeOtp';
import { ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT, PAGE_NOTICE_VERSION } from '../gate/consentNotice';
import { hasCoreConsent, isStillCurrentNoticeVersion, markCoreConsentOnThisDevice } from '../separation/coreConsentGate';
import { readHeldSwitchChoices } from '../../../infrastructure/storage/HeldSwitchChoicesStore';
import { reminderWish, setReminderWish } from '../../experiments/reminders/reminderPermission';
import { resetDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { setActiveDatabaseName } from '../../../infrastructure/storage/activeDatabaseName';
import { LEGACY_DATABASE_NAME, UNIDENTIFIED_DATABASE_NAME } from '../../../infrastructure/storage/userDatabaseName';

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
    h.record.mockResolvedValue({ termsAcceptanceEventId: 't-1', consentGrantEventId: 'c-1' });
    h.remember.mockReset();
    h.remember.mockResolvedValue(undefined);
    h.ask.mockReset();
});

afterEach(async () => {
    cleanup();
    await wipe();
});

// 7 Dec 2026: the reminder switch itself re-asked nobody; naming every company later did (material).
describe('who is asked again', () => {
    it('a user who accepted the page before the companies were named is asked once; the current page is not asked', async () => {
        // 10 Dec (pilot lane B1): the page edition moved (not material); the 7 Dec edition below still counts, so nobody is re-asked.
        expect(PAGE_NOTICE_VERSION).toBe('notice-2026-12-10.1');
        expect(isStillCurrentNoticeVersion('notice-2026-11-28.2')).toBe(false);
        expect(isStillCurrentNoticeVersion('notice-2026-11-30.1')).toBe(false);
        expect(ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT).toContain(PAGE_NOTICE_VERSION);
        await markCoreConsentOnThisDevice(PAGE_NOTICE_VERSION);
        expect(await hasCoreConsent()).toBe(true);
    });

    it('the previous editions that were already asked once stay asked once', () => {
        expect(isStillCurrentNoticeVersion('notice-2026-11-27.1')).toBe(false);
        expect(isStillCurrentNoticeVersion('notice-2026-11-06.1')).toBe(false);
    });
});

async function acceptOnPage(choices: { voicePlayback: boolean; improvement: boolean; reminders: boolean }): Promise<void> {
    const { result } = renderHook(() => useConsentBeforeOtp('9876543210'));
    let call: Promise<void> = Promise.resolve();
    act(() => { call = result.current.recordIfNeeded(); });
    await waitFor(() => expect(result.current.pageOpen).toBe(true));
    await act(async () => {
        result.current.accept(choices);
        await call;
    });
}

describe('the reminder choice stays on the phone', () => {
    it('reminders choice is not written into held server switches', async () => {
        const { result } = renderHook(() => useConsentBeforeOtp('9876543210'));
        let call: Promise<void> = Promise.resolve();
        act(() => { call = result.current.recordIfNeeded(); });
        await waitFor(() => expect(result.current.pageOpen).toBe(true));
        await act(async () => {
            result.current.accept({ voicePlayback: true, improvement: false, reminders: false });
            await call;
        });
        await waitFor(async () => expect(await readHeldSwitchChoices()).not.toBeNull());
        const held = await readHeldSwitchChoices();
        expect(held).toMatchObject({ voicePlayback: true, improvement: false });
        expect(held).not.toHaveProperty('reminders');
        expect(reminderWish()).toBe(false);
        // No OS prompt from the consent step.
        expect(h.ask).not.toHaveBeenCalled();
    });

    // 7 Dec: the page opens with the switch OFF, at every sign-in. An OFF he did not touch is not a "turn it off".
    it('signing in again and leaving it off keeps the reminders he had on', async () => {
        setReminderWish(true);
        await acceptOnPage({ voicePlayback: false, improvement: false, reminders: false });
        expect(reminderWish()).toBe(true);
    });

    it('turning it on counts, even after an earlier off', async () => {
        setReminderWish(false);
        await acceptOnPage({ voicePlayback: false, improvement: false, reminders: true });
        expect(reminderWish()).toBe(true);
        expect(h.ask).not.toHaveBeenCalled();
    });
});
