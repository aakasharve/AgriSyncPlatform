// @vitest-environment jsdom
// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "let him switch it off from settings")
//
// The reminders switch in "गोपनीयता व संमती": it shows what the phone will really do, takes effect at once, and says so
// when the phone itself is in the way.

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ state: vi.fn(), ask: vi.fn(), cancel: vi.fn() }));

vi.mock('../../experiments/reminders/reminderPermission', async () => {
    const store = await import('../../../infrastructure/storage/ReminderWishStore');
    return {
        reminderWish: store.reminderWish,
        setReminderWish: store.setReminderWish,
        reminderPermissionState: () => h.state(),
        askReminderPermission: () => { store.setReminderWish(true); return h.ask(); },
    };
});
vi.mock('../../experiments/reminders/reminderScheduler', () => ({ cancelAllFisReminders: () => h.cancel() }));

import ReminderSettingToggle from '../reminders/ReminderSettingToggle';
import { reminderWish, setReminderWish } from '../../../infrastructure/storage/ReminderWishStore';
import { REMINDER_SETTING_WORDS } from '../../experiments/reminders/reminderWords';

beforeEach(() => {
    localStorage.clear();
    h.state.mockReset().mockResolvedValue('granted');
    h.ask.mockReset().mockResolvedValue('granted');
    h.cancel.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const box = () => screen.getByTestId('reminder-setting-checkbox');

describe('the reminders switch in settings', () => {
    it('never chosen and the phone has not allowed it: off', async () => {
        h.state.mockResolvedValue('prompt');
        render(<ReminderSettingToggle language="mr" />);
        await waitFor(() => expect(h.state).toHaveBeenCalled());
        expect(box()).not.toBeChecked();
    });

    it('never chosen but the phone already allows it: shown on, because reminders would come', async () => {
        render(<ReminderSettingToggle language="mr" />);
        await waitFor(() => expect(box()).toBeChecked());
    });

    it('turning it off takes effect at once: the wish is off and the phone\'s reminders are cancelled', async () => {
        setReminderWish(true);
        render(<ReminderSettingToggle language="mr" />);
        await userEvent.click(box());
        expect(box()).not.toBeChecked();
        expect(reminderWish()).toBe(false);
        await waitFor(() => expect(h.cancel).toHaveBeenCalledTimes(1));
        expect(h.ask).not.toHaveBeenCalled();
    });

    it('turning it on keeps the wish and asks the phone', async () => {
        setReminderWish(false);
        render(<ReminderSettingToggle language="mr" />);
        await userEvent.click(box());
        expect(box()).toBeChecked();
        expect(reminderWish()).toBe(true);
        expect(h.ask).toHaveBeenCalledTimes(1);
        expect(h.cancel).not.toHaveBeenCalled();
    });

    it('on, but the phone blocks it: says so', async () => {
        setReminderWish(true);
        h.state.mockResolvedValue('denied');
        render(<ReminderSettingToggle language="mr" />);
        expect(await screen.findByText(REMINDER_SETTING_WORDS.mr.blocked)).toBeInTheDocument();
    });

    it('on, but the phone was never asked: a button asks', async () => {
        setReminderWish(true);
        h.state.mockResolvedValue('prompt');
        render(<ReminderSettingToggle language="en" />);
        await userEvent.click(await screen.findByRole('button', { name: REMINDER_SETTING_WORDS.en.allow }));
        expect(h.ask).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByRole('button', { name: REMINDER_SETTING_WORDS.en.allow })).toBeNull());
    });

    it('one language at a time', () => {
        for (const line of Object.values(REMINDER_SETTING_WORDS.mr)) expect(line).not.toMatch(/[A-Za-z]/);
        for (const line of Object.values(REMINDER_SETTING_WORDS.en)) expect(line).not.toMatch(/[ऀ-ॿ]/);
    });
});
