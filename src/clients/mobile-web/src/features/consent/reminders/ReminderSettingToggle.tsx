// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "let him switch it off from settings")
//
// The phone reminders switch in "गोपनीयता व संमती". It is a setting of THIS phone, not a consent record: it takes effect at
// once, needs no network and is not part of Save or "revoke all". It shows what the phone will really do - on when his
// wish is on, or when he never said and the phone already allows it (`reminderScheduler` would then set reminders) - and
// says so when the phone itself is in the way.

import React, { useEffect, useState } from 'react';
import {
    askReminderPermission,
    reminderPermissionState,
    reminderWish,
    type ReminderPermissionState,
} from '../../experiments/reminders/reminderPermission';
import { REMINDER_SETTING_WORDS, REMINDER_SWITCH_WORDS } from '../../experiments/reminders/reminderWords';
import { applyReminderChoice } from './applyReminderChoice';

const ReminderSettingToggle: React.FC<{ language: 'mr' | 'en' }> = ({ language }) => {
    const words = REMINDER_SETTING_WORDS[language];
    const [wish, setWish] = useState<boolean | null>(() => reminderWish());
    const [phone, setPhone] = useState<ReminderPermissionState | null>(null);
    const on = wish === true || (wish === null && phone === 'granted');

    useEffect(() => {
        let alive = true;
        void reminderPermissionState().then((state) => { if (alive) setPhone(state); });
        return () => { alive = false; };
    }, []);

    const ask = () => {
        setWish(true);
        void askReminderPermission().then((answer) => setPhone(answer));
    };

    const turnOff = () => {
        applyReminderChoice(false, true);
        setWish(false);
    };

    return (
        <section className="space-y-2 pt-2" data-testid="reminder-setting">
            <h3 className="m-0 text-sm font-bold text-stone-700">{words.heading}</h3>
            <div className="glass-panel p-5">
                <label className="flex cursor-pointer items-start gap-4">
                    <input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? ask() : turnOff())}
                        aria-labelledby="reminder-setting-title" aria-describedby="reminder-setting-body"
                        data-testid="reminder-setting-checkbox"
                        className="mt-1.5 h-5 w-5 shrink-0 rounded border-stone-300 text-emerald-600 focus:ring-emerald-500" />
                    <div className="min-w-0 flex-1">
                        <div id="reminder-setting-title" className="text-base font-bold text-stone-800">{REMINDER_SWITCH_WORDS[language].title}</div>
                        <p id="reminder-setting-body" className="mt-2 text-sm leading-relaxed text-stone-600">{words.body}</p>
                    </div>
                </label>
                {on && phone === 'prompt' && (
                    <button type="button" onClick={ask}
                        className="mt-3 min-h-[44px] w-full rounded-xl bg-emerald-50 px-4 text-sm font-bold text-emerald-800 ring-1 ring-emerald-300">
                        {words.allow}
                    </button>
                )}
                {on && phone === 'denied' && <p className="mt-3 text-sm font-bold text-amber-800">{words.blocked}</p>}
            </div>
        </section>
    );
};

export default ReminderSettingToggle;
