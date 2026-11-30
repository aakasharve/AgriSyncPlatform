// spec: FIS R1 (D-207) - the words of the reminder switch on the permissions page, in both languages.
//
// The Marathi title is the plan's (FIS-BUILD-PLAN Task R1); the body is PROPOSED Marathi; the English is the twin.
// LEGAL CHECK NEEDED before release: the switch is ON when the page opens, like the two before it.
// One language at a time. No emoji and no AI wording: the helper is never named here at all.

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
