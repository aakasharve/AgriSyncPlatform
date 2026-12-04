/**
 * spec: plr-d10 lane G-MONEY - the one bottom sheet the money questions open in, in the money pages' own look. New
 * screen element (PROPOSED, not drawn before). Hardware back closes it.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { Tap } from '../../../shared/components/ui/placeUi';
import { QUESTION_WORDS, fontFor, type QLang } from './questionWords';

export const QuestionSheet: React.FC<{ testId: string; lang: QLang; title: string; onClose: () => void; children: React.ReactNode }> = ({
    testId, lang, title, onClose, children,
}) => {
    useBackDismiss(true, onClose);
    // On the body: a sheet opened from inside a blurred card or a sliding page still covers the whole screen.
    return createPortal(
        <div className="fixed inset-0 z-[130] flex items-end justify-center bg-black/50" style={{ fontFamily: fontFor(lang) }}
            data-testid={testId} lang={lang} role="dialog" aria-modal="true" aria-label={title}>
            <div className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl bg-stone-50 p-4">
                <div className="flex items-center justify-between gap-3">
                    <h2 className="m-0 min-w-0 text-[18px] font-extrabold leading-tight text-stone-900">{title}</h2>
                    <Tap onClick={onClose} aria-label={QUESTION_WORDS[lang].close} data-testid="question-close"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-stone-700 ring-1 ring-stone-200">
                        <X size={20} aria-hidden="true" />
                    </Tap>
                </div>
                {children}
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
