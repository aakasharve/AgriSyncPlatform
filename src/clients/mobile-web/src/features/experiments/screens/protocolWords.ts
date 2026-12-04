// spec: farmer-experiments-fis-2026-11-30 (register S2) - the words AROUND the research sheet (its title, close, the note, the review card and the
// page's button). Marathi is the approved prototype's (v3-app.js r-tech card and sheet), verbatim. The sheet's own body is English by that design
// (`model/protocolDoc.ts`). No emoji, no "AI" wording.
export interface ProtocolWords {
    title: string;
    close: string;
    notice: string;
    cardKick: string;
    cardTitle: string;
    readAll: string;
    pageButton: string;
}

const mr: ProtocolWords = {
    title: 'संशोधन आराखडा',
    close: 'बंद',
    notice: 'याच उत्तरांचं इंग्रजीतलं तांत्रिक रूप, पुढे संस्थांसाठी. शेतकऱ्याला भरायचं नसतं.',
    cardKick: 'संशोधन आराखडा · तांत्रिक',
    cardTitle: 'संस्थांसाठी इंग्रजीतलं रूप',
    readAll: 'संपूर्ण आराखडा वाचा',
    pageButton: 'संशोधन आराखडा (तांत्रिक)',
};

// PROPOSED (English)
const en: ProtocolWords = {
    title: 'Research sheet',
    close: 'Close',
    notice: 'The technical form of these same answers, for institutions later. The farmer does not have to fill it in.',
    cardKick: 'Research sheet · technical',
    cardTitle: 'The form for institutions',
    readAll: 'Read the whole sheet',
    pageButton: 'Research sheet (technical)',
};

export const protocolWords = (language: string | null | undefined): ProtocolWords => (language === 'en' ? en : mr);
