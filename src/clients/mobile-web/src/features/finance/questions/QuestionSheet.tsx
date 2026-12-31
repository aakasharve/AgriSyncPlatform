/**
 * spec: plr-d10 lane G-MONEY - the one bottom sheet the money questions open in, in the money pages' own look. New
 * screen element (PROPOSED, not drawn before). Hardware back closes it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { Tap } from '../../../shared/components/ui/placeUi';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import { QUESTION_WORDS, fontFor, type QLang } from './questionWords';

export const QuestionSheet: React.FC<{ testId: string; lang: QLang; title: string; onClose: () => void; children: React.ReactNode }> = ({
    testId, lang, title, onClose, children,
}) => {
    useBackDismiss(true, onClose);
    // On the body: a sheet opened from inside a blurred card or a sliding page still covers the whole screen.
    return createPortal(
        <div className="fixed inset-0 z-[130] flex items-end justify-center bg-black/50" style={{ fontFamily: fontFor(lang) }}
            data-testid={testId} lang={lang} role="dialog" aria-modal="true" aria-label={title}>
            <div className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl bg-stone-50 p-4 pt-0">
                {/* r18 W10.2 (titles page A4): the name in the middle of the band under the grab handle; the × goes, the strip at the bottom closes. */}
                <div className="-mx-4"><TitleBand variant="sheet" title={title} testId="question-title" /></div>
                {children}
                <BackStrip onBack={onClose} aboveTabs={false} testId="question-close" label={QUESTION_WORDS[lang].back} language={lang} />
            </div>
        </div>,
        document.body,
    );
};

/** A small filled button of a row (one next step). */
export const RowButton: React.FC<{ onClick: () => void; testId: string; children: React.ReactNode }> = ({ onClick, testId, children }) => (
    <Tap onClick={onClick} data-testid={testId}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white px-3 text-[13px] font-extrabold text-blue-800 ring-1 ring-blue-300">
        {children}
    </Tap>
);
