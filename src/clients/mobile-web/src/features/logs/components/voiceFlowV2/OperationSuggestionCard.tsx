/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (B9) - "तुम्ही “माती लावणे” म्हणताय का?": one farm job Sathi could not place, asked
 * above the talk he just made, only while this saved screen is open (founder gate G2). Presentational: the container saves "हो" (a new
 * record version), opens the change screen for "नाही, दुसरं काम" and the crop mic for "परत सांगा" (`operationSuggestion.ts`).
 * With no single near job there is nothing to say "हो" to: the card says his words were not understood, and offers the other two.
 * Built in the app's amber question style (`OpenPlaceCard`); his words stay as he said them in either language mode.
 */
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import type { OperationSuggestion, SuggestionAnswer } from '../voiceResult/operationSuggestion';
import { resultCopy } from '../voiceResult/resultCopy';
import { LineGlyph, MicGlyph } from './savedBits';

export type { OperationSuggestion, SuggestionAnswer } from '../voiceResult/operationSuggestion';

const SANS_MR = "'Noto Sans Devanagari', sans-serif";
const SERIF_MR = "'Noto Serif Devanagari', serif";
/** English mode: Latin in DM Sans; the job title and his words inside stay Devanagari, so Noto carries those glyphs. */
const SANS_EN = "'DM Sans', 'Noto Sans Devanagari', sans-serif";

const BTN = 'flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-3 text-[16px] font-extrabold active:scale-[0.99] disabled:opacity-60';

export interface OperationSuggestionCardProps {
    suggestion: OperationSuggestion;
    /** His answer. "हो" resolves whether it was saved: not saved, the card says so and stays (he can press again). */
    onAnswer: (answer: SuggestionAnswer) => Promise<boolean> | void;
}

export const OperationSuggestionCard: React.FC<OperationSuggestionCardProps> = ({ suggestion: s, onAnswer }) => {
    const language = useOptionalLanguage()?.language;
    const en = language === 'en';
    const copy = resultCopy(language);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const yes = () => {
        if (saving) return;
        setSaving(true);
        setFailed(false);
        void Promise.resolve(onAnswer('yes'))
            .then(saved => { if (saved === false) setFailed(true); })
            .catch((error: unknown) => {
                // Never silent: what failed is kept in the log, he is told, and he can press again.
                console.error('OperationSuggestionCard: the suggested job could not be saved', error);
                setFailed(true);
            })
            .finally(() => setSaving(false));
    };
    return (
        <section className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950" style={{ fontFamily: en ? SANS_EN : SANS_MR }}
            data-testid={`vr2-op-ask-${s.segmentId}`} aria-busy={saving || undefined}>
            <h3 className="m-0 text-[18px] font-extrabold leading-snug" style={{ fontFamily: en ? SANS_EN : SERIF_MR }} data-testid="vr2-op-title">
                {s.suggested ? copy.opSuggestAsk(s.suggested) : copy.opSuggestNone(s.heard)}
            </h3>
            {s.suggested && (
                <p className="m-0 mt-2 rounded-xl border border-amber-200 bg-white px-3 py-2 text-[16px] font-bold leading-snug text-stone-900"
                    style={{ fontFamily: SANS_MR }} data-testid="vr2-op-heard">“{s.heard}”</p>
            )}
            <div className="mt-3 flex flex-col gap-2">
                {s.suggested && (
                    <button type="button" onClick={yes} disabled={saving} data-testid="vr2-op-yes" className={`${BTN} w-full bg-[#0F6B3A] text-white`}>
                        {copy.opSuggestYes}
                    </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => { void onAnswer('other'); }} disabled={saving} data-testid="vr2-op-other"
                        className={`${BTN} border-2 border-[#E7E5E4] bg-white text-[#292524]`}>
                        <LineGlyph name="pen" size={16} className="flex-none" />{copy.opSuggestOther}
                    </button>
                    <button type="button" onClick={() => { void onAnswer('again'); }} disabled={saving} data-testid="vr2-op-again"
                        className={`${BTN} border-2 border-[#E7E5E4] bg-white text-[#292524]`}>
                        <MicGlyph size={16} />{copy.opSuggestAgain}
                    </button>
                </div>
            </div>
            {failed && (
                <p className="m-0 mt-2 text-[14px] font-bold text-red-800" role="status" data-testid="vr2-op-failed">{copy.answerFailed}</p>
            )}
        </section>
    );
};

export default OperationSuggestionCard;
