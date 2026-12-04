// spec: FIS R1 (D-207) - the words of the reminder switch on the permissions page, in both languages.
//
// The Marathi title is the plan's (FIS-BUILD-PLAN Task R1); the body is PROPOSED Marathi; the English is the twin.
// LEGAL CHECK NEEDED before release: the switch is ON when the page opens, like the two before it.
// One language at a time. No emoji and no AI wording: the helper is never named here at all.

import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';

export interface ReminderSwitchWords {
    title: string;
    body: string;
}

export const REMINDER_SWITCH_WORDS: Record<'mr' | 'en', ReminderSwitchWords> = {
    mr: {
        title: 'निरीक्षणाच्या दिवशी फोनवर आठवण',
        // PROPOSED (Marathi body, D-207)
        body: 'तुमच्या प्रयोगाचं निरीक्षण ज्या दिवशी करायचं आहे, त्या दिवशी सकाळी ८ वाजता फोनवर आठवण येईल. त्यासाठीची परवानगी फोन नंतर वेगळी विचारेल.',
    },
    en: {
        // PROPOSED (English)
        title: 'A reminder on the phone on observation days',
        // PROPOSED (English)
        body: 'On the day an observation of your experiment is due, the phone reminds you at 8 in the morning. The phone will ask for its own permission for this later.',
    },
};

// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - the words of the 08:00 reminder itself. The Marathi title is the plan's; the body
// line is PROPOSED; the English is the twin. One language at a time; the plan item's own words (`what`) are added as they were confirmed.
export interface ReminderNotificationWords {
    title: (displayNo: number) => string;
    body: (what: string) => string;
}

const MR_NOTIFICATION: ReminderNotificationWords = {
    title: n => `प्रयोग ${toDevanagariDigits(n).padStart(2, '०')} — आज निरीक्षणाचा दिवस`,
    // PROPOSED (Marathi body, D-207)
    body: what => `आज नोंदवायचं: ${what}`,
};

const EN_NOTIFICATION: ReminderNotificationWords = {
    // PROPOSED (English)
    title: n => `Experiment ${String(n).padStart(2, '0')} — observation day today`,
    // PROPOSED (English)
    body: what => `Today's observation: ${what}`,
};

export const reminderNotificationWords = (language: string | null | undefined): ReminderNotificationWords =>
    (language === 'en' ? EN_NOTIFICATION : MR_NOTIFICATION);
