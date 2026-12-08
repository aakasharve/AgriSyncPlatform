/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — the mark on a talk that was ADDED LATER:
 * from what (Sathi's question, a part that was not told, "tell more") and how. It stands where the talk's time already is, so it does
 * not say the time again; a typed one has its own "लिहिलेलं" tag, so it does not say that twice either.
 */
import React from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { AddedMark } from '../productPurpose/AddedMark';
import { partNameIn } from './partNames';
import type { RecordingView } from './resultModel';

const WORDS = {
    // DESIGN (draft v13, 8 Dec): "प्रश्नावरून जोडलं", "खर्च विचारल्यावर जोडलं", "आवाजाने". PROPOSED (Marathi): the "tell more" line.
    mr: { question: 'प्रश्नावरून जोडलं', part: (name: string) => `${name} विचारल्यावर जोडलं`, more: 'आणखी सांगून जोडलं', voice: 'आवाजाने' },
    // PROPOSED (English)
    en: { question: 'Added after a question', part: (name: string) => `Added when asked about ${name}`, more: 'Added by telling more', voice: 'by voice' },
};

export const AddedFromMark: React.FC<{ rec: RecordingView | undefined; testId: string }> = ({ rec, testId }) => {
    const language = useOptionalLanguage()?.language;
    const from = rec?.addedFrom;
    if (!rec || !from) return null;
    const w = WORDS[language === 'en' ? 'en' : 'mr'];
    const what = from.kind === 'part' ? w.part(partNameIn(from.part, language)) : w[from.kind];
    return <AddedMark label={rec.typed ? what : `${what} · ${w.voice}`} testId={testId} />;
};

export default AddedFromMark;
