// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review (finding 5) - one plot's money is what was spent on the plot
 * itself AND its part of an expense split over several plots. A money entry read back from the server carries the crop
 * CYCLE's id as its crop, a record the crop's own id, so a plot's figure never asks the crop as well.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { financeSelectors } from '../financeSelectors';
import { financeService } from '../financeService';
import { FARM, LOG_1, PLOT_A, PLOT_B, clearPhone, recordMoneyId, seedDayLedger, seedRecord, seedServerMoney } from '../questions/__tests__/seed';

const DIRECT = '60000000-0000-4000-8000-0000000000f1';
const ELSEWHERE = '60000000-0000-4000-8000-0000000000f2';
const SHARED = recordMoneyId(LOG_1, 'labour', 'l1');

async function direct(id: string, plotId: string, amount: number) {
    await getDatabase().costEntries.put({
        id, farmId: FARM, updatedAt: '2026-10-27T08:00:00Z',
        payload: { id, farmId: FARM, plotId, cropCycleId: 'cycle-2026', categoryId: 'fertilizer', amount, entryDate: '2026-10-27', createdAtUtc: '2026-10-27T08:00:00Z', direction: 'Expense' },
    });
}

beforeEach(async () => {
    await clearPhone();
    await seedRecord(LOG_1, [PLOT_A, PLOT_B], { labour: [{ id: 'l1', amount: 3000 }] });
    await seedServerMoney({ id: SHARED, amount: 3000 });
    await seedDayLedger(SHARED, [[PLOT_A, 1500], [PLOT_B, 1500]]);
    await direct(DIRECT, PLOT_A, 4000);
    await direct(ELSEWHERE, PLOT_B, 700);
    await financeService.refreshFromPhone();
});

describe('finding 5 - one plot\'s money', () => {
    it.each([
        ['asked with its crop, as the home card and the schedule page do', { cropId: 'c1', plotId: PLOT_A }],
        ['asked by the plot alone', { plotId: PLOT_A }],
    ])('%s: the direct spend and the split part together', (_name, filters) => {
        expect(financeSelectors.getTotalCost(filters)).toBe(5500);
    });

    it('a crop asked with no plot is as before', () => {
        expect(financeSelectors.getTotalCost({ cropId: 'cycle-2026' })).toBe(4700);
    });

    it('the whole farm counts every rupee once', () => {
        expect(financeSelectors.getTotalCost()).toBe(7700);
    });
});
