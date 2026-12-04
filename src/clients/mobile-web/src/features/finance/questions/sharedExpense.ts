/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-41) - one expense spoken for several plots: how it may be split, and where
 * the split stands. Such money is made with NO plot (`LogCommandService`: an amount lives at the level the farmer
 * asserted); this finds it again from the records on the phone, by the same derived money id.
 *
 * What the server accepts (`AllocateGlobalExpenseHandler`, with the server lane's rules of 4-5 Dec): `custom` shares of
 * the record's plots, each above zero, adding up to the current amount, by someone with the review-money right; its
 * `equal` / `by_acreage` spread over EVERY plot of the farm, so equal shares of the NAMED plots are sent as `custom`.
 * One split of an expense stands, with who recorded it and when: a different second one is refused
 * (`SplitAlreadyStands`; an identical repeat succeeds), a plot outside the record too (`SplitPlotNotInRecord`). A split
 * counts only while its lines add up to the current amount; one left behind by a correction pulls with no lines and may
 * be made again. The server keeps no proposal.
 */
import { AllocateGlobalExpenseCommand } from '../../../application/usecases/sync/AllocateGlobalExpenseCommand';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import type { MutationQueueItem } from '../../../infrastructure/storage/DexieDatabase.types';
import { systemClock } from '../../../core/domain/services/Clock';
import type { DailyLog } from '../../../types';
import type { MoneyCategory } from '../finance.types';
import { moneyEntryIdFor } from '../moneyEntryIdentity';
import { recordMoneyLineKeys, recordMoneySourceKey } from '../recordMoneyLines';
import { sharesFitWhole, splitsFromDayLedgers, toPaise, type ConfirmedSplit, type Share } from '../confirmedSplits';
import { refusedForGood, type MoneySnapshot } from './moneySnapshot';
import { dropProposal, saveProposal, type SplitProposal } from './questionMarks';

/**
 * `pending` = वाटणी बाकी · `waiting` = confirmed on this phone, not on the server yet · `sent` = the server took it, its
 * copy is not back yet · `confirmed` = the server's split, counted on the plots · `refused` = the server did not take it ·
 * `standing` = refused because the server already holds a split of this expense, not here yet · `outdated` = the amount
 * changed after the split. Only `confirmed` puts anything on a plot.
 */
export type SplitState = 'pending' | 'waiting' | 'sent' | 'confirmed' | 'refused' | 'standing' | 'outdated';

/** The states in which he may split (or split again), and a suggestion may be made. */
export const maySplit = (state: SplitState): boolean => state === 'pending' || state === 'refused' || state === 'outdated';

export interface SharedPlot { plotId: string; name: string; cropName?: string }

export interface SharedExpense {
    costEntryId: string;
    farmId: string;
    logId: string;
    /** YYYY-MM-DD */
    dateKey: string;
    amount: number;
    category: MoneyCategory;
    /** What the entry says it was for (may be empty). */
    note: string;
    plots: SharedPlot[];
    state: SplitState;
    shares?: Share[];
    splitBy?: string;
    splitAt?: string;
    /** `refused`: the server's own code for it. */
    refusalCode?: string;
    /** `confirmed`: a different split sent from this phone was refused; the one shown is the one that stands. */
    ownNotTaken?: boolean;
    proposal?: SplitProposal;
    onServer: boolean;
    queuedAt?: string;
}

/** The plots a record names, each once, in the order he named them. */
export function plotsOfRecord(log: DailyLog): SharedPlot[] {
    const plots = new Map<string, SharedPlot>();
    for (const selection of log.context?.selection ?? []) {
        (selection.selectedPlotIds ?? []).forEach((plotId, i) => {
            if (!plotId || plots.has(plotId)) return;
            plots.set(plotId, {
                plotId,
                name: selection.selectedPlotNames?.[i] ?? '',
                ...(selection.cropId && selection.cropId !== 'FARM_GLOBAL' ? { cropName: selection.cropName } : {}),
            });
        });
    }
    return [...plots.values()];
}

/** समान वाटा - to the paisa; the paise that do not divide go one each to the first plots, so the parts are the whole. */
export function splitEqually(total: number, plotIds: readonly string[]): Share[] {
    const paise = toPaise(total);
    const base = Math.floor(paise / plotIds.length);
    const extra = paise - base * plotIds.length;
    return plotIds.map((plotId, i) => ({ plotId, amount: (base + (i < extra ? 1 : 0)) / 100 }));
}

export type CustomProblem = 'incomplete' | 'over' | 'under' | 'not-positive';

export interface CustomFill {
    /** The parts, only when they are exactly the whole. */
    shares: Share[] | null;
    /** Each plot's amount as it stands (typed or filled in); `null` = nothing yet. */
    values: Record<string, number | null>;
    autoPlotId?: string;
    /** What is still to be split (negative: too much). */
    left: number;
    problem: CustomProblem | null;
}

const latinDigits = (text: string): string => text.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x0966));

/** Paise of a typed amount; `null` = nothing typed; `NaN` = not an amount (never rounded into one). */
function typedPaise(text: string | undefined): number | null {
    const t = latinDigits(text ?? '').replace(/[,\s]/g, '');
    if (!t) return null;
    return /^\d+(\.\d{1,2})?$/.test(t) ? toPaise(Number(t)) : Number.NaN;
}

/**
 * वेगळी वाटणी - what he typed, with the ONE plot he left blank filled with the rest (the founder's ₹2,500 → ₹500).
 * Nothing else is filled in, and no part list is offered unless it is exactly the whole.
 */
export function fillCustom(total: number, plotIds: readonly string[], typed: Readonly<Record<string, string>>): CustomFill {
    const whole = toPaise(total);
    const paise = new Map(plotIds.map(id => [id, typedPaise(typed[id])] as const));
    const bad = [...paise.values()].some(v => Number.isNaN(v));
    const blanks = plotIds.filter(id => paise.get(id) === null);
    const typedSum = [...paise.values()].reduce<number>((s, v) => s + (v === null || Number.isNaN(v) ? 0 : v), 0);
    let autoPlotId: string | undefined;
    if (!bad && blanks.length === 1 && plotIds.length > 1) {
        autoPlotId = blanks[0];
        paise.set(autoPlotId, whole - typedSum);
    }
    const all = [...paise.values()];
    const known = all.reduce<number>((s, v) => s + (v === null || Number.isNaN(v) ? 0 : v), 0);
    let problem: CustomProblem | null = null;
    if (bad) problem = 'not-positive';
    else if (typedSum > whole) problem = 'over';
    else if (all.some(v => v === null)) problem = 'incomplete';
    else if (all.some(v => (v as number) <= 0)) problem = 'not-positive';
    else if (known > whole) problem = 'over';
    else if (known < whole) problem = 'under';
    const values = Object.fromEntries(plotIds.map(id => {
        const v = paise.get(id);
        return [id, v === null || v === undefined || Number.isNaN(v) ? null : v / 100];
    }));
    return {
        shares: problem ? null : plotIds.map(plotId => ({ plotId, amount: (paise.get(plotId) as number) / 100 })),
        values,
        ...(autoPlotId ? { autoPlotId } : {}),
        left: (whole - known) / 100,
        problem,
    };
}

/** The parts name exactly this expense's plots and are exactly its amount. */
export function partsOfExpense(expense: Pick<SharedExpense, 'amount' | 'plots'>, shares: readonly Share[]): boolean {
    return sharesFitWhole(expense.amount, shares)
        && shares.length === expense.plots.length
        && expense.plots.every(p => shares.some(s => s.plotId === p.plotId));
}

/** Is this the server's refusal `name` (`ShramSafal.<name>`)? */
export const isRefusal = (code: string | undefined, name: 'SplitAlreadyStands' | 'SplitPlotNotInRecord'): boolean =>
    code?.split('.').pop() === name;

const partsSent = (row: MutationQueueItem): Share[] => (row.payload as { allocations?: Share[] } | undefined)?.allocations ?? [];

const sameParts = (a: readonly Share[], b: readonly Share[]): boolean => a.length === b.length
    && a.every(x => b.some(y => y.plotId === x.plotId && toPaise(y.amount) === toPaise(x.amount)));

type Standing = Pick<SharedExpense, 'state' | 'shares' | 'splitBy' | 'splitAt' | 'refusalCode' | 'ownNotTaken'>;

/** Where the split of one expense stands: from the server's ledger, if one came, and from what this phone sent. */
function standingOf(amount: number, onServer: boolean, split: ConfirmedSplit | undefined, rows: readonly MutationQueueItem[]): Standing {
    const server = split ? { shares: split.shares, splitBy: split.splitByUserId, splitAt: split.splitAtUtc } : null;
    if (split && sharesFitWhole(amount, split.shares)) {
        const ownNotTaken = rows.some(r => refusedForGood(r) && isRefusal(r.errorCode, 'SplitAlreadyStands') && !sameParts(partsSent(r), split.shares));
        return { state: 'confirmed', ...server, ...(ownNotTaken ? { ownNotTaken } : {}) };
    }
    // A ledger that no longer fits is a split left behind: only a send made for the amount as it is now says anything.
    const sent = split ? rows.find(r => sharesFitWhole(amount, partsSent(r))) : rows[0];
    if (!sent) return server ? { state: 'outdated', ...server } : { state: 'pending' };
    if (refusedForGood(sent)) {
        if (isRefusal(sent.errorCode, 'SplitAlreadyStands')) return { state: 'standing' };
        // The split of an expense the server does not hold yet was never judged: the expense is simply not split.
        if (!onServer) return { state: 'pending' };
        return { state: 'refused', shares: partsSent(sent), ...(sent.errorCode ? { refusalCode: sent.errorCode } : {}) };
    }
    if (sent.status !== 'APPLIED') return { state: 'waiting', shares: partsSent(sent) };
    return { state: sharesFitWhole(amount, partsSent(sent)) ? 'sent' : 'outdated', shares: partsSent(sent) };
}

/** Every expense on the phone that was spoken for two plots or more, newest day first. */
export function sharedExpensesOf(snapshot: MoneySnapshot): SharedExpense[] {
    const records = new Map<string, { logId: string; plots: SharedPlot[] }>();
    for (const log of snapshot.logs) {
        const plots = plotsOfRecord(log);
        if (plots.length < 2) continue;
        for (const line of recordMoneyLineKeys(log)) {
            records.set(moneyEntryIdFor(recordMoneySourceKey(log.id, line.kind, line.lineId)), { logId: log.id, plots });
        }
    }
    const splits = splitsFromDayLedgers(snapshot.ledgers);
    const found: SharedExpense[] = [];
    for (const fact of snapshot.facts) {
        const { event } = fact;
        const record = records.get(event.id);
        if (!record || event.plotId || event.type !== 'Expense' || toPaise(fact.effectiveAmount) <= 0) continue;
        if (!event.farmId || event.farmId === 'farm_unknown') continue;
        const base: SharedExpense = {
            costEntryId: event.id, farmId: event.farmId, logId: record.logId, dateKey: event.dateTime.slice(0, 10),
            amount: fact.effectiveAmount, category: event.category, note: event.notes ?? '', plots: record.plots,
            state: 'pending', onServer: fact.onServer, ...(fact.queuedAt ? { queuedAt: fact.queuedAt } : {}),
        };
        const rows = snapshot.allocationRows
            .filter(r => (r.payload as { costEntryId?: string } | undefined)?.costEntryId === event.id && r.status !== 'REJECTED_DROPPED')
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const standing = standingOf(fact.effectiveAmount, fact.onServer, splits.find(s => s.costEntryId === event.id), rows);
        const proposal = snapshot.marks.proposals[event.id];
        found.push({
            ...base,
            ...standing,
            // A proposal made for another amount is not offered.
            ...(proposal && maySplit(standing.state) && partsOfExpense(base, proposal.shares) ? { proposal } : {}),
        });
    }
    return found.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

/** The expenses naming one of these plots whose part is not on the plot (so its total leaves it out). */
export const unsplitForPlots = (expenses: readonly SharedExpense[], plotIds: readonly string[]): SharedExpense[] =>
    expenses.filter(x => x.state !== 'confirmed' && x.plots.some(p => plotIds.includes(p.plotId)));

function assertParts(expense: SharedExpense, shares: readonly Share[]): void {
    if (!partsOfExpense(expense, shares)) throw new Error('The parts must be exactly the whole expense.');
}

/** The split confirmed by someone who may: queued for the server, which records who and when. */
export async function confirmSplit(expense: SharedExpense, shares: Share[]): Promise<void> {
    if (!maySplit(expense.state)) throw new Error('This expense is already split.');
    assertParts(expense, shares);
    await AllocateGlobalExpenseCommand.enqueue(
        { costEntryId: expense.costEntryId, allocationBasis: 'custom', allocations: shares },
        { again: expense.state === 'outdated' },
    );
    await dropProposal(expense.costEntryId);
    void backgroundSyncWorker.triggerNow();
}

/** A split suggested by someone who may not confirm it: kept on THIS phone, nothing is sent. */
export async function proposeSplit(expense: SharedExpense, shares: Share[], by: { userId?: string | null; name?: string | null }): Promise<void> {
    assertParts(expense, shares);
    await saveProposal(expense.costEntryId, {
        shares, ...(by.userId ? { byUserId: by.userId } : {}), ...(by.name ? { byName: by.name } : {}), atUtc: systemClock.nowISO(),
    });
}
