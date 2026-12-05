// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY (founder D-18; audit B10) - a bill and a spoken spend that may be the same purchase are
 * shown together and asked about. Nothing is deleted, merged or corrected until he answers; amount and time alone
 * establish nothing.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { financeSelectors } from '../../financeSelectors';
import { financeService } from '../../financeService';
import { readMoneySnapshot } from '../moneySnapshot';
import { noteServerRepeatFlag, readQuestionMarks } from '../questionMarks';
import { countedElsewhere, keepBoth, keepOne, possibleRepeatsOf } from '../possibleRepeat';
import {
    BILL_1, LOG_1, LOG_2, PHOTO_1, PLOT_A, PLOT_B, clearPhone, queueRows, recordMoneyId, seedPhoto,
    seedRecord, seedServerMoney,
} from './seed';

const SPOKEN = recordMoneyId(LOG_1, 'input', 'i1');
const BILLED = '60000000-0000-4000-8000-000000000001';
const BILLED_2 = '60000000-0000-4000-8000-000000000002';
const read = async () => possibleRepeatsOf(await readMoneySnapshot());

async function spoken(amount = 900, category = 'other', extra: Record<string, unknown> = {}) {
    await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount }] });
    await seedServerMoney({ id: SPOKEN, amount, category: 'fertilizer', description: 'युरिया', createdAt: '2026-10-27T08:00:00Z', ...(category !== 'other' ? { category } : {}), ...extra });
}

async function bill(amount = 900, over: Record<string, unknown> = {}) {
    await seedPhoto(PHOTO_1, 'Bill', 'farm');
    await seedServerMoney({
        id: BILLED, amount, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1],
        vendorName: 'कृषी केंद्र', createdAt: '2026-10-27T15:00:00Z', ...over,
    });
}

beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });

describe('shown, never merged', () => {
    it('a bill and a spoken spend of the same day and amount are asked about together - and both stay counted', async () => {
        await spoken();
        await bill();
        const [pair, ...rest] = await read();
        expect(rest).toEqual([]);
        expect(pair.earlier.entryIds).toEqual([SPOKEN]);
        expect(pair.newer.entryIds).toEqual([BILLED]);
        expect(pair.newer.fromBill).toBe(true);
        await financeService.refreshFromPhone();
        expect(financeSelectors.getTotalCost()).toBe(1800);
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);
    });

    it('a bill of two lines is compared as the bill too', async () => {
        await spoken(900);
        await bill(500, { description: `${BILL_1}:70000000-0000-4000-8000-000000000001` });
        await seedServerMoney({ id: BILLED_2, amount: 400, category: 'pesticide', description: `${BILL_1}:70000000-0000-4000-8000-000000000002`, attachments: [PHOTO_1], createdAt: '2026-10-27T15:00:00Z' });
        const [pair, ...rest] = await read();
        expect(rest).toEqual([]);
        expect(pair.newer.entryIds.sort()).toEqual([BILLED, BILLED_2]);
        expect(pair.newer.amount).toBe(900);
    });
});

describe('amount and time alone establish nothing', () => {
    it('another day, another amount, two different plots, or unrelated kinds of cost are not asked', async () => {
        await spoken(900, 'fertilizer', { plotId: PLOT_A });
        await seedServerMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: 'खत', date: '2026-10-26' });
        await seedServerMoney({ id: BILLED_2, amount: 901, category: 'fertilizer', description: 'खत' });
        await seedServerMoney({ id: '60000000-0000-4000-8000-000000000003', amount: 900, category: 'fertilizer', description: 'खत', plotId: PLOT_B });
        await seedServerMoney({ id: '60000000-0000-4000-8000-000000000004', amount: 900, category: 'electricity', description: 'वीज' });
        expect(await read()).toEqual([]);
    });

    it('two lines of one record are never a repeat of each other, and equal wages are not asked without the server\'s flag', async () => {
        await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }, { id: 'i2', amount: 900 }] });
        await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer' });
        await seedServerMoney({ id: recordMoneyId(LOG_1, 'input', 'i2'), amount: 900, category: 'fertilizer' });
        await seedServerMoney({ id: BILLED, amount: 400, category: 'labour_misc', description: 'फवारणी' });
        await seedServerMoney({ id: BILLED_2, amount: 400, category: 'labour_misc', description: 'छाटणी', createdAt: '2026-10-27T09:00:00Z' });
        expect(await read()).toEqual([]);
    });
});

describe('the server\'s own flag', () => {
    it('is kept when a push answers isPotentialDuplicate, and pairs the entry with the one it repeats', async () => {
        // Inputs, not wages: wages are never asked, flagged or not (second review, finding 3 - `reviewRound2.test.ts`).
        await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount: 400 }] });
        await seedRecord(LOG_2, [PLOT_A], { inputs: [{ id: 'i1', amount: 400 }] });
        const first = recordMoneyId(LOG_1, 'input', 'i1');
        const second = recordMoneyId(LOG_2, 'input', 'i1');
        await seedServerMoney({ id: first, amount: 400, category: 'fertilizer', plotId: PLOT_A, createdAt: '2026-10-27T08:00:00Z' });
        await seedServerMoney({ id: second, amount: 400, category: 'fertilizer', plotId: PLOT_A, createdAt: '2026-10-27T08:30:00Z' });

        await noteServerRepeatFlag({ costEntryId: first }, { entry: {}, isPotentialDuplicate: false });
        await noteServerRepeatFlag({ costEntryId: second }, { entry: {}, isPotentialDuplicate: true });

        expect(Object.keys((await readQuestionMarks()).serverRepeat)).toEqual([second]);
        const [pair] = await read();
        expect(pair).toMatchObject({ serverFlagged: true });
        expect(pair.earlier.entryIds).toEqual([first]);
        expect(pair.newer.entryIds).toEqual([second]);
    });
});

describe('only his answer changes anything', () => {
    it('दोन वेगळ्या: both stay, no correction, and the pair is not asked again', async () => {
        await spoken();
        await bill();
        const [pair] = await read();
        await keepBoth(pair);
        expect(await read()).toEqual([]);
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);
    });

    it('एकच खरेदी: the other is asked down to nothing, naming the one he keeps; once the server has done it, it counts there - never deleted', async () => {
        await spoken();
        await bill();
        const [pair] = await read();
        await keepOne(pair, 'earlier');
        await keepOne(pair, 'earlier');

        await vi.waitFor(async () => expect(await queueRows(SyncMutationName.CorrectCostEntry)).toHaveLength(1));
        const [row] = await queueRows(SyncMutationName.CorrectCostEntry);
        expect(row.payload).toMatchObject({ costEntryId: BILLED, correctedAmount: 0, reason: `Duplicate of ${SPOKEN}`, duplicateOfCostEntryId: SPOKEN });
        expect(countedElsewhere((await readMoneySnapshot()).byId.get(BILLED)!)).toBeNull();
        await mutationQueue.markApplied(row.id as number);

        const snapshot = await readMoneySnapshot();
        expect(snapshot.facts.map(f => f.event.id).sort()).toEqual([BILLED, SPOKEN].sort());
        expect(countedElsewhere(snapshot.byId.get(BILLED)!)).toEqual([SPOKEN]);
        expect(possibleRepeatsOf(snapshot)).toEqual([]);
    });
});
