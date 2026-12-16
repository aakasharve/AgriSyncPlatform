/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-226; R15 sheet A1 r15-pic-machine; rule D-206)
 * - machine money on the saved screen. Pure.
 *
 * 1. Money he said for a machine ("ट्रॅक्टरचे ₹1000 गेले": an expense line in the same words as the machine line, `machineMoneyLines`)
 *    whose purpose he did not say (no डिझेल / भाडं / चालक word, no category yet) is asked about:
 *      - when the farm's rate list has that machine (a rate in effect on the record's day), "हे ₹1000 ट्रॅक्टरच्या कामाचे का?" with
 *        the rate shown (D-206: a rate may be SHOWN; nothing here makes money from it);
 *      - else "हे ₹1000 कशासाठी गेले?" with डिझेल / भाडं / चालकाची मजुरी / दुसरं.
 *    His answer only says what the money was for: the line's `category` (Fuel / Machinery / Labour, the words the money book maps), on
 *    the line he said. His amount never changes; no line is added (P7, P4).
 * 2. Tractor work with no money said at all (no rent or fuel on the line, no money line of it, no machine money anywhere in the record,
 *    none confirmed from the rate list) asks the driver's wage and the diesel. Each box starts empty; only a number HE types becomes a
 *    line (`category` Labour "चालकाची मजुरी" / Fuel "डिझेल", `provenance: 'confirmed'`), tied to the machine line by `machineLineId`
 *    so the screen shows it with the machine and no rate-list estimate is offered over it (never counted twice). Asked only for a talk of
 *    ONE record: on several plot records a new amount would be counted once per plot (P4).
 * Neither is asked on a record whose money this seat does not see (the caller's gate) or whose amounts were withheld from this copy.
 */
import type { ActivityExpenseEvent, DailyLog, MachineryEvent } from '../../../../types';
import { statesMachineMoney } from '../../../finance/machineRates/machineEstimate';
import { machineLineIdOf, machineMoneyLines, saidMoneyPurpose, type MachineMoneyPurpose } from './machineMoney';
import { machineNameOf } from './resultModel';

export type MoneyPurpose = MachineMoneyPurpose;

/** The money book's category word for each purpose (`mapActivityExpenseCategory` / `RecordMoneyLines.ExpenseCategoryOf`). */
export const PURPOSE_CATEGORY: Readonly<Record<MoneyPurpose, string>> = { fuel: 'Fuel', rent: 'Machinery', driver: 'Labour' };

export interface MachineMoneyQuestion {
    /** Stable for this talk: `money:<the line's id before its plot mark>`. */
    key: string;
    amount: number;
    /** His words for the money. */
    heard: string;
    /** The machine as the screen names it ("ट्रॅक्टर"). */
    machineName: string;
    /** His machine line (the rate list is read for the farm machine it means). */
    machineLine: MachineryEvent;
    /** The record's day (the rate in effect THAT day). */
    dateKey: string;
    targets: Array<{ logId: string; expenseIds: string[] }>;
}

export interface NoMoneyQuestion {
    key: string;
    machineName: string;
    machineLine: MachineryEvent;
    dateKey: string;
    logId: string;
}

export interface NoMoneyAnswer { driver: number | null; diesel: number | null }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const baseIdOf = (id: string): string => (id.includes('::') ? id.slice(0, id.indexOf('::')) : id);
const dayOf = (log: DailyLog): string => (/^\d{4}-\d{2}-\d{2}/.test(log.date ?? '') ? log.date.slice(0, 10) : '');
const priced = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const withheld = (log: DailyLog): boolean => log.amountsWithheld === true || log.wordsWithheldForMoney === true;

export function machineMoneyQuestionsOf(logs: readonly DailyLog[], language: string | null | undefined): MachineMoneyQuestion[] {
    const byKey = new Map<string, MachineMoneyQuestion>();
    for (const log of logs) {
        if (log.deletion || withheld(log)) continue;
        const expenses = log.activityExpenses ?? [];
        for (const [i, at] of machineMoneyLines(log)) {
            const e = expenses[i];
            const m = (log.machinery ?? [])[at];
            if (!e?.id || !m || !priced(e.totalAmount) || saidMoneyPurpose(e) !== null) continue;
            const key = `money:${baseIdOf(e.id)}`;
            const known = byKey.get(key);
            if (known) {
                const target = known.targets.find(t => t.logId === log.id);
                if (target) target.expenseIds.push(e.id); else known.targets.push({ logId: log.id, expenseIds: [e.id] });
                continue;
            }
            byKey.set(key, {
                key, amount: e.totalAmount, heard: text((e as { sourceText?: unknown }).sourceText) || text(e.reason),
                machineName: machineNameOf(m, language === 'en' ? 'en' : 'mr'), machineLine: m, dateKey: dayOf(log),
                targets: [{ logId: log.id, expenseIds: [e.id] }],
            });
        }
    }
    return [...byKey.values()];
}

/** His answer on ONE record: the purpose on each line he said (amount, words and id untouched); `{}` when each already says it. */
export function moneyPurposeUpdates(log: DailyLog, expenseIds: readonly string[], purpose: MoneyPurpose): Partial<DailyLog> {
    const category = PURPOSE_CATEGORY[purpose];
    let changed = false;
    const next = (log.activityExpenses ?? []).map(e => {
        if (!expenseIds.includes(e.id) || e.category === category) return e;
        changed = true;
        return { ...e, category };
    });
    return changed ? { activityExpenses: next } : {};
}

/** A tractor line (or a tractor-drawn tool: the server writes `type: tractor` for it). */
const isTractorWork = (m: MachineryEvent): boolean => m.type === 'tractor';

/** The record already holds machine money somewhere: a rent / fuel / driver line, or a line tied to a machine. */
const holdsMachineMoney = (log: DailyLog): boolean => (log.activityExpenses ?? []).some(e =>
    priced(e.totalAmount) && (saidMoneyPurpose(e) !== null || !!e.rateConfirmed || !!machineLineIdOf(e)));

export function noMoneyQuestionsOf(logs: readonly DailyLog[], language: string | null | undefined): NoMoneyQuestion[] {
    if (logs.length !== 1) return [];
    const [log] = logs;
    if (log.deletion || withheld(log) || holdsMachineMoney(log)) return [];
    const paid = new Set(machineMoneyLines(log).values());
    return (log.machinery ?? []).flatMap((m, at): NoMoneyQuestion[] => (m.id && isTractorWork(m) && !statesMachineMoney(m) && !paid.has(at)
        ? [{ key: `nomoney:${baseIdOf(m.id)}`, machineName: machineNameOf(m, language === 'en' ? 'en' : 'mr'), machineLine: m, dateKey: dayOf(log), logId: log.id }]
        : []));
}

/** The words written on a typed line: the record's own words, always Marathi (as `lineReasonWithin` writes a confirmed line's). */
const DRIVER_REASON = 'चालकाची मजुरी'; // PROPOSED (Marathi) - the D-226 chip word
const DIESEL_REASON = 'डिझेल'; // PROPOSED (Marathi) - the D-226 chip word

/**
 * The lines his typed amounts become; nothing for an empty box. `{}` when he typed none, or when the record already holds money tied to
 * this machine line (a second press after a save never adds his money twice).
 */
export function noMoneyUpdates(log: DailyLog, machineId: string, answer: NoMoneyAnswer, newId: () => string): Partial<DailyLog> {
    if ((log.activityExpenses ?? []).some(e => machineLineIdOf(e) === machineId)) return {};
    const line = (category: string, reason: string, amount: number): ActivityExpenseEvent => ({
        id: newId(), category, reason, totalAmount: amount, provenance: 'confirmed', items: [], machineLineId: machineId,
    } as unknown as ActivityExpenseEvent);
    const added = [
        ...(priced(answer.driver) ? [line(PURPOSE_CATEGORY.driver, DRIVER_REASON, answer.driver)] : []),
        ...(priced(answer.diesel) ? [line(PURPOSE_CATEGORY.fuel, DIESEL_REASON, answer.diesel)] : []),
    ];
    return added.length > 0 ? { activityExpenses: [...(log.activityExpenses ?? []), ...added] } : {};
}
