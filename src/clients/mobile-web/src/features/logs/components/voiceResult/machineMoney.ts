/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R15, founder PC test 16 Dec 2026, job 1c22ea63)
 *
 * Which of a log's money lines paid for one of its machines. His rule (16 Dec): "the expense that is related with the machineries
 * should go into that [the machine]", and खर्च shows the rest as इतर खर्च. Pure; nothing is added up or changed (P4): a line keeps
 * its own amount and is only SHOWN with the machine it paid for.
 *
 * A money line is a machine's when its words and the machine line's words are the same, one holding the other ("Tractor-चे भाडं
 * ₹1000 गेले" on both): the rule the rate estimate already uses (`recordEstimate.saysThisMachinesMoney`). A line confirmed from the
 * rate list is left alone: it is already named for its machine (`confirmedLineLabel`).
 */
import type { DailyLog } from '../../../../types';

type Expense = NonNullable<DailyLog['activityExpenses']>[number];
type Machine = NonNullable<DailyLog['machinery']>[number];

const wordsOf = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const stated = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** expense line index → the index of the machine it paid for. */
export function machineMoneyLines(log: Pick<DailyLog, 'activityExpenses' | 'machinery'>): Map<number, number> {
    const out = new Map<number, number>();
    const machines = (log.machinery ?? []).map(m => wordsOf((m as { sourceText?: unknown }).sourceText));
    (log.activityExpenses ?? []).forEach((e, i) => {
        if (e.rateConfirmed || !stated(e.totalAmount)) return;
        const words = wordsOf((e as { sourceText?: unknown }).sourceText);
        if (!words) return;
        const at = machines.findIndex(m => m.length > 0 && (m.includes(words) || words.includes(m)));
        if (at >= 0) out.set(i, at);
    });
    return out;
}

const FUEL = /डिझेल|डीझेल|पेट्रोल|इंधन|diesel|petrol|fuel/i;
const RENT = /भाड|rent|hire/i;

/** What the money was for, from his own words (fuel first: it is the narrower word), then the machine row's ownership. */
export function machineMoneyKind(e: Expense, m: Machine | undefined): 'fuel' | 'rent' | null {
    const words = `${wordsOf((e as { sourceText?: unknown }).sourceText)} ${wordsOf(e.reason)}`;
    if (FUEL.test(words)) return 'fuel';
    if (RENT.test(words) || m?.ownership === 'rented') return 'rent';
    return null;
}
