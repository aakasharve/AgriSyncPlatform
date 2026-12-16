/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-227; R15 sheet A2 r15-pic-tanks) - "किती टाक्या
 * मारल्या?" after a spray note with no tank count, as drawn: "फवारणी · <place>", the question, "तुमचा <machine>: <n> लिटरची टाकी
 * (सेट-अप केंद्र)", − [ ] +, ठीक, and the links "किंवा पाणी लिटरमध्ये सांगा" / "आठवत नाही". With no tank size in his setup it asks
 * the litres of water instead. Every box starts EMPTY and "ठीक" waits for a number he gives (never a guess, never a 0, P4).
 *
 * `SprayTankAsk` reads his farm's machines (`useFarmSetup`, the server's set on this phone) for the tank; the card is presentational.
 */
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { DailyLog } from '../../../../types';
import { useFarmSetup } from '../../../profile/farmSetup/useFarmSetup';
import { sprayTankOf, type SprayTank, type SprayTankAnswer, type SprayTankQuestion } from '../voiceResult/sprayTankQuestion';
import { askCardWords } from './askCardWords';
import { AskButton, AskCard, AskFact, AskFailed, AskLink, AskNumberBox, AskQuestion, typedWhole, useAskSave } from './AskCard';

/** His answer: a count or litres (saved), or "आठवत नाही" (nothing is written). */
export type SprayTankReply = SprayTankAnswer | { kind: 'dontRemember' };

export interface SprayTankCardProps {
    question: SprayTankQuestion;
    /** His tank from the setup; null = none can be told: the litres are asked. */
    tank: SprayTank | null;
    /** Where the spray was (the screen's own place words). */
    place: string;
    onAnswer: (reply: SprayTankReply) => Promise<boolean> | void;
}

const STEP = 'flex h-[48px] w-[48px] items-center justify-center rounded-xl border-2 border-[#CFE3D6] bg-white text-[22px] font-extrabold text-stone-800 active:scale-95 disabled:opacity-60';

export const SprayTankCard: React.FC<SprayTankCardProps> = ({ question: q, tank, place, onAnswer }) => {
    const language = useOptionalLanguage()?.language;
    const W = askCardWords(language);
    const [mode, setMode] = useState<'tanks' | 'litres'>(tank ? 'tanks' : 'litres');
    const [count, setCount] = useState('');
    const [litres, setLitres] = useState('');
    const { saving, failed, run } = useAskSave('SprayTankCard');
    const id = 'vr2-ask-tanks';
    const n = typedWhole(count);
    const l = typedWhole(litres);
    const step = (by: 1 | -1) => {
        const next = (n ?? 0) + by;
        setCount(next > 0 ? String(next) : '');
    };
    const ok = () => {
        if (mode === 'tanks' && tank && n !== null) run(() => onAnswer({ kind: 'tanks', count: n, litres: tank.litres }));
        else if (mode === 'litres' && l !== null) run(() => onAnswer({ kind: 'litres', litres: l }));
    };
    return (
        <AskCard testId={`vr2-ask-${q.key}`} busy={saving}>
            <AskFact value={W.sprayHead(place)} testId={`${id}-head`} />
            <AskQuestion testId={`${id}-q`}>{mode === 'tanks' ? W.howManyTanks : W.howManyLitres}</AskQuestion>
            {mode === 'tanks' && tank ? (
                <>
                    <p className="m-0 text-[14px] font-bold leading-snug text-amber-900" data-testid={`${id}-tank`}>
                        {W.yourTank(tank.machineName, digitsFor(tank.litres, language))}
                    </p>
                    <div className="flex items-center justify-center gap-2.5">
                        <button type="button" className={STEP} onClick={() => step(-1)} disabled={saving || n === null} data-testid={`${id}-minus`} aria-label="−">−</button>
                        <input type="text" inputMode="numeric" value={count} placeholder="?" disabled={saving} data-testid={`${id}-count`} aria-label={W.howManyTanks}
                            onChange={e => setCount(e.target.value.replace(/[^0-9०-९]/g, '').slice(0, 3))}
                            className="h-[48px] w-[72px] rounded-xl border-2 border-dashed border-[#CFE3D6] bg-white text-center text-[22px] font-extrabold text-stone-900 placeholder:text-stone-400"
                            style={{ fontFamily: "'DM Sans', sans-serif" }} />
                        <button type="button" className={STEP} onClick={() => step(1)} disabled={saving} data-testid={`${id}-plus`} aria-label="+">+</button>
                    </div>
                </>
            ) : (
                <AskNumberBox value={litres} onChange={setLitres} label={W.litres} testId={`${id}-litres`} disabled={saving} />
            )}
            <AskButton primary testId={`${id}-ok`} disabled={saving || (mode === 'tanks' ? n === null : l === null)} onClick={ok}>{W.ok}</AskButton>
            {mode === 'tanks' && tank && (
                <AskLink testId={`${id}-or-litres`} disabled={saving} onClick={() => setMode('litres')}>{W.orLitres}</AskLink>
            )}
            <AskLink testId={`${id}-dont`} disabled={saving} onClick={() => { void onAnswer({ kind: 'dontRemember' }); }}>{W.dontRemember}</AskLink>
            <AskFailed show={failed} testId={`${id}-failed`} />
        </AskCard>
    );
};

export interface SprayTankAskProps extends Omit<SprayTankCardProps, 'tank'> {
    farmId: string | null;
    /** The records of the talk (the machine they name picks the tank). */
    logs: readonly DailyLog[];
}

/** The card with his tank from the setup; nothing while the setup is still being read (no tank-or-litres flicker). */
export const SprayTankAsk: React.FC<SprayTankAskProps> = ({ farmId, logs, ...card }) => {
    const setup = useFarmSetup(farmId);
    if (farmId && setup === null) return null;
    const tank = sprayTankOf(logs, (setup?.machines ?? []).map(m => m.item));
    return <SprayTankCard key={tank ? 'tank' : 'litres'} {...card} tank={tank} />;
};

export default SprayTankAsk;
