/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half) + the approved schedule drawing (the spoken-plan card, 23 Nov) -
 * what the plan form adds to its rows once a recording named a place, a person or a number: the line under a row that quotes him, and the
 * row "किती माणसं". Display only; `PlanForm` decides what is shown.
 */
import React from 'react';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import type { PlanRowMark } from '../planHeard';
import type { PlannedWorkWords } from '../plannedWorkWords';
import { PlanRow } from './PlanChip';

/** One plain line under a row's question: his own words, or that the place was not said. */
export const PlanSaidLine: React.FC<{ testId: string; children: React.ReactNode }> = ({ testId, children }) => (
    <p className="m-0 mb-1.5 text-[13px] font-bold leading-snug text-stone-700" data-testid={testId}>{children}</p>
);

/** Digits typed in either script, kept as plain digits, no longer than the server takes. */
const plainDigits = (typed: string, most: number): string =>
    typed.replace(/[०-९]/g, ch => String(ch.charCodeAt(0) - 0x0966)).replace(/[^0-9]/g, '').slice(0, most);

/** "किती माणसं": drawn only when a recording held a number. He may change it or empty it; it is never asked for and never refuses a save. */
export const PlanCountRow: React.FC<{
    value: string;
    onChange: (next: string) => void;
    maxDigits: number;
    mark: PlanRowMark | null;
    markWords: Record<PlanRowMark, string>;
    language: string | null | undefined;
    words: PlannedWorkWords;
    /** "फक्त आठवण" is chosen: the server keeps a number only with a person, and the row says so. */
    notKept: boolean;
}> = ({ value, onChange, maxDigits, mark, markWords, language, words, notKept }) => (
    <PlanRow name="count" question={words.countRow} mark={mark} markWords={markWords}>
        <input id="plan-headcount" inputMode="numeric" aria-label={words.countRow} value={digitsFor(value, language)}
            onChange={e => onChange(plainDigits(e.target.value, maxDigits))} data-testid="plan-headcount"
            className="min-h-[48px] w-full rounded-2xl border-2 border-stone-300 bg-white px-3 text-[18px] font-bold text-stone-900 outline-none focus:border-[#1448E6]" />
        {notKept && <p className="m-0 mt-1 text-[12px] font-semibold text-amber-900" data-testid="plan-count-not-kept">{words.countNotKept}</p>}
    </PlanRow>
);
