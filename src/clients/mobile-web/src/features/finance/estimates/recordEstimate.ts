/**
 * S5 stage 1 (D-206, founder 29 Nov) - the rate-list estimate ("दरपत्रकातून अंदाज") of a saved record's machine lines. Phase 2 (P1): derived on
 * read, never stored, never money, never in any total, never written to the record (P7: this reads, it writes nothing). Money counts only
 * after a person with owner authority confirms it (`confirmEstimate.ts`), and then the SERVER makes that money.
 *
 * Every estimate carries where each number came from: the machine line, the rate line and its VERSION in effect on the RECORD's day
 * (`rateInEffect`, never today's), the rate amount, the quantity and its source (`saidHours` = the hours HE said, `plotArea` = the recorded area
 * of the record's plots), and the amount to the paisa. Bases:
 *   - PerHour: rate x the hours he said (`statedHours`); hours not his = the rate with no amount;
 *   - PerAcre: rate x the recorded area of ALL the record's plots ("प्लॉटचं पूर्ण क्षेत्र धरून"); any plot without an area = refused (never a
 *     partial sum); a record whose place is not decided = the rate with no amount;
 *   - PerDay / PerTrip / PerTask: the rate with no amount (the record holds no days, trips or tasks; one is never assumed).
 * One machine row over three plots is ONE estimate of the record (one row, one amount), never one per plot.
 *
 * Nothing is listed (the line's money is somewhere else, or there is nothing behind it) when: the record is deleted, disputed or awaiting
 * correction; the line states rent or fuel (even 0); the record states its own machinery or fuel expense; the record already holds a confirmed
 * line for this machine line (the double-count guard); the line names no farm machine; the machine has no rate in effect that day.
 * Nothing is listed either for a record whose stated money is withheld from this copy (`amountsWithheld` / `wordsWithheldForMoney`).
 * Refused, with words: two possible machines (one of them rated); a same-farm same-day machinery-rent or fuel money entry this record did
 * not make (a bill or a money-book entry); a per-acre rate with a plot lacking its area. Pure: no React, no storage, no clock.
 */
import type { ActivityExpenseEvent, DailyLog, MachineryEvent } from '../../../domain/types/log.types';
import { LogVerificationStatus } from '../../../domain/types/log.types';
import type { LandUnit } from '../../../domain/types/farm.types';
import { isOpenPlaceLog, saidElsewhere } from '../../../domain/logs/openPlace';
import type { FarmRateRow } from '../farmRates/farmRateSchema';
import type { MoneyCategory, MoneyEventDirection } from '../finance.types';
import { moneyDayKey } from '../moneyDay';
import { moneyEntryIdFor } from '../moneyEntryIdentity';
import { recordMoneyLineKeys, recordMoneySourceKey } from '../recordMoneyLines';
import { areaInAcres } from '../../sync/plots/plotArea';
import { machineRateLine, rateInEffect } from '../machineRates/machineRateModel';
import { matchFarmMachine, statedHours, statesMachineMoney, type EstimateMachine } from '../machineRates/machineEstimate';

/** A plot's recorded area as the phone holds it, in his own unit. */
export interface PlotAreaStated { totalArea?: number; unit?: LandUnit }

/** One money entry of the phone's copy of the ledger, as the same-day guard needs it. */
export interface EstimateMoneyEntry { id: string; farmId: string; dateTime: string; category: MoneyCategory; type: MoneyEventDirection }

export interface RecordEstimateInput {
    logs: readonly DailyLog[];
    machines: readonly EstimateMachine[];
    rates: readonly FarmRateRow[];
    /** Plot id -> its recorded area. A plot not here has no recorded area. */
    plotAreas: ReadonlyMap<string, PlotAreaStated>;
    /** The phone's money entries (any farm; only `farmId`'s are read). */
    money: readonly EstimateMoneyEntry[];
    /** The farm the records belong to (the open farm). */
    farmId: string | null;
}

export type EstimateRefusal = 'plotAreaMissing' | 'severalMachines' | 'sameDayMoney';

interface EstimateCommon { key: string; logId: string; dateKey: string; forBucket: 'machinery'; forLineId: string }

export type RecordEstimate =
    /** rate x quantity: `amount` in rupees, to the paisa. */
    | EstimateCommon & { kind: 'estimate'; machine: EstimateMachine; rate: FarmRateRow; amount: number; basis: 'PerHour' | 'PerAcre'; quantity: number; quantityFrom: 'saidHours' | 'plotArea' }
    /** He has a rate for the machine, but the record does not say how much. */
    | EstimateCommon & { kind: 'noQuantity'; machine: EstimateMachine; rate: FarmRateRow }
    /** No amount, and why (said, never a silent blank, P5). */
    | EstimateCommon & { kind: 'refused'; why: EstimateRefusal; machine?: EstimateMachine; rate?: FarmRateRow };

const LEFT_OUT: ReadonlySet<string> = new Set([LogVerificationStatus.DISPUTED, LogVerificationStatus.CORRECTION_PENDING]);

const dateKeyOf = (log: DailyLog): string | undefined => (/^\d{4}-\d{2}-\d{2}/.test(log.date ?? '') ? log.date.slice(0, 10) : undefined);

/** amount x quantity in rupees, to the paisa (no float drift such as 2031.2500000001). */
const times = (amount: number, quantity: number): number => Math.round(amount * quantity * 100) / 100;

/** The server's category of an expense line (`RecordMoneyLines.ExpenseCategoryOf`), in its own order. */
export function expenseMoneyCategory(category: string | undefined): 'labour_misc' | 'fuel' | 'transport' | 'machinery_rent' | 'other' {
    const normalized = (category ?? '').toLowerCase();
    if (normalized.includes('labour')) return 'labour_misc';
    if (normalized.includes('fuel')) return 'fuel';
    if (normalized.includes('transport')) return 'transport';
    if (normalized.includes('machinery')) return 'machinery_rent';
    return 'other';
}

const stated = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/** The record states its own machine money as an expense (machinery rent or fuel), not from a confirm: no machine line is estimated over it. */
const statesMachineExpense = (log: DailyLog): boolean => (log.activityExpenses ?? []).some(e => !e.rateConfirmed && stated(e.totalAmount)
    && ['machinery_rent', 'fuel'].includes(expenseMoneyCategory(e.category)));

/** The confirmed lines of a record (expense lines carrying `rateConfirmed`). */
export const confirmedLinesOf = (log: DailyLog): ActivityExpenseEvent[] => (log.activityExpenses ?? []).filter(e => !!e.rateConfirmed);

const confirmedFor = (log: DailyLog, lineId: string): boolean =>
    confirmedLinesOf(log).some(e => e.rateConfirmed?.forBucket === 'machinery' && e.rateConfirmed.forLineId === lineId);

/** The money ids this record makes (each line's derived id), lower case. */
const ownMoneyIds = (log: DailyLog): Set<string> =>
    new Set(recordMoneyLineKeys(log).map(k => moneyEntryIdFor(recordMoneySourceKey(log.id, k.kind, k.lineId)).toLowerCase()));

/** The ledger categories that mean machine money (plan section 4: machinery_rent OR fuel). */
const MACHINE_MONEY: ReadonlySet<MoneyCategory> = new Set<MoneyCategory>(['Machinery', 'Fuel']);

/** A machinery-rent or fuel money entry of this farm on this day that this record did not make (a bill, a money-book entry, another record). */
function otherMachineMoney(log: DailyLog, dateKey: string, input: RecordEstimateInput): boolean {
    if (!input.farmId) return false;
    const own = ownMoneyIds(log);
    return input.money.some(m => m.farmId === input.farmId && m.type !== 'Income' && MACHINE_MONEY.has(m.category)
        && moneyDayKey(m.dateTime) === dateKey && !own.has(m.id.toLowerCase()));
}

/** The record's plots' recorded area in acres; `null` when the record names no plot or ANY of its plots has no area (never a partial sum). */
function recordAcres(log: DailyLog, plotAreas: ReadonlyMap<string, PlotAreaStated>): number | null {
    const ids = [...new Set((log.context?.selection ?? []).flatMap(s => s.selectedPlotIds ?? []).filter(Boolean))];
    if (ids.length === 0) return null;
    let sum = 0;
    for (const id of ids) {
        const plot = plotAreas.get(id);
        const acres = areaInAcres(plot?.totalArea, plot?.unit);
        if (acres <= 0) return null;
        sum += acres;
    }
    return Math.round(sum * 10000) / 10000;
}

const wordsOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * 15 Dec 2026 (R14 founder check): "ट्रॅक्टरचे ₹1000 गेले" is one expense line AND, from the same words, the tractor line (the server's
 * MachineFromExpenseGuard). That expense carries no category, so `statesMachineExpense` cannot see it: an expense line in the SAME words as
 * the machine line (one holds the other) is that machine's money, and an estimate over it would count it twice.
 */
const saysThisMachinesMoney = (log: DailyLog, line: MachineryEvent): boolean => {
    // R16 D-226: money he typed for this machine on the saved screen (the driver's wage, the diesel) is tied to it by `machineLineId`.
    if (line.id && (log.activityExpenses ?? []).some(e => !e.rateConfirmed && stated(e.totalAmount) && (e as { machineLineId?: unknown }).machineLineId === line.id)) return true;
    const said = wordsOf((line as { sourceText?: unknown }).sourceText);
    if (said.length === 0) return false;
    return (log.activityExpenses ?? []).some(e => {
        const words = wordsOf((e as { sourceText?: unknown }).sourceText);
        return !e.rateConfirmed && stated(e.totalAmount) && words.length > 0 && (words.includes(said) || said.includes(words));
    });
};

function estimateOfLine(log: DailyLog, line: MachineryEvent, index: number, dateKey: string, input: RecordEstimateInput): RecordEstimate | null {
    const forLineId = line.id || String(index);
    const common: EstimateCommon = { key: `${log.id}:${forLineId}`, logId: log.id, dateKey, forBucket: 'machinery', forLineId };
    if (statesMachineMoney(line) || confirmedFor(log, forLineId) || saysThisMachinesMoney(log, line)) return null;
    const match = matchFarmMachine(line, input.machines);
    if (match.kind === 'none') return null;
    if (match.kind === 'several') {
        // Two possible machines: refused only when one of them HAS a rate that day (otherwise there is nothing to estimate anyway).
        const rated = match.machines.some(m => !!rateInEffect(machineRateLine(input.rates, m.id), dateKey));
        return rated ? { ...common, kind: 'refused', why: 'severalMachines' } : null;
    }
    const machine = match.machine;
    const rate = rateInEffect(machineRateLine(input.rates, machine.id), dateKey);
    if (!rate) return null;
    if (otherMachineMoney(log, dateKey, input)) return { ...common, kind: 'refused', why: 'sameDayMoney', machine, rate };
    if (rate.basis === 'PerHour') {
        const hours = statedHours(line);
        return hours === undefined
            ? { ...common, kind: 'noQuantity', machine, rate }
            : { ...common, kind: 'estimate', machine, rate, amount: times(rate.amount, hours), basis: 'PerHour', quantity: hours, quantityFrom: 'saidHours' };
    }
    if (rate.basis === 'PerAcre') {
        // A record (or a line) whose place is not decided has no plots of its own to measure.
        if (isOpenPlaceLog(log) || saidElsewhere(line)) return { ...common, kind: 'noQuantity', machine, rate };
        const acres = recordAcres(log, input.plotAreas);
        return acres === null
            ? { ...common, kind: 'refused', why: 'plotAreaMissing', machine, rate }
            : { ...common, kind: 'estimate', machine, rate, amount: times(rate.amount, acres), basis: 'PerAcre', quantity: acres, quantityFrom: 'plotArea' };
    }
    return { ...common, kind: 'noQuantity', machine, rate };
}

/** Every machine line of the records with a rate behind it (or refused with words), newest day first. */
export function recordEstimates(input: RecordEstimateInput): RecordEstimate[] {
    const out: RecordEstimate[] = [];
    for (const log of input.logs) {
        const dateKey = dateKeyOf(log);
        if (!dateKey || log.deletion || (log.verification && LEFT_OUT.has(log.verification.status))) continue;
        // His copy has the stated money cut out (a seat that does not see the farm's money): what he said may hold the cost, so an estimate
        // here could count it twice. No estimate at all.
        if (log.amountsWithheld === true || log.wordsWithheldForMoney === true) continue;
        if (statesMachineExpense(log)) continue;
        (log.machinery ?? []).forEach((line, index) => {
            const estimate = estimateOfLine(log, line, index, dateKey, input);
            if (estimate) out.push(estimate);
        });
    }
    return out.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

/** The estimated amounts added up, apart from every real total; null when no line has an amount (never ₹ 0). */
export function estimatedTotal(estimates: readonly RecordEstimate[]): number | null {
    const amounts = estimates.flatMap(e => (e.kind === 'estimate' ? [e.amount] : []));
    return amounts.length > 0 ? Math.round(amounts.reduce((a, b) => a + b, 0) * 100) / 100 : null;
}
