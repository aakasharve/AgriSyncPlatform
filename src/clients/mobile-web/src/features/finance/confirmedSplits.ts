/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-41) - the splits of one expense over several plots, AS THE SERVER HOLDS
 * THEM (pulled day ledgers). The one rule every plot figure uses: a part counts on a plot only when the split is the
 * server's, the entry names no plot of its own, and the parts are exactly the entry's current amount - never more than
 * the whole; a later correction makes the old split stop counting. Farm totals never use this: the expense is counted
 * there once, as itself.
 */
import type { DayLedgerDto } from '../../infrastructure/api/dtos';

export interface Share { plotId: string; amount: number }

export interface ConfirmedSplit {
    costEntryId: string;
    shares: Share[];
    /** Who recorded the split on the server, and when. */
    splitByUserId?: string;
    splitAtUtc?: string;
}

export const toPaise = (amount: number): number => Math.round(amount * 100);

/** Parts above nothing, one per plot, adding up to the whole to the paisa. */
export function sharesFitWhole(whole: number, shares: readonly Share[]): boolean {
    return shares.length > 0
        && shares.every(s => Number.isFinite(s.amount) && toPaise(s.amount) > 0)
        && new Set(shares.map(s => s.plotId)).size === shares.length
        && shares.reduce((total, s) => total + toPaise(s.amount), 0) === toPaise(whole);
}

/** Of two ledgers of one expense, the one to read: one that still holds its lines, else the earlier. */
const reads = (next: ConfirmedSplit, held: ConfirmedSplit): boolean => ((next.shares.length > 0) !== (held.shares.length > 0)
    ? next.shares.length > 0
    : (next.splitAtUtc ?? '') < (held.splitAtUtc ?? ''));

/**
 * The pulled day ledgers as splits, one per expense. A ledger with NO lines is a split the server no longer counts (the
 * amount was corrected after it): it is kept as that fact, counts on no plot, and the expense may be split again.
 */
export function splitsFromDayLedgers(rows: readonly unknown[]): ConfirmedSplit[] {
    const byEntry = new Map<string, ConfirmedSplit>();
    for (const row of rows) {
        const ledger = row as Partial<DayLedgerDto> | undefined;
        if (!ledger?.sourceCostEntryId || !Array.isArray(ledger.allocations)) continue;
        const next: ConfirmedSplit = {
            costEntryId: ledger.sourceCostEntryId,
            shares: ledger.allocations.map(a => ({ plotId: a.plotId, amount: Number(a.allocatedAmount) })),
            ...(ledger.createdByUserId ? { splitByUserId: ledger.createdByUserId } : {}),
            ...(ledger.createdAtUtc ? { splitAtUtc: ledger.createdAtUtc } : {}),
        };
        const held = byEntry.get(next.costEntryId);
        if (!held || reads(next, held)) byEntry.set(next.costEntryId, next);
    }
    return [...byEntry.values()];
}

/** The parts that count on plots for this entry now, or `null`. */
export function countedShares(
    entry: { id: string; plotId?: string; effectiveAmount: number },
    splits: readonly ConfirmedSplit[],
): Share[] | null {
    if (entry.plotId) return null;
    const split = splits.find(s => s.costEntryId === entry.id);
    return split && sharesFitWhole(entry.effectiveAmount, split.shares) ? split.shares : null;
}
