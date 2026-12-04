// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - one expense spoken for several plots: समान वाटा / वेगळी वाटणी /
 * नंतर ठरवू. Until the server holds a split it stays shared: counted once in the farm total and in no plot total.
 * The parts are exactly the whole (paise), never more; nothing is invented.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { readLedgerEntries } from '../../../reflect/overview/useMoneyLedger';
import { financeSelectors } from '../../financeSelectors';
import { financeService } from '../../financeService';
import { readMoneySnapshot } from '../moneySnapshot';
import { markAsked, readQuestionMarks } from '../questionMarks';
import { confirmSplit, fillCustom, proposeSplit, sharedExpensesOf, splitEqually, unsplitForPlots } from '../sharedExpense';
import {
    FARM, LOG_1, LOG_2, OWNER, PLOT_A, PLOT_B, PLOT_C, clearPhone, queueRows, recordMoneyId, seedCorrection,
    seedDayLedger, seedQueueRow, seedQueuedMoney, seedRecord, seedServerMoney,
} from './seed';

const THREE = [PLOT_A, PLOT_B, PLOT_C];
const ID = recordMoneyId(LOG_1, 'labour', 'l1');

const read = async () => sharedExpensesOf(await readMoneySnapshot());
const plotTotal = (plotId: string) => financeSelectors.getTotalCost({ plotId });
const sum = (values: number[]) => Math.round(values.reduce((s, v) => s + v, 0) * 100) / 100;

async function threePlotExpense(amount = 1000, where: 'queued' | 'server' = 'server') {
    await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount }] });
    if (where === 'server') await seedServerMoney({ id: ID, amount });
    else await seedQueuedMoney({ id: ID, amount });
}

beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });

describe('which money is one expense for several plots', () => {
    it('a priced line of a record naming three plots is one shared expense naming all three, waiting for its split', async () => {
        await threePlotExpense(1000, 'queued');
        const [shared, ...rest] = await read();
        expect(rest).toEqual([]);
        expect(shared).toMatchObject({ costEntryId: ID, farmId: FARM, amount: 1000, dateKey: '2026-10-27', state: 'pending', onServer: false });
        expect(shared.plots.map(p => p.plotId)).toEqual(THREE);
        expect(shared.plots.map(p => p.name)).toEqual(['थॉम्पसन', 'सोनाका', 'माणिक']);
    });

    it('a record on one plot, a whole-farm record, and money already on a plot are not shared expenses', async () => {
        await seedRecord(LOG_1, [PLOT_A], { labour: [{ id: 'l1', amount: 300 }] });
        await seedServerMoney({ id: ID, amount: 300, plotId: PLOT_A });
        await seedRecord(LOG_2, [], { labour: [{ id: 'l1', amount: 500 }] });
        await seedServerMoney({ id: recordMoneyId(LOG_2, 'labour', 'l1'), amount: 500 });
        expect(await read()).toEqual([]);
    });
});

describe('समान वाटा - equal shares, three plots', () => {
    it('divides to the paisa so the parts are exactly the whole', () => {
        expect(splitEqually(1000, THREE).map(s => s.amount)).toEqual([333.34, 333.33, 333.33]);
        expect(sum(splitEqually(1000, THREE).map(s => s.amount))).toBe(1000);
        expect(splitEqually(3000, [PLOT_A, PLOT_B]).map(s => s.amount)).toEqual([1500, 1500]);
    });

    it('is queued as the named plots\' own amounts (the server\'s "equal" would spread it over every plot of the farm), once', async () => {
        await threePlotExpense();
        const [shared] = await read();
        const shares = splitEqually(shared.amount, THREE);
        await confirmSplit(shared, shares);
        await confirmSplit(shared, shares);

        const rows = await queueRows(SyncMutationName.AllocateGlobalExpense);
        expect(rows).toHaveLength(1);
        expect(rows[0].payload).toEqual({ costEntryId: ID, allocationBasis: 'custom', allocations: shares });

        // Confirmed on this phone, not on the server yet: said so, and in no plot's total.
        expect((await read())[0].state).toBe('waiting');
        await financeService.refreshFromPhone();
        expect(THREE.map(plotTotal)).toEqual([0, 0, 0]);
        expect(financeSelectors.getTotalCost()).toBe(1000);
    });

    it('once the server holds the split, each plot has its share and the farm total still counts the expense once', async () => {
        await threePlotExpense();
        await seedDayLedger(ID, [[PLOT_A, 333.34], [PLOT_B, 333.33], [PLOT_C, 333.33]]);
        await financeService.refreshFromPhone();

        const [shared] = await read();
        expect(shared).toMatchObject({ state: 'confirmed', splitBy: OWNER, splitAt: '2026-10-28T05:00:00Z' });
        expect(THREE.map(plotTotal)).toEqual([333.34, 333.33, 333.33]);
        expect(sum(THREE.map(plotTotal))).toBe(1000);
        expect(financeSelectors.getTotalCost()).toBe(1000);
        expect(financeSelectors.getEffectiveMoneyEvents()).toHaveLength(1);

        const ledger = readLedgerEntries(FARM);
        expect(ledger.map(e => e.plotId)).toEqual(THREE);
        expect(sum(ledger.map(e => e.amount))).toBe(1000);
        expect(ledger[0].id).toBe(ID);
    });

    it('a share is marked as a share of a bigger expense, so no screen can correct the whole to the share', async () => {
        await threePlotExpense();
        await seedDayLedger(ID, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 200]]);
        await financeService.refreshFromPhone();
        const [line] = financeSelectors.getEffectiveMoneyEvents({ plotId: PLOT_B });
        expect(line).toMatchObject({ id: ID, effectiveAmount: 300, sharedPart: { wholeAmount: 1000 } });
    });
});

describe('वेगळी वाटणी - different amounts', () => {
    it('two plots: entering one amount fills the other (the founder\'s 2,500 and 500)', () => {
        const fill = fillCustom(3000, [PLOT_A, PLOT_B], { [PLOT_A]: '2500' });
        expect(fill.problem).toBeNull();
        expect(fill.autoPlotId).toBe(PLOT_B);
        expect(fill.shares).toEqual([{ plotId: PLOT_A, amount: 2500 }, { plotId: PLOT_B, amount: 500 }]);
    });

    it('three plots: the third fills from the other two; over, short and zero are refused', () => {
        expect(fillCustom(1000, THREE, { [PLOT_A]: '500', [PLOT_B]: '300' }).shares?.map(s => s.amount)).toEqual([500, 300, 200]);
        expect(fillCustom(1000, THREE, { [PLOT_A]: '500' })).toMatchObject({ problem: 'incomplete', shares: null });
        expect(fillCustom(1000, THREE, { [PLOT_A]: '800', [PLOT_B]: '300' })).toMatchObject({ problem: 'over', shares: null });
        expect(fillCustom(1000, THREE, { [PLOT_A]: '500', [PLOT_B]: '500' })).toMatchObject({ problem: 'not-positive', shares: null });
        expect(fillCustom(1000, THREE, { [PLOT_A]: '100', [PLOT_B]: '100', [PLOT_C]: '100' })).toMatchObject({ problem: 'under', shares: null });
        expect(fillCustom(1000, THREE, {})).toMatchObject({ problem: 'incomplete', shares: null });
    });

    it('nothing is queued for parts that are not exactly the whole, or that name another set of plots', async () => {
        await threePlotExpense();
        const [shared] = await read();
        await expect(confirmSplit(shared, [{ plotId: PLOT_A, amount: 600 }, { plotId: PLOT_B, amount: 300 }, { plotId: PLOT_C, amount: 200 }]))
            .rejects.toThrow('The parts must be exactly the whole expense.');
        await expect(confirmSplit(shared, [{ plotId: PLOT_A, amount: 500 }, { plotId: PLOT_B, amount: 500 }]))
            .rejects.toThrow('The parts must be exactly the whole expense.');
        expect(await queueRows(SyncMutationName.AllocateGlobalExpense)).toEqual([]);
    });

    it('the typed amounts are what is queued', async () => {
        await threePlotExpense();
        const [shared] = await read();
        await confirmSplit(shared, fillCustom(1000, THREE, { [PLOT_A]: '700', [PLOT_B]: '200' }).shares!);
        const [row] = await queueRows(SyncMutationName.AllocateGlobalExpense);
        expect((row.payload as { allocations: unknown }).allocations).toEqual(
            [{ plotId: PLOT_A, amount: 700 }, { plotId: PLOT_B, amount: 200 }, { plotId: PLOT_C, amount: 100 }]);
    });
});

describe('नंतर ठरवू - decide later', () => {
    it('queues nothing, keeps it shared: once in the farm total, in no plot total, listed against each of its plots', async () => {
        await threePlotExpense();
        await markAsked(`split:${ID}`);
        await financeService.refreshFromPhone();

        expect(await queueRows(SyncMutationName.AllocateGlobalExpense)).toEqual([]);
        expect((await readQuestionMarks()).asked).toEqual([`split:${ID}`]);
        const shared = await read();
        expect(shared[0].state).toBe('pending');
        expect(financeSelectors.getTotalCost()).toBe(1000);
        expect(THREE.map(plotTotal)).toEqual([0, 0, 0]);
        for (const plot of THREE) expect(unsplitForPlots(shared, [plot]).map(x => x.costEntryId)).toEqual([ID]);
        expect(readLedgerEntries(FARM).map(e => e.plotId)).toEqual([undefined]);
    });
});

describe('a split that cannot be counted', () => {
    it('refused by the server: says so, stays out of every plot total', async () => {
        await threePlotExpense();
        await seedQueueRow(SyncMutationName.AllocateGlobalExpense, { costEntryId: ID, allocationBasis: 'custom', allocations: [] }, 'REJECTED_USER_REVIEW');
        expect((await read())[0].state).toBe('refused');
    });

    it('the amount was corrected after the split: the old parts are not counted in any plot (never more than the whole)', async () => {
        await threePlotExpense();
        await seedDayLedger(ID, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 200]]);
        await seedCorrection(ID, 600);
        await financeService.refreshFromPhone();
        expect((await read())[0]).toMatchObject({ state: 'outdated', amount: 600 });
        expect(THREE.map(plotTotal)).toEqual([0, 0, 0]);
        expect(financeSelectors.getTotalCost()).toBe(600);
    });

    it('an entry corrected to nothing (a double entry) asks for no split', async () => {
        await threePlotExpense();
        await seedCorrection(ID, 0, 'Duplicate entry');
        expect(await read()).toEqual([]);
    });
});

describe('others may propose; the owner confirms', () => {
    it('a proposal is kept on this phone with who made it, and sends nothing', async () => {
        await threePlotExpense();
        const [shared] = await read();
        await proposeSplit(shared, splitEqually(1000, THREE), { userId: 'u-mukadam', name: 'रमेश' });
        expect(await queueRows(SyncMutationName.AllocateGlobalExpense)).toEqual([]);
        const [after] = await read();
        expect(after.state).toBe('pending');
        expect(after.proposal).toMatchObject({ byUserId: 'u-mukadam', byName: 'रमेश' });
        expect(after.proposal?.shares.map(s => s.amount)).toEqual([333.34, 333.33, 333.33]);
    });
});
