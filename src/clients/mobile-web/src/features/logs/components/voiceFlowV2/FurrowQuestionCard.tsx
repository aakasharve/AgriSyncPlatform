/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-228; R15 sheet A3 r15-pic-sari) - "सरी सोडल्या
 * म्हणजे काय?" on a day the water did not run, as drawn: "तुम्ही म्हणालात" and his words, "पाणी: आज झालं नाही" with the stoppage he
 * said, the question, सरीचं काम केलं / सरीत पाणी सोडलं, and परत सांगा. Presentational: the container saves (`furrowQuestion.ts`).
 */
import React from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import type { FurrowAnswer, FurrowQuestion } from '../voiceResult/furrowQuestion';
import { useResultStr } from '../voiceResult/resultStrings';
import { askCardWords } from './askCardWords';
import { AskButton, AskCard, AskFailed, AskLink, AskQuestion, AskSaid, useAskSave } from './AskCard';
import { MicGlyph } from './savedBits';

export interface FurrowQuestionCardProps {
    question: FurrowQuestion;
    /** His answer. "सरीत पाणी सोडलं" resolves whether it was saved: not saved, the card says so and stays. */
    onAnswer: (answer: FurrowAnswer) => Promise<boolean> | void;
}

export const FurrowQuestionCard: React.FC<FurrowQuestionCardProps> = ({ question: q, onAnswer }) => {
    const W = askCardWords(useOptionalLanguage()?.language);
    const RS = useResultStr();
    const { saving, failed, run } = useAskSave('FurrowQuestionCard');
    const id = 'vr2-ask-furrow';
    return (
        <AskCard testId={`vr2-ask-${q.key}`} busy={saving}>
            <AskSaid label={W.youSaidIt} labelTestId={`${id}-label`} words={q.heard} testId={`${id}-heard`} />
            <p className="m-0 rounded-xl border-2 border-dashed border-amber-300 bg-white/60 px-3 py-2 text-[15px] font-bold leading-snug text-stone-800"
                data-testid={`${id}-stop`}>
                <b className="text-amber-800">{W.water}:</b> {RS.stoppedPart}{q.stop ? ` (${q.stop})` : ''}
            </p>
            <AskQuestion testId={`${id}-q`}>{W.whatMeant(q.phrase)}</AskQuestion>
            <AskButton testId={`${id}-work`} disabled={saving} onClick={() => { void onAnswer('work'); }}>{W.furrowWork}</AskButton>
            <AskButton testId={`${id}-water`} disabled={saving} onClick={() => run(() => onAnswer('water'))}>{W.furrowWater}</AskButton>
            <AskLink testId={`${id}-again`} disabled={saving} onClick={() => { void onAnswer('again'); }}>
                <span className="inline-flex items-center gap-1.5"><MicGlyph size={15} />{W.sayAgain}</span>
            </AskLink>
            <AskFailed show={failed} testId={`${id}-failed`} />
        </AskCard>
    );
};

export default FurrowQuestionCard;
