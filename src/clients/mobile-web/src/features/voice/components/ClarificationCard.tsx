/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3; doctrine P4, P9) - the question the server asks
 * back when it could place nothing of what he said (`questionsForUser` CONTEXT_CHECK, held by `useVoiceRecorder` as
 * `clarificationNeeded`, which had no reader). Shown above THE log recorder, because the mic is how he answers: what he
 * says next is understood together with what he first said. Nothing was saved yet, and "skip" drops the question, so it
 * never holds him back. Every word here is PROPOSED.
 */
import React from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import type { QuestionForUser } from '../../../types';

const SANS_MR = "'Noto Sans Devanagari', sans-serif";
const SERIF_MR = "'Noto Serif Devanagari', serif";
const SANS_EN = "'DM Sans', sans-serif";

export const CLARIFICATION_WORDS = {
    mr: {
        title: 'साथीला एक विचारायचं आहे', // PROPOSED (Marathi)
        fallback: 'तुमचं बोलणं पूर्ण समजलं नाही. कोणतं पीक, कोणतं काम ते पुन्हा सांगा.', // PROPOSED (Marathi)
        how: 'खालचा माइक दाबून उत्तर सांगा.', // PROPOSED (Marathi)
        skip: 'सोडून द्या', // PROPOSED (Marathi)
    },
    en: {
        title: 'Sathi has a question', // PROPOSED (English)
        fallback: 'Not all of it was clear. Please say which crop and which work.', // PROPOSED (English)
        how: 'Tap the mic below and answer.', // PROPOSED (English)
        skip: 'Skip', // PROPOSED (English)
    },
} as const;

const LATIN = /[A-Za-z]/;
const DEVANAGARI = /[ऀ-ॿ]/;

/** The server's question, only when it is written in his language (founder rule: Marathi mode shows Marathi only). */
export function questionIn(text: string | undefined, language: string | null | undefined): string {
    const said = (text ?? '').trim();
    const words = language === 'en' ? CLARIFICATION_WORDS.en : CLARIFICATION_WORDS.mr;
    const fits = language === 'en' ? LATIN.test(said) && !DEVANAGARI.test(said) : DEVANAGARI.test(said) && !LATIN.test(said);
    return fits ? said : words.fallback;
}

export const ClarificationCard: React.FC<{ question: QuestionForUser; language: string | null | undefined; onSkip: () => void }> = ({ question, language, onSkip }) => {
    const en = language === 'en';
    const W = en ? CLARIFICATION_WORDS.en : CLARIFICATION_WORDS.mr;
    return (
        <section className="mx-3 mb-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 text-left text-amber-950" style={{ fontFamily: en ? SANS_EN : SANS_MR }}
            data-testid="clarification-card" role="status">
            <h3 className="m-0 flex items-start gap-2 text-[16px] font-extrabold leading-snug" style={{ fontFamily: en ? SANS_EN : SERIF_MR }}>
                <MessageCircleQuestion size={19} aria-hidden="true" className="mt-0.5 flex-none" />{W.title}
            </h3>
            <p className="m-0 mt-1.5 text-[17px] font-extrabold leading-snug text-stone-900" data-testid="clarification-question">{questionIn(question.text, language)}</p>
            <div className="mt-2 flex items-center justify-between gap-3">
                <span className="text-[13px] font-bold leading-snug text-amber-800">{W.how}</span>
                <button type="button" onClick={onSkip} data-testid="clarification-skip"
                    className="min-h-[44px] flex-none rounded-full border-2 border-stone-300 bg-white px-4 text-[14px] font-extrabold text-stone-700">
                    {W.skip}
                </button>
            </div>
        </section>
    );
};

/** The card in the app's language, for the recorder (which is drawn by a render function, not a component). */
export const ClarificationAsk: React.FC<{ question: QuestionForUser; onSkip: () => void }> = ({ question, onSkip }) => {
    const { language } = useLanguage();
    return <ClarificationCard question={question} language={language} onSkip={onSkip} />;
};
