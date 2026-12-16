/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3) - the pieces the saved screen's question cards share, in the look
 * of the card already there (`OperationSuggestionCard`, R14 B9: the app's amber question style, his words in a white box, one green
 * button for the likely answer, plain bordered buttons for the others) and the order the R15 drawings put them in: what he said, the
 * fact the question is about, the question, the answers, then the small links. Presentational; the container saves.
 *
 * A tap that saves is never silent: while it saves the buttons wait; when it was not saved the card says so and stays, so he can
 * press again (the B9 rule).
 */
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { resultCopy } from '../voiceResult/resultCopy';

const SANS_MR = "'Noto Sans Devanagari', sans-serif";
const SERIF_MR = "'Noto Serif Devanagari', serif";
/** English mode: Latin in DM Sans; his own words inside stay Devanagari, so Noto carries those glyphs. */
const SANS_EN = "'DM Sans', 'Noto Sans Devanagari', sans-serif";

const BTN = 'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-3 text-[16px] font-extrabold active:scale-[0.99] disabled:opacity-60';

export const useAskFonts = () => {
    const en = useOptionalLanguage()?.language === 'en';
    return { body: en ? SANS_EN : SANS_MR, head: en ? SANS_EN : SERIF_MR };
};

export const AskCard: React.FC<{ testId: string; busy?: boolean; children: React.ReactNode }> = ({ testId, busy, children }) => {
    const fonts = useAskFonts();
    return (
        <section className="flex flex-col gap-2 rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950" style={{ fontFamily: fonts.body }}
            data-testid={testId} aria-busy={busy || undefined}>
            {children}
        </section>
    );
};

/** A small label and his words in the white box ("तुम्ही सांगितलं" / “ट्रॅक्टरचे ₹1000 गेले”). */
export const AskSaid: React.FC<{ label: string; words: string; testId: string; labelTestId?: string }> = ({ label, words, testId, labelTestId }) => (
    <div>
        <p className="m-0 text-[13px] font-bold text-amber-900" data-testid={labelTestId}>{label}</p>
        <p className="m-0 mt-1 rounded-xl border border-amber-200 bg-white px-3 py-2 text-[16px] font-bold leading-snug text-stone-900"
            style={{ fontFamily: SANS_MR }} data-testid={testId}>“{words}”</p>
    </div>
);

/** A fact the question is about: a small label and the value ("दरपत्रकात" / "ट्रॅक्टर · ₹९०० तासाला"). */
export const AskFact: React.FC<{ label?: string; value: React.ReactNode; testId: string }> = ({ label, value, testId }) => (
    <div data-testid={testId}>
        {label && <p className="m-0 text-[13px] font-bold text-amber-900">{label}</p>}
        <p className="m-0 text-[15px] font-extrabold leading-snug text-stone-900">{value}</p>
    </div>
);

export const AskQuestion: React.FC<{ children: React.ReactNode; testId: string }> = ({ children, testId }) => {
    const fonts = useAskFonts();
    return <h3 className="m-0 mt-1 text-[18px] font-extrabold leading-snug" style={{ fontFamily: fonts.head }} data-testid={testId}>{children}</h3>;
};

export const AskButton: React.FC<{ onClick: () => void; disabled?: boolean; primary?: boolean; testId: string; children: React.ReactNode }> = (
    { onClick, disabled, primary, testId, children },
) => (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId}
        className={`${BTN} ${primary ? 'bg-[#0F6B3A] text-white' : 'border-2 border-[#E7E5E4] bg-white text-[#292524]'}`}>
        {children}
    </button>
);

/** The small green links under the answers ("नंतर सांगतो", "आठवत नाही"). */
export const AskLink: React.FC<{ onClick: () => void; disabled?: boolean; testId: string; children: React.ReactNode }> = ({ onClick, disabled, testId, children }) => (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId}
        className="mx-auto min-h-[40px] px-3 text-[15px] font-bold text-[#0F6B3A] underline-offset-2 active:underline disabled:opacity-60">
        {children}
    </button>
);

/** Chip answers, each its own tap ("डिझेल", "भाडं", ...). */
export const AskChips: React.FC<{ chips: ReadonlyArray<{ key: string; label: string }>; onPick: (key: string) => void; disabled?: boolean; testId: string }> = (
    { chips, onPick, disabled, testId },
) => (
    <div className="flex flex-wrap gap-2" data-testid={testId}>
        {chips.map(c => (
            <button key={c.key} type="button" onClick={() => onPick(c.key)} disabled={disabled} data-testid={`${testId}-${c.key}`}
                className="min-h-[48px] rounded-full border-2 border-[#CFE3D6] bg-white px-4 text-[15px] font-extrabold text-[#292524] active:scale-95 disabled:opacity-60">
                {c.label}
            </button>
        ))}
    </div>
);

export const AskFailed: React.FC<{ show: boolean; testId: string }> = ({ show, testId }) => {
    const copy = resultCopy(useOptionalLanguage()?.language);
    return show ? <p className="m-0 text-[14px] font-bold text-red-800" role="status" data-testid={testId}>{copy.answerFailed}</p> : null;
};

/**
 * One saving tap at a time: `run` waits for the container's answer (`false` or a throw = not saved: said, and he may press again).
 * What failed is kept in the log, never only on the screen.
 */
export function useAskSave(name: string) {
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const run = (save: () => Promise<boolean> | boolean | void) => {
        if (saving) return;
        setSaving(true);
        setFailed(false);
        void Promise.resolve()
            .then(save)
            .then(saved => { if (saved === false) setFailed(true); })
            .catch((error: unknown) => {
                console.error(`${name}: the answer could not be saved`, error);
                setFailed(true);
            })
            .finally(() => setSaving(false));
    };
    return { saving, failed, run };
}

/** A whole number box that starts EMPTY and stays empty until he types (never a guessed or default number, P4). */
export const AskNumberBox: React.FC<{ value: string; onChange: (v: string) => void; label: string; testId: string; disabled?: boolean }> = (
    { value, onChange, label, testId, disabled },
) => (
    <label className="flex items-center justify-between gap-2 rounded-xl border-2 border-[#CFE3D6] bg-white px-3 py-1.5">
        <span className="text-[15px] font-bold text-stone-800">{label}</span>
        <input type="text" inputMode="numeric" value={value} disabled={disabled} data-testid={testId} aria-label={label}
            onChange={e => onChange(e.target.value.replace(/[^0-9०-९]/g, '').slice(0, 7))}
            className="w-28 rounded-lg border border-stone-300 px-2 py-1.5 text-right text-[18px] font-extrabold text-stone-900"
            style={{ fontFamily: "'DM Sans', sans-serif" }} placeholder="" />
    </label>
);

const DEVANAGARI_DIGITS = '०१२३४५६७८९';
/** A typed whole number (ASCII or Devanagari digits) above 0, or null (empty, 0 or not a number: nothing is saved). */
export function typedWhole(text: string): number | null {
    const ascii = [...text.trim()].map(ch => { const d = DEVANAGARI_DIGITS.indexOf(ch); return d >= 0 ? String(d) : ch; }).join('');
    if (!/^[0-9]{1,7}$/.test(ascii)) return null;
    const n = Number(ascii);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}
