// spec: farmer-experiments-fis-2026-11-30 (Task P3) - the SHARED words of शेतीतील प्रयोग only: readiness names, source tags, outcome words, evidence
// kinds and the next-need lines. Each screen lane keeps its own words file (deck/deckWords.ts, screens/creationWords.ts, screens/pageWords.ts,
// reminders/reminderWords.ts). Marathi is the plan's and the prototype's (v3-app.js, v3-data.js), verbatim. Marathi mode is Marathi only, English
// mode is English only. No emoji, and no "AI" wording: the helper is साथी / श्रम साथी.

export interface FisSharedWords {
    /** Stage 0..4, never a score. */
    readiness: readonly [string, string, string, string, string];
    tags: {
        said: string;
        sathi: string;
        unknown: string;
        measured: string;
        seen: string;
        auto: string;
        typed: string;
        workLog: string;
    };
    outcomes: { base: string; up: string; same: string; down: string; odd: string; maybe: string };
    evidence: { meas: string; photo: string; voice: string; link: string };
    /** What the experiment needs next, for each readiness stage 0..4. */
    nextNeed: readonly [string, string, string, string, string];
}

const mr: FisSharedWords = {
    readiness: ['कल्पना नोंदली', 'शोधक निरीक्षण', 'तुलनात्मक अभ्यास', 'रचनाबद्ध चाचणी', 'तज्ज्ञ तपासणीसाठी तयार'],
    tags: {
        said: 'तुम्ही सांगितलं',
        sathi: 'साथीने मांडलं',
        unknown: 'माहीत नाही',
        measured: 'मोजलेलं',
        seen: 'अंदाज · मोजलेलं नाही',
        auto: 'आधीच्या उत्तरातून',
        typed: 'लिहिलेलं',
        workLog: 'कामाच्या नोंदीतून',
    },
    outcomes: {
        base: 'सुरुवातीची नोंद',
        up: 'फरक दिसतो',
        same: 'फरक नाही',
        down: 'कमी झालं',
        odd: 'अनपेक्षित बदल',
        maybe: 'अजून सांगता येत नाही',
    },
    evidence: { meas: 'मोजमाप', photo: 'फोटो', voice: 'बोलून', link: 'कामाची नोंद' },
    nextNeed: [
        'पहिलं निरीक्षण नोंदवा.',
        'तुलनेच्या दोन्ही भागांचं एक मोजमाप.',
        'सुरुवातीचं मोजमाप आणि आणखी दोन तुलना-मोजमापं.',
        'प्रयोग पूर्ण करून निष्कर्ष नोंदवा.',
        'तज्ज्ञांकडे पाठवणं तुमच्या होकारानंतरच — पायलटमध्ये हे नाही.',
    ],
};

const en: FisSharedWords = {
    // the plan's own English names (Global Constraints)
    readiness: ['Idea documented', 'Exploratory investigation', 'Comparative investigation', 'Structured trial', 'Ready for expert review'],
    // PROPOSED (English)
    tags: {
        said: 'You said',
        sathi: 'Put by Sathi',
        unknown: 'Not known',
        measured: 'Measured',
        seen: 'Estimate · not measured',
        auto: 'From an earlier answer',
        typed: 'Typed',
        workLog: 'From a work log',
    },
    // PROPOSED (English)
    outcomes: {
        base: 'Starting record',
        up: 'A difference shows',
        same: 'No difference',
        down: 'It went down',
        odd: 'Unexpected change',
        maybe: 'Cannot say yet',
    },
    // PROPOSED (English)
    evidence: { meas: 'Measurement', photo: 'Photo', voice: 'Spoken', link: 'Work log' },
    // PROPOSED (English)
    nextNeed: [
        'Record the first observation.',
        'One measurement of both parts of the comparison.',
        'A starting measurement and two more comparison measurements.',
        'Finish the experiment and record the conclusion.',
        'Sending to an expert only after your yes — not in the pilot.',
    ],
};

export const FIS_WORDS: Readonly<{ mr: FisSharedWords; en: FisSharedWords }> = Object.freeze({ mr, en });
