// @vitest-environment jsdom
// spec: FIS R1 (D-207) - the reminder permission seam. The OS is asked only from here, once, and only on a native phone;
// the web never asks. His wish (the permissions page's third switch) is kept on the phone, apart from the server switches.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    native: true,
    check: vi.fn(),
    request: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => h.native },
}));

vi.mock('@capacitor/local-notifications', () => ({
    LocalNotifications: {
        checkPermissions: (...a: unknown[]) => h.check(...a),
        requestPermissions: (...a: unknown[]) => h.request(...a),
    },
}));

import {
    __resetReminderPermissionForTests,
    askReminderPermission,
    reminderPermissionState,
    reminderWish,
    setReminderWish,
} from '../reminderPermission';

beforeEach(() => {
    h.native = true;
    h.check.mockReset();
    h.request.mockReset();
    localStorage.clear();
    __resetReminderPermissionForTests();
});

describe('askReminderPermission', () => {
    it('askReminderPermission asks the OS once on native, returns "web" on web', async () => {
        h.check.mockResolvedValue({ display: 'prompt' });
        h.request.mockResolvedValue({ display: 'granted' });
        expect(await askReminderPermission()).toBe('granted');
        h.check.mockResolvedValue({ display: 'granted' });
        expect(await askReminderPermission()).toBe('granted');
        expect(h.request).toHaveBeenCalledTimes(1);

        h.native = false;
        h.check.mockReset();
        h.request.mockReset();
        expect(await askReminderPermission()).toBe('web');
        expect(h.check).not.toHaveBeenCalled();
        expect(h.request).not.toHaveBeenCalled();
    });

    it('two taps at the same moment share one OS ask', async () => {
        h.check.mockResolvedValue({ display: 'prompt' });
        h.request.mockResolvedValue({ display: 'denied' });
        const [a, b] = await Promise.all([askReminderPermission(), askReminderPermission()]);
        expect([a, b]).toEqual(['denied', 'denied']);
        expect(h.request).toHaveBeenCalledTimes(1);
    });

    it('a phone that already said no is not asked again', async () => {
        h.check.mockResolvedValue({ display: 'denied' });
        expect(await askReminderPermission()).toBe('denied');
        expect(h.request).not.toHaveBeenCalled();
    });

    it('a plugin failure reads as denied, never a crash', async () => {
        h.check.mockRejectedValue(new Error('not implemented'));
        expect(await askReminderPermission()).toBe('denied');
    });
});

describe('reminderPermissionState', () => {
    it('reads the phone state without asking', async () => {
        h.check.mockResolvedValue({ display: 'prompt-with-rationale' });
        expect(await reminderPermissionState()).toBe('prompt');
        h.check.mockResolvedValue({ display: 'granted' });
        expect(await reminderPermissionState()).toBe('granted');
        expect(h.request).not.toHaveBeenCalled();
        h.native = false;
        expect(await reminderPermissionState()).toBe('web');
    });
});

describe('his wish', () => {
    it('is unknown until he chooses, then kept as he left it', () => {
        expect(reminderWish()).toBeNull();
        setReminderWish(false);
        expect(reminderWish()).toBe(false);
        setReminderWish(true);
        expect(reminderWish()).toBe(true);
    });
});
