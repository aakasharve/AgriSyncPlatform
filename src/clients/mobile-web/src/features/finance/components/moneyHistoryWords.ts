/**
 * spec: S5 lane R (D-206; plan S5 section 7, "Money drawer history") — every word of a money entry's changes, Marathi with an
 * English twin, one language at a time. All PROPOSED (not yet approved by the founder). No emoji, no "AI" wording.
 */
import type { QLang } from '../questions/questionWords';

export interface MoneyHistoryWords {
    title: string;
    confirmed: (amount: string) => string;
    estimateWas: (amount: string) => string;
    rateVersion: (v: string) => string;
    reason: (why: string) => string;
    noReason: string;
    /** fix round 1 (B001) — the two reasons the SYSTEM stores, said in the screen's words (never the stored text). */
    withRecord: string;
    countedElsewhere: string;
}

export const MONEY_HISTORY_WORDS: Readonly<Record<QLang, MoneyHistoryWords>> = {
    mr: {
        title: 'या खर्चातले बदल', // PROPOSED (S5 lane R)
        confirmed: a => `पक्का केला ${a}`, // PROPOSED (S5 lane R)
        estimateWas: e => `अंदाज होता ${e}`, // PROPOSED (S5 lane R)
        rateVersion: v => `दर आवृत्ती ${v}`, // PROPOSED (plan S5 section 7, "Line source")
        reason: why => `कारण: ${why}`, // PROPOSED (S5 lane R)
        noReason: 'कारण लिहिलेलं नाही', // PROPOSED (S5 lane R)
        withRecord: 'नोंद बदलल्यावर', // PROPOSED (S5 lane R fix 1, B001)
        countedElsewhere: 'हाच खर्च दुसऱ्या नोंदीत धरला', // PROPOSED (S5 lane R fix 1, B001)
    },
    en: {
        title: 'Changes to this cost', // PROPOSED (S5 lane R)
        confirmed: a => `Confirmed ${a}`, // PROPOSED (S5 lane R)
        estimateWas: e => `The estimate was ${e}`, // PROPOSED (S5 lane R)
        rateVersion: v => `rate version ${v}`, // PROPOSED (plan S5 section 7, "Line source")
        reason: why => `Reason: ${why}`, // PROPOSED (S5 lane R)
        noReason: 'No reason written', // PROPOSED (S5 lane R)
        withRecord: 'Changed with its record', // PROPOSED (S5 lane R fix 1, B001)
        countedElsewhere: 'Counted in another entry instead', // PROPOSED (S5 lane R fix 1, B001)
    },
};
