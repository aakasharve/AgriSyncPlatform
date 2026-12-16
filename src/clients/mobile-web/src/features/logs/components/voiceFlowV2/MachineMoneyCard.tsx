/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-226; R15 sheet A1 r15-pic-machine; rule D-206) -
 * machine money on the saved screen, as drawn:
 *   - the rate list has the machine: "तुम्ही सांगितलं" + his words, "दरपत्रकात" + "<machine> · ₹<rate> <per>", "हे ₹1000 <machine>च्या
 *     कामाचे का?", हो, कामाचे / नाही, दुसरं कशाचे, and "नंतर सांगतो". "नाही" asks what it was for (without भाडं: he said it was not
 *     for the work);
 *   - no rate: "हे ₹1000 कशासाठी गेले?" with डिझेल / भाडं / चालकाची मजुरी / दुसरं, and "नंतर सांगतो".
 * His amount is shown as he said it and never changes. The rate is only SHOWN (D-206): nothing here makes money from it.
 * `NoMoneyCard`: tractor work with no money said - the driver's wage and the diesel, each box EMPTY until he types (P4). What he types
 * is tied to the machine line, which stops the rate-list estimate for that machine (`recordEstimate.saysThisMachinesMoney`): never twice.
 * `MachineMoneyAsk` reads his farm's machines and rate list (the estimate's own reads) for the rate; the cards are presentational.
 */
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { digitsFor } from '../../../../shared/utils/marathiDigits';
import type { FarmRateBasis } from '../../../finance/farmRates/farmRateSchema';
import { estimateMachinesOf, matchFarmMachine } from '../../../finance/machineRates/machineEstimate';
import { machineRateLine, rateInEffect } from '../../../finance/machineRates/machineRateModel';
import { useMachineRates } from '../../../finance/machineRates/useMachineRates';
import { useFarmSetup } from '../../../profile/farmSetup/useFarmSetup';
import type { MachineMoneyQuestion, MoneyPurpose, NoMoneyAnswer, NoMoneyQuestion } from '../voiceResult/machineMoneyQuestion';
import { askCardWords } from './askCardWords';
import { AskButton, AskCard, AskChips, AskFact, AskFailed, AskLink, AskNumberBox, AskQuestion, AskSaid, typedWhole, useAskSave } from './AskCard';

/** The farm's rate for the machine on the record's day, as the rate list holds it. */
export interface MachineRateShown { machineName: string; amount: number; basis: FarmRateBasis }

export type MachineMoneyReply = { kind: 'purpose'; purpose: MoneyPurpose } | { kind: 'other' } | { kind: 'later' };
export type NoMoneyReply = { kind: 'amounts'; answer: NoMoneyAnswer } | { kind: 'later' };

const rupees = (n: number, language: string | undefined): string => `₹${digitsFor(n, language)}`;

export const MachineMoneyCard: React.FC<{
    question: MachineMoneyQuestion;
    rate: MachineRateShown | null;
    onAnswer: (reply: MachineMoneyReply) => Promise<boolean> | void;
}> = ({ question: q, rate, onAnswer }) => {
    const language = useOptionalLanguage()?.language;
    const W = askCardWords(language);
    const [notForWork, setNotForWork] = useState(false);
    const { saving, failed, run } = useAskSave('MachineMoneyCard');
    const id = 'vr2-ask-money';
    const amount = rupees(q.amount, language);
    const confirming = !!rate && !notForWork;
    const chips = [
        { key: 'fuel', label: W.paidFor.fuel },
        ...(notForWork ? [] : [{ key: 'rent', label: W.paidFor.rent }]),
        { key: 'driver', label: W.paidFor.driver },
        { key: 'other', label: W.paidFor.other },
    ];
    const pick = (key: string) => {
        if (key === 'other') { void onAnswer({ kind: 'other' }); return; }
        run(() => onAnswer({ kind: 'purpose', purpose: key as MoneyPurpose }));
    };
    return (
        <AskCard testId={`vr2-ask-${q.key}`} busy={saving}>
            <AskSaid label={W.youSaid} labelTestId={`${id}-label`} words={q.heard} testId={`${id}-heard`} />
            {confirming && rate && (
                <AskFact label={W.inRateList} testId={`${id}-rate`} value={W.rateLine(rate.machineName, rupees(rate.amount, language), rate.basis)} />
            )}
            <AskQuestion testId={`${id}-q`}>{confirming ? W.forTheWork(amount, q.machineName) : W.whatFor(amount)}</AskQuestion>
            {confirming ? (
                <>
                    <AskButton primary testId={`${id}-yes`} disabled={saving} onClick={() => run(() => onAnswer({ kind: 'purpose', purpose: 'rent' }))}>{W.yesWork}</AskButton>
                    <AskButton testId={`${id}-no`} disabled={saving} onClick={() => setNotForWork(true)}>{W.noOther}</AskButton>
                </>
            ) : (
                <AskChips chips={chips} onPick={pick} disabled={saving} testId={`${id}-for`} />
            )}
            <AskLink testId={`${id}-later`} disabled={saving} onClick={() => { void onAnswer({ kind: 'later' }); }}>{W.later}</AskLink>
            <AskFailed show={failed} testId={`${id}-failed`} />
        </AskCard>
    );
};

export const NoMoneyCard: React.FC<{ question: NoMoneyQuestion; onAnswer: (reply: NoMoneyReply) => Promise<boolean> | void }> = ({ question: q, onAnswer }) => {
    const W = askCardWords(useOptionalLanguage()?.language);
    const [driver, setDriver] = useState('');
    const [diesel, setDiesel] = useState('');
    const { saving, failed, run } = useAskSave('NoMoneyCard');
    const id = 'vr2-ask-nomoney';
    const answer: NoMoneyAnswer = { driver: typedWhole(driver), diesel: typedWhole(diesel) };
    const any = answer.driver !== null || answer.diesel !== null;
    return (
        <AskCard testId={`vr2-ask-${q.key}`} busy={saving}>
            <AskQuestion testId={`${id}-q`}>{W.noMoneyAsk(q.machineName)}</AskQuestion>
            <AskNumberBox value={driver} onChange={setDriver} label={W.driverWage} testId={`${id}-driver`} disabled={saving} />
            <AskNumberBox value={diesel} onChange={setDiesel} label={W.diesel} testId={`${id}-diesel`} disabled={saving} />
            <p className="m-0 text-[13px] font-bold leading-snug text-amber-900" data-testid={`${id}-note`}>{W.emptyStaysEmpty}</p>
            <AskButton primary testId={`${id}-ok`} disabled={saving || !any} onClick={() => run(() => onAnswer({ kind: 'amounts', answer }))}>{W.ok}</AskButton>
            <AskLink testId={`${id}-later`} disabled={saving} onClick={() => { void onAnswer({ kind: 'later' }); }}>{W.later}</AskLink>
            <AskFailed show={failed} testId={`${id}-failed`} />
        </AskCard>
    );
};

/** The farm's rate for the machine a line means on that day, or null (no farm machine, several, no rate in effect, or rates not read). */
export function useMachineRate(farmId: string | null, line: MachineMoneyQuestion['machineLine'], dateKey: string): { ready: boolean; rate: MachineRateShown | null } {
    const setup = useFarmSetup(farmId);
    const rates = useMachineRates(setup?.received ? farmId : null);
    if (farmId && (setup === null || rates.loading)) return { ready: false, rate: null };
    const match = matchFarmMachine(line, estimateMachinesOf(setup));
    if (match.kind !== 'one' || rates.readsRates === false) return { ready: true, rate: null };
    const row = rateInEffect(machineRateLine(rates.rows, match.machine.id), dateKey);
    return { ready: true, rate: row ? { machineName: match.machine.name, amount: row.amount, basis: row.basis } : null };
}

/** The money card with the farm's rate when it has one; nothing while the setup and the rates are still being read. */
export const MachineMoneyAsk: React.FC<{ farmId: string | null; question: MachineMoneyQuestion; onAnswer: (reply: MachineMoneyReply) => Promise<boolean> | void }> = (
    { farmId, question, onAnswer },
) => {
    const { ready, rate } = useMachineRate(farmId, question.machineLine, question.dateKey);
    if (!ready) return null;
    return <MachineMoneyCard key={rate ? 'rated' : 'open'} question={question} rate={rate} onAnswer={onAnswer} />;
};
