// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the small pieces every FIS deck card is made of, built on the app's shared placeUi
// components (D-211a): a source Tag is a Chip, Tiles are Tap buttons in ChoiceChips style, the thinking card sits in a GlassCard. Words come from
// fisWords (shared) and deckWords (this kit). No emoji, no "AI" wording.
import React from 'react';
import { Check } from 'lucide-react';
import { Chip, GlassCard, SANS, Tap, type Tone } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { FIS_WORDS, type FisSharedWords } from '../fisWords';
import { prefersReducedMotion } from './confetti';
import { deckWords } from './deckWords';
import './fisDeck.css';

export type TagKind = keyof FisSharedWords['tags'];

const TAG_TONE: Record<TagKind, Tone> = {
    said: 'green',
    sathi: 'blue',
    unknown: 'stone',
    measured: 'amber',
    seen: 'stone',
    auto: 'violet',
    typed: 'stone',
    workLog: 'blue',
};

function useLang() {
    return useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
}

/** A source tag (तुम्ही सांगितलं / साथीने मांडलं / ...). `children` replaces the word only where a card needs its own (e.g. an outcome). */
export const Tag: React.FC<{ kind: TagKind; children?: React.ReactNode }> = ({ kind, children }) => {
    const lang = useLang();
    return <Chip tone={TAG_TONE[kind]}>{children ?? FIS_WORDS[lang].tags[kind]}</Chip>;
};

export type TileOption = string | { key: string; label: string };
const keyOf = (o: TileOption) => (typeof o === 'string' ? o : o.key);
const labelOf = (o: TileOption) => (typeof o === 'string' ? o : o.label);

/** Big answer tiles (the approved qbig, sized for choices). The picked one is green and pops. */
export const Tiles: React.FC<{ options: readonly TileOption[]; selected?: string | null; onPick: (key: string) => void; cols?: 1 | 2 | 3; small?: boolean; testId?: string; disabled?: boolean }> = ({
    options, selected, onPick, cols, small, testId = 'fis-tiles', disabled,
}) => {
    const c = cols ?? (options.length === 1 ? 1 : 2);
    const grid = c === 1 ? 'grid-cols-1' : c === 3 ? 'grid-cols-3' : 'grid-cols-2';
    return (
        <div className={`grid gap-2.5 ${grid}`} data-testid={testId}>
            {options.map(o => {
                const k = keyOf(o);
                const on = selected === k;
                return (
                    <Tap key={k} onClick={() => onPick(k)} aria-pressed={on} disabled={disabled} data-testid={`${testId}-${k}`}
                        className={`${small ? 'min-h-[52px] rounded-2xl text-[14.5px]' : 'min-h-[68px] rounded-3xl text-[17px]'} flex items-center justify-center px-2 text-center font-black leading-snug disabled:opacity-50 ${
                            on ? 'fis-pop bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-[0_14px_28px_-14px_rgba(4,120,87,0.9)]'
                                : 'border-2 border-stone-300 bg-white text-stone-700'}`}>
                        {labelOf(o)}
                    </Tap>
                );
            })}
        </div>
    );
};

/** An answer stamped onto the card. `fresh` plays the stamp-in once. */
export const Stamp: React.FC<{ label: React.ReactNode; text: React.ReactNode; tag?: React.ReactNode; fresh?: boolean; testId?: string }> = ({ label, text, tag, fresh, testId = 'fis-stamp' }) => (
    <div data-testid={testId} className={`flex flex-col gap-1 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-3.5 py-3 ${fresh ? 'fis-stampin' : ''}`}>
        <small className="flex items-center gap-1.5 text-[12px] font-black text-emerald-800">{label}{tag}</small>
        <b className="text-[19px] font-extrabold leading-snug text-stone-900">{text}</b>
    </div>
);

/** Sathi's round face ("सा"). */
export const SathiFace: React.FC<{ big?: boolean }> = ({ big }) => {
    const w = deckWords(useLang());
    const size = big ? 56 : 40;
    return (
        <div aria-hidden="true" className={`fis-face grid shrink-0 place-items-center font-black ${big ? 'big text-[20px]' : 'text-[15px]'}`} style={{ width: size, height: size }}>
            {w.sathiInitial}
        </div>
    );
};

/** Numbered steps that slide in one by one when the card is on screen. `still` shows them at once (a page, not a deck). */
export const Steps: React.FC<{ items: readonly React.ReactNode[]; still?: boolean; testId?: string }> = ({ items, still, testId = 'fis-steps' }) => (
    <ol className={`m-0 list-none p-0 ${still ? 'fis-steps-static' : 'fis-steps'}`} data-testid={testId}>
        {items.map((t, i) => (
            <li key={i} className="flex items-start gap-3 border-t border-stone-100 py-2.5 text-[17px] leading-normal first:border-t-0">
                <span className="mt-px grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-900 text-[15px] font-black text-white">{i + 1}</span>
                <span className="min-w-0 flex-1">{t}</span>
            </li>
        ))}
    </ol>
);

/** "श्रम साथी समजून घेत आहे" with its steps ticking one by one (`done` of them finished). */
export const ThinkCard: React.FC<{ steps: readonly string[]; done: number; title?: string; testId?: string }> = ({ steps, done, title, testId = 'fis-think' }) => {
    const w = deckWords(useLang());
    return (
        <GlassCard testId={testId} className="flex w-full flex-col items-center gap-3 text-center">
            <SathiFace big />
            <h2 className="m-0 text-[27px] font-black leading-tight text-stone-900" style={{ fontFamily: SANS }}>{title ?? w.thinkTitle}</h2>
            <div className="fis-tk mx-auto flex w-full max-w-[280px] flex-col gap-2.5 text-left" role="status" aria-live="polite">
                {steps.map((s, i) => {
                    const ok = i < done;
                    return (
                        <div key={s} className={`flex items-center gap-2.5 text-[17px] font-extrabold ${ok ? 'ok' : ''}`}>
                            <i className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full border-[2.5px] ${ok ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-stone-300'}`}>
                                {ok && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                            </i>
                            {s}
                        </div>
                    );
                })}
            </div>
        </GlassCard>
    );
};

/** The soft burst behind a landed answer, as a React node (for a card that re-renders). Nothing under reduced motion. */
export const Burst: React.FC<{ show: boolean }> = ({ show }) => {
    if (!show || prefersReducedMotion()) return null;
    return <div className="fis-burst" aria-hidden="true"><i /></div>;
};
