// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "let him switch it off from settings")
//
// His reminder choice, as a screen left it. ON is his wish, kept on this phone (the phone's own permission is asked
// where he can act on it). A switch he turned off takes the phone's reminders away at once. One left off as it was only
// fills in a choice he never made.

import { reminderWish, setReminderWish } from '../../experiments/reminders/reminderPermission';

/** `shownOn` is what the switch showed before he touched it. */
export function applyReminderChoice(on: boolean, shownOn: boolean): void {
    if (on) {
        setReminderWish(true);
        return;
    }
    if (!shownOn && reminderWish() !== null) return;
    setReminderWish(false);
    if (!shownOn) return;
    // Loaded only when needed: it opens the phone's database to take its reminders off.
    void import('../../experiments/reminders/reminderScheduler')
        .then((m) => m.cancelAllFisReminders())
        .catch(() => { /* the scheduler cancels them on its next run: his wish is off */ });
}
