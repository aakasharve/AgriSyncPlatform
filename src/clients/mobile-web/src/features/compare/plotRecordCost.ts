/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A5; doctrine P4, P7) - which money of the records on a plot is
 * that plot's own. One record over several plots is counted ONCE: a plot gets only its share of a split that stands on
 * the server (`confirmed`); with no split its money is "वाटणी बाकी" and adds nothing to any plot. Nothing is divided here.
 */
import type { DailyLog } from '../../types';
import { isOpenPlaceLog } from '../../domain/logs/openPlace';
import { sharedPlotCountOf } from '../../domain/logs/sharedRecord';
import { toPaise } from '../finance/confirmedSplits';
import type { SharedExpense } from '../finance/questions/sharedExpense';

/** Where the split of one expense of a record stands, as the money screens hold it (`sharedExpensesOf`). */
export type HeldSplit = Pick<SharedExpense, 'logId' | 'state' | 'shares'>;

/** Is the money written on this record one plot's own? Not when its place is undecided, nor when it is one record of several plots. */
export const isOnePlotsOwn = (log: DailyLog): boolean => !isOpenPlaceLog(log) && sharedPlotCountOf(log) === null;

export interface PlotCost {
    spent: number;
    /** Records over several plots holding money that no standing split has put on the plots. */
    sharedRecordsSplitPending: number;
}

export function plotCostOf(logs: readonly DailyLog[], plotId: string, held: readonly HeldSplit[]): PlotCost {
    let paise = 0;
    let sharedRecordsSplitPending = 0;
    for (const log of logs) {
        if (isOpenPlaceLog(log)) continue; // D-204: its place is not decided, so no plot carries its money.
        const whole = log.financialSummary?.grandTotal || 0;
        if (sharedPlotCountOf(log) === null) {
            paise += toPaise(whole);
            continue;
        }
        const items = held.filter(item => item.logId === log.id);
        for (const item of items) {
            if (item.state !== 'confirmed') continue;
            for (const share of item.shares ?? []) if (share.plotId === plotId) paise += toPaise(share.amount);
        }
        if (items.length > 0 ? items.some(item => item.state !== 'confirmed') : whole > 0) sharedRecordsSplitPending++;
    }
    return { spent: paise / 100, sharedRecordsSplitPending };
}
