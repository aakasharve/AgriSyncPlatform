// @vitest-environment jsdom
import 'fake-indexeddb/auto';
// spec: FIS R1 (D-207) - adding the reminder switch to the permissions page is a page EDITION, not a material change:
// nobody who accepted the previous page is asked again, and his reminder choice never joins the held server switches.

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

vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: { requestPermissions: (...a: unknown[]) => h.ask(...a), checkPermissions: (...a: unknown[]) => h.ask(...a) },
}));

import { useConsentBeforeOtp } from '../gate/useConsentBeforeOtp';
import { ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT, PAGE_NOTICE_VERSION } from '../gate/consentNotice';
import { hasCoreConsent, isStillCurrentNoticeVersion, markCoreConsentOnThisDevice } from '../separation/coreConsentGate';
import { readHeldSwitchChoices } from '../../../infrastructure/storage/HeldSwitchChoicesStore';
import { reminderWish } from '../../experiments/reminders/reminderPermission';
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

describe('no re-consent for the reminder switch', () => {
    it('a user who accepted notice-2026-11-28.2 is not asked again', async () => {
        expect(PAGE_NOTICE_VERSION).toBe('notice-2026-11-30.1');
        expect(isStillCurrentNoticeVersion('notice-2026-11-28.2')).toBe(true);
        expect(ACCEPTED_NOTICE_VERSIONS_STILL_CURRENT).toContain('notice-2026-11-28.2');
        await markCoreConsentOnThisDevice('notice-2026-11-28.2');
        expect(await hasCoreConsent()).toBe(true);
    });

    it('the previous editions that were already asked once stay asked once', () => {
        expect(isStillCurrentNoticeVersion('notice-2026-11-27.1')).toBe(false);
        expect(isStillCurrentNoticeVersion('notice-2026-11-06.1')).toBe(false);
    });
});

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
});
