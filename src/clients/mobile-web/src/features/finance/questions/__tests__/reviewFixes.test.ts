// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY review fixes B001-B006 - "the same purchase" is only done when the server has done it;
 * nothing refused counts; a repeat is asked only on real evidence; plot shares are never lost without saying; and a
 * split never reads as accepted, or as refused, when it is not.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueStatus } from '../../../../infrastructure/storage/DexieDatabase.types';
import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { validatePayload } from '../../../../infrastructure/sync/PayloadValidator';
import { categorizeRejection } from '../../../../infrastructure/sync/RejectionPolicy';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { financeCommandService } from '../../financeCommandService';
import { financeSelectors } from '../../financeSelectors';
import { financeService } from '../../financeService';
import { billOf } from '../entryBills';
import { countedElsewhere, readMoneySnapshot } from '../moneySnapshot';
import { keepBoth, keepOne, possibleRepeatsOf } from '../possibleRepeat';
import { confirmSplit, sharedExpensesOf, splitEqually } from '../sharedExpense';
import {
    BILL_1, LOG_1, LOG_2, PHOTO_1, PLOT_A, PLOT_B, PLOT_C, clearPhone, queueRows, recordMoneyId, seedCorrection,
    seedDayLedger, seedPhoto, seedQueueRow, seedQueuedMoney, seedRecord, seedServerMoney,
} from './seed';

const THREE = [PLOT_A, PLOT_B, PLOT_C];
const SPOKEN = recordMoneyId(LOG_1, 'input', 'i1');
const WAGES = recordMoneyId(LOG_1, 'labour', 'l1');
const BILLED = '60000000-0000-4000-8000-000000000001';
const OTHER_1 = '60000000-0000-4000-8000-000000000011';
const OTHER_2 = '60000000-0000-4000-8000-000000000012';
const BILL_2 = '20000000-0000-4000-8000-000000000002';
const PHOTO_2 = '30000000-0000-4000-8000-000000000002';

const snapshot = () => readMoneySnapshot();
const repeats = async () => possibleRepeatsOf(await snapshot());
const shared = async () => sharedExpensesOf(await snapshot());
const amountOf = async (id: string) => (await snapshot()).byId.get(id)?.effectiveAmount;
const corrections = () => queueRows(SyncMutationName.CorrectCostEntry);
const allocationRows = () => queueRows(SyncMutationName.AllocateGlobalExpense);

async function spokenAndBill(spokenPlots: string[] = [PLOT_A]) {
    await seedRecord(LOG_1, spokenPlots, { inputs: [{ id: 'i1', amount: 900 }] });
    await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer', description: 'युरिया', createdAt: '2026-10-27T08:00:00Z' });
    await seedPhoto(PHOTO_1, 'Bill', 'farm');
    await seedServerMoney({
        id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1],
        vendorName: 'कृषी केंद्र', createdAt: '2026-10-27T15:00:00Z',
    });
}

/** "एकच खरेदी, keep the spoken one": the bill entry is the one to stop counting. */
async function keepSpoken() {
    const [pair] = await repeats();
    await keepOne(pair, pair.earlier.entryIds[0] === SPOKEN ? 'earlier' : 'newer');
    await vi.waitFor(async () => expect(await corrections()).toHaveLength(1));
    return (await corrections())[0];
}

async function rowWithStatus(mutationType: string, clientRequestId: string, payload: unknown, status: MutationQueueStatus, over: { errorCode?: string; retryCount?: number } = {}) {
    const now = new Date().toISOString();
    await getDatabase().mutationQueue.add({
        deviceId: mutationQueue.getDeviceId(), clientRequestId, clientCommandId: clientRequestId, mutationType, payload,
        status, createdAt: now, updatedAt: now, retryCount: over.retryCount ?? 0, ...(over.errorCode ? { errorCode: over.errorCode } : {}),
    });
}

beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });

describe('B001 - "same purchase" names the kept entry and is not done until the server has done it', () => {
    it('queues the correction with duplicateOfCostEntryId, which the contract accepts', async () => {
        await spokenAndBill();
        const row = await keepSpoken();
        expect(row.payload).toMatchObject({ costEntryId: BILLED, correctedAmount: 0, duplicateOfCostEntryId: SPOKEN });
        expect(validatePayload(SyncMutationName.CorrectCostEntry, row.payload).ok).toBe(true);
    });

    it('while it is only waiting: both entries still count everywhere, and the pair says it is waiting', async () => {
        await spokenAndBill();
        await financeService.refreshFromPhone();
        await keepSpoken();
        expect(financeSelectors.getTotalCost()).toBe(1800);
        expect(await amountOf(BILLED)).toBe(900);
        expect(countedElsewhere((await snapshot()).byId.get(BILLED)!)).toBeNull();
        expect((await repeats())[0]).toMatchObject({ state: 'sending' });
    });

    it.each([
        ['refused for good', async (id: number) => mutationQueue.markRejectedUserReview(id, 'refused', 'ShramSafal.CostEntryNotFound')],
        ['refused once, to be retried', async (id: number) => { await mutationQueue.markFailed(id, 'refused', 'REJECTION'); }],
    ])('%s: reads as not done, and answering again sends it again at once', async (_name, refuse) => {
        await spokenAndBill();
        const row = await keepSpoken();
        await refuse(row.id as number);

        expect(await amountOf(BILLED)).toBe(900);
        const [pair] = await repeats();
        expect(pair).toMatchObject({ state: 'failed' });

        await keepOne(pair, pair.kept!);
        const rows = await corrections();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ status: 'PENDING' });
        expect(rows[0].nextRetryAfterMs).toBeUndefined();
        expect((await repeats())[0]).toMatchObject({ state: 'sending' });
    });

    it('applied by the server: only now is the other entry counted in the kept one', async () => {
        await spokenAndBill();
        const row = await keepSpoken();
        await mutationQueue.markApplied(row.id as number);
        expect(await amountOf(BILLED)).toBe(0);
        expect(countedElsewhere((await snapshot()).byId.get(BILLED)!)).toEqual([SPOKEN]);
        expect(await repeats()).toEqual([]);
        expect(billOf(await snapshot(), SPOKEN)?.photos.map(p => p.id)).toEqual([PHOTO_1]);
    });

    it('"two separate" after a refusal drops the refused answer, so nothing can send it later', async () => {
        await spokenAndBill();
        const row = await keepSpoken();
        await mutationQueue.markFailed(row.id as number, 'refused', 'REJECTION');
        await keepBoth((await repeats())[0]);
        expect((await corrections())[0].status).toBe('REJECTED_DROPPED');
        expect(await repeats()).toEqual([]);
    });

    it('no other door writes a ₹0 correction without naming the kept entry', () => {
        expect('markAsDuplicate' in financeCommandService).toBe(false);
    });
});

describe('B002 - a correction the server has not taken changes no figure', () => {
    it.each(['FAILED', 'REJECTED_USER_REVIEW'] as const)('a %s correction is not applied to the money facts', async status => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedQueueRow(SyncMutationName.CorrectCostEntry, {
            costEntryId: WAGES, financeCorrectionId: '90000000-0000-4000-8000-000000000001', correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction',
        }, status);
        // The server's refusal is charged. (Second review, finding 2: a FAILED row with nothing charged only waited for
        // signal, and counts as waiting - `reviewRound2.test.ts`.)
        await getDatabase().mutationQueue.toCollection().modify({ retryCount: 1 });
        expect(await amountOf(WAGES)).toBe(1000);
        expect((await shared())[0]).toMatchObject({ amount: 1000, state: 'pending' });
    });

    it('his own correction still waiting to go is counted, as the finance pages count it', async () => {
        await seedServerMoney({ id: WAGES, amount: 1000 });
        await seedQueueRow(SyncMutationName.CorrectCostEntry, {
            costEntryId: WAGES, financeCorrectionId: '90000000-0000-4000-8000-000000000001', correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction',
        }, 'PENDING');
        expect(await amountOf(WAGES)).toBe(600);
    });
});

describe('B003 - a repeat is asked only on real evidence', () => {
    const two = async (a: Record<string, unknown>, b: Record<string, unknown>) => {
        await seedServerMoney({ id: OTHER_1, amount: 900, createdAt: '2026-10-27T08:00:00Z', ...a });
        await seedServerMoney({ id: OTHER_2, amount: 900, createdAt: '2026-10-27T15:00:00Z', ...b });
    };
    const aBill = async (photo: string, billId: string) => {
        await seedPhoto(photo, 'Bill', 'farm');
        return { description: `${billId}:total`, attachments: [photo] };
    };

    it('two unsorted (इतर) spends with nothing else in common are not asked', async () => {
        await two({ category: 'other', description: 'चहा' }, { category: 'other', description: 'दोरी' });
        expect(await repeats()).toEqual([]);
    });

    it('two tractor hires of the same amount are not asked on the kind alone, even with the same words', async () => {
        await two({ category: 'machinery_rent', description: 'ट्रॅक्टर भाडे' }, { category: 'machinery_rent', description: 'ट्रॅक्टर भाडे' });
        expect(await repeats()).toEqual([]);
    });

    it('"फवारणी मजुरी" is not "फवारणी औषध", from a bill or not', async () => {
        await two({ category: 'labour_misc', description: 'फवारणी मजुरी' }, { category: 'pesticide', description: 'फवारणी औषध' });
        expect(await repeats()).toEqual([]);
        await clearPhone();
        await two({ category: 'labour_misc', description: 'फवारणी मजुरी' }, { category: 'pesticide', ...(await aBill(PHOTO_1, BILL_1)) });
        expect(await repeats()).toEqual([]);
    });

    it('two bills are one purchase only when the same shop is on both', async () => {
        await two(
            { category: 'fertilizer', vendorName: 'कृषी केंद्र', ...(await aBill(PHOTO_1, BILL_1)) },
            { category: 'fertilizer', vendorName: 'शेतकरी भांडार', ...(await aBill(PHOTO_2, BILL_2)) },
        );
        expect(await repeats()).toEqual([]);
        await clearPhone();
        await two(
            { category: 'fertilizer', vendorName: 'कृषी केंद्र', ...(await aBill(PHOTO_1, BILL_1)) },
            { category: 'fertilizer', vendorName: 'कृषी  केंद्र ', ...(await aBill(PHOTO_2, BILL_2)) },
        );
        expect(await repeats()).toHaveLength(1);
    });

    it('a bill against a spoken spend of a plainly different kind is not asked', async () => {
        await two({ category: 'machinery_rent', description: 'ट्रॅक्टर' }, { category: 'other', ...(await aBill(PHOTO_1, BILL_1)) });
        expect(await repeats()).toEqual([]);
    });

    it('still asked: a bill against a spoken input or unsorted spend of the same day and amount', async () => {
        await two({ category: 'other', description: 'युरिया' }, { category: 'fertilizer', ...(await aBill(PHOTO_1, BILL_1)) });
        expect(await repeats()).toHaveLength(1);
    });
});

describe('B004 - money the server refused is not on the books', () => {
    it.each([
        ['refused for good', 'REJECTED_USER_REVIEW' as const, 0],
        ['given up after its tries', 'FAILED' as const, 5],
    ])('an add %s is not among the money facts', async (_name, status, retryCount) => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedQueuedMoney({ id: WAGES, amount: 1000 }, status);
        await getDatabase().mutationQueue.toCollection().modify({ retryCount });
        expect((await snapshot()).facts).toEqual([]);
        expect(await shared()).toEqual([]);
    });

    it('an add that is only waiting, or whose copy the server holds, still counts', async () => {
        await seedQueuedMoney({ id: WAGES, amount: 1000 }, 'FAILED');
        expect(await amountOf(WAGES)).toBe(1000);
        await seedServerMoney({ id: BILLED, amount: 500 });
        await seedQueuedMoney({ id: BILLED, amount: 500 }, 'REJECTED_USER_REVIEW');
        expect(await amountOf(BILLED)).toBe(500);
    });
});

describe('B005 - the entry carrying the plots is never dropped without saying', () => {
    it('a split the server holds: only the split entry can be the one kept', async () => {
        await spokenAndBill(THREE);
        await seedDayLedger(SPOKEN, [[PLOT_A, 500], [PLOT_B, 300], [PLOT_C, 100]]);
        const [pair] = await repeats();
        const billSide = pair.earlier.entryIds[0] === BILLED ? 'earlier' : 'newer';
        await expect(keepOne(pair, billSide)).rejects.toThrow('The entry carrying the plots must be the one kept.');
        expect(await corrections()).toEqual([]);
        await keepSpoken();
        expect((await corrections())[0].payload).toMatchObject({ costEntryId: BILLED, duplicateOfCostEntryId: SPOKEN });
    });

    it('several plots waiting for their split: the bill with no plot cannot replace them', async () => {
        await spokenAndBill(THREE);
        const [pair] = await repeats();
        const billSide = pair.earlier.entryIds[0] === BILLED ? 'earlier' : 'newer';
        await expect(keepOne(pair, billSide)).rejects.toThrow('The entry carrying the plots must be the one kept.');
    });
});

describe('B006 - what a split reads as', () => {
    const threePlots = async () => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: WAGES, amount: 1000 });
    };
    const sent = (amount = 1000) => ({ costEntryId: WAGES, allocationBasis: 'custom', allocations: splitEqually(amount, THREE) });
    const base = `${SyncMutationName.AllocateGlobalExpense}:${WAGES}`;

    it('the new refusals are final', () => {
        expect(categorizeRejection({ errorCode: 'ShramSafal.SplitAlreadyStands' })).toBe('PERMANENT');
        expect(categorizeRejection({ errorCode: 'ShramSafal.SplitPlotNotInRecord' })).toBe('PERMANENT');
    });

    it('a different split refused because one already stands is not offered again and never reads as done', async () => {
        await threePlots();
        await rowWithStatus(SyncMutationName.AllocateGlobalExpense, base, sent(), 'REJECTED_USER_REVIEW', { errorCode: 'ShramSafal.SplitAlreadyStands' });
        const [expense] = await shared();
        expect(expense.state).toBe('standing');
        await expect(confirmSplit(expense, splitEqually(1000, THREE))).rejects.toThrow('This expense is already split.');
    });

    it('and once the standing split arrives, it is shown with the word that his own was not taken', async () => {
        await threePlots();
        await rowWithStatus(SyncMutationName.AllocateGlobalExpense, base, sent(), 'REJECTED_USER_REVIEW', { errorCode: 'ShramSafal.SplitAlreadyStands' });
        await seedDayLedger(WAGES, [[PLOT_A, 800], [PLOT_B, 100], [PLOT_C, 100]]);
        expect((await shared())[0]).toMatchObject({ state: 'confirmed', ownNotTaken: true });
    });

    it('applied by the server and not back yet: it has reached the server, it is not "still to be sent"', async () => {
        await threePlots();
        await rowWithStatus(SyncMutationName.AllocateGlobalExpense, base, sent(), 'APPLIED');
        expect((await shared())[0].state).toBe('sent');
    });

    it('an expense still held on the phone never makes its split read as refused', async () => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedQueuedMoney({ id: WAGES, amount: 1000 }, 'FAILED');
        await rowWithStatus(SyncMutationName.AllocateGlobalExpense, base, sent(), 'FAILED', { retryCount: 5 });
        expect((await shared())[0].state).not.toBe('refused');
    });

    it('a split left behind by a correction can be made again, as a new request with stated amounts', async () => {
        await threePlots();
        await rowWithStatus(SyncMutationName.AllocateGlobalExpense, base, sent(), 'APPLIED');
        await seedCorrection(WAGES, 600);
        await seedDayLedger(WAGES, []);
        const [expense] = await shared();
        expect(expense).toMatchObject({ state: 'outdated', amount: 600 });

        await confirmSplit(expense, splitEqually(600, THREE));
        const rows = await allocationRows();
        expect(rows).toHaveLength(2);
        const fresh = rows.find(r => r.clientRequestId !== base)!;
        expect(fresh).toMatchObject({ status: 'PENDING', payload: { allocationBasis: 'custom', allocations: splitEqually(600, THREE) } });
        expect((await shared())[0].state).toBe('waiting');

        await mutationQueue.markApplied(fresh.id as number);
        expect((await shared())[0].state).toBe('sent');
    });

    it('the second bill record stays counted once whatever the split reads', async () => {
        await seedRecord(LOG_2, THREE, { labour: [{ id: 'l1', amount: 1000 }] });
        await seedServerMoney({ id: recordMoneyId(LOG_2, 'labour', 'l1'), amount: 1000 });
        await seedDayLedger(recordMoneyId(LOG_2, 'labour', 'l1'), []);
        await financeService.refreshFromPhone();
        expect(financeSelectors.getTotalCost()).toBe(1000);
        expect(THREE.map(plotId => financeSelectors.getTotalCost({ plotId }))).toEqual([0, 0, 0]);
    });
});
