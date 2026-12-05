// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY, second independent review - an empty or zero amount is never a correction; his own
 * correction counts the same everywhere while it waits and nowhere once the server did not take it; two wages are never
 * asked as one purchase; a "same purchase" answer can be given again; an entry on its way to nothing is never the one
 * kept; a split left behind can be made again; every server refusal of money is final.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueStatus } from '../../../../infrastructure/storage/DexieDatabase.types';
import { mutationQueue } from '../../../../infrastructure/sync/MutationQueue';
import { categorizeRejection } from '../../../../infrastructure/sync/RejectionPolicy';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { ConflictResolutionService } from '../../../sync/conflict/ConflictResolutionService';
import { financeCommandService } from '../../financeCommandService';
import { financeSelectors } from '../../financeSelectors';
import { financeService } from '../../financeService';
import { readMoneySnapshot } from '../moneySnapshot';
import { noteServerRepeatFlag } from '../questionMarks';
import { keepOne, pairOf, possibleRepeatsOf, sameAsCandidates } from '../possibleRepeat';
import { confirmSplit, sharedExpensesOf, splitEqually } from '../sharedExpense';
import {
    LOG_1, PHOTO_1, PLOT_A, PLOT_B, PLOT_C, clearPhone, queueRows, recordMoneyId, seedDayLedger, seedPhoto,
    seedRecord, seedServerMoney,
} from './seed';

const THREE = [PLOT_A, PLOT_B, PLOT_C];
const SPOKEN = recordMoneyId(LOG_1, 'input', 'i1');
const WAGES = recordMoneyId(LOG_1, 'labour', 'l1');
const BILLED = '60000000-0000-4000-8000-000000000001';
const A = '60000000-0000-4000-8000-0000000000a1';
const B = '60000000-0000-4000-8000-0000000000b1';
const C = '60000000-0000-4000-8000-0000000000c1';
const MINE = '90000000-0000-4000-8000-000000000001';

const BILL_A = '20000000-0000-4000-8000-0000000000a0';
const BILL_B = '20000000-0000-4000-8000-0000000000b0';
const PHOTO_B = '30000000-0000-4000-8000-0000000000b0';
const K1 = '60000000-0000-4000-8000-000000000101';
const K2 = '60000000-0000-4000-8000-000000000102';
const B1 = '60000000-0000-4000-8000-000000000201';
const B2 = '60000000-0000-4000-8000-000000000202';
const LINE_1 = '40000000-0000-4000-8000-000000000001';
const LINE_2 = '40000000-0000-4000-8000-000000000002';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const snapshot = () => readMoneySnapshot();
const repeats = async () => possibleRepeatsOf(await snapshot());
const shared = async () => sharedExpensesOf(await snapshot());
const amountOf = async (id: string) => (await snapshot()).byId.get(id)?.effectiveAmount;
const corrections = () => queueRows(SyncMutationName.CorrectCostEntry);
const allocationRows = () => queueRows(SyncMutationName.AllocateGlobalExpense);
const total = () => financeSelectors.peekEffectiveMoneyEvents().reduce((s, e) => s + e.effectiveAmount, 0);
const mark = (id: string) => financeService.peekCorrectionMarks?.().get(id);

async function row(mutationType: string, clientRequestId: string, payload: unknown, status: MutationQueueStatus, retryCount = 0) {
    const now = new Date().toISOString();
    await getDatabase().mutationQueue.add({
        deviceId: mutationQueue.getDeviceId(), clientRequestId, clientCommandId: clientRequestId, mutationType, payload,
        status, createdAt: now, updatedAt: now, retryCount,
    });
}

const myCorrection = (status: MutationQueueStatus, retryCount = 0, over: Record<string, unknown> = {}) => row(
    SyncMutationName.CorrectCostEntry, `${SyncMutationName.CorrectCostEntry}:${MINE}`,
    { costEntryId: A, financeCorrectionId: MINE, correctedAmount: 600, currencyCode: 'INR', reason: 'Owner correction', ...over },
    status, retryCount,
);

async function serverCorrection(id: string, costEntryId: string, correctedAmount: number, correctedAtUtc: string, reason = 'Owner correction') {
    await getDatabase().financeCorrections.put({
        id, costEntryId, updatedAt: correctedAtUtc,
        payload: { id, costEntryId, correctedAmount, reason, correctedByUserId: 'u', correctedAtUtc },
    });
}

beforeEach(async () => { await clearPhone(); await financeService.refreshFromPhone(); });

describe('finding 1 - an empty or zero amount is never a correction', () => {
    it.each([0, -5, Number.NaN])('%s is refused here: nothing is queued and nothing changes', async amount => {
        await seedServerMoney({ id: A, amount: 900 });
        await financeService.refreshFromPhone();
        expect(() => financeCommandService.applyAdjustment({
            adjustsMoneyEventId: A, correctedFields: { amount }, reason: 'Owner correction', correctedByUserId: 'owner',
        })).toThrow('A correction must state an amount above zero.');
        await sleep(100);
        expect(await corrections()).toEqual([]);
        expect(total()).toBe(900);
    });

    it('a correction the server refuses stops counting at once, with no read asked for, and is marked', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await financeService.refreshFromPhone();
        financeCommandService.applyAdjustment({ adjustsMoneyEventId: A, correctedFields: { amount: 600 }, reason: 'Owner correction', correctedByUserId: 'owner' });
        expect(total()).toBe(600);
        await vi.waitFor(async () => expect(await corrections()).toHaveLength(1));
        const [sent] = await corrections();

        await mutationQueue.markRejectedUserReview(sent.id as number, 'refused', 'ShramSafal.BillPrice.Conflict');

        await vi.waitFor(() => expect(total()).toBe(900), { timeout: 3000 });
        expect(mark(A)).toBe('refused');
        expect(await amountOf(A)).toBe(900);
    });
});

describe('finding 2 - his own correction counts the same everywhere', () => {
    it.each([
        ['still waiting to go', 'PENDING' as const, 0],
        ['being sent', 'SENDING' as const, 0],
        ['that only waited for signal (nothing charged)', 'FAILED' as const, 0],
    ])('one %s counts on the pages as in the questions, and is marked waiting', async (_name, status, retries) => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection(status, retries);
        await financeService.refreshFromPhone();
        expect(total()).toBe(600);
        expect(await amountOf(A)).toBe(600);
        expect(mark(A)).toBe('waiting');
    });

    it.each([
        ['the server refused once and will be asked again', 'FAILED' as const, 1],
        ['out of tries', 'FAILED' as const, 5],
        ['refused for good', 'REJECTED_USER_REVIEW' as const, 1],
    ])('one %s counts nowhere, and is marked refused', async (_name, status, retries) => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection(status, retries);
        await financeService.refreshFromPhone();
        expect(total()).toBe(900);
        expect(await amountOf(A)).toBe(900);
        expect(mark(A)).toBe('refused');
    });

    it('a pull that lands while it waits does not drop it', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection('PENDING');
        await financeService.refreshFromPhone();
        const held = await getDatabase().costEntries.get(A);
        window.dispatchEvent(new CustomEvent('agrisync:finance-sync-payload', { detail: { costEntries: [held!.payload], corrections: [] } }));
        await sleep(200);
        expect(total()).toBe(600);
    });

    it('applied by the server and not pulled back yet: it counts, with no mark', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection('APPLIED');
        await financeService.refreshFromPhone();
        expect(total()).toBe(600);
        expect(mark(A)).toBeUndefined();
    });

    it('taken back by him: it counts nowhere and leaves no mark', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection('REJECTED_DROPPED', 1);
        await financeService.refreshFromPhone();
        expect(total()).toBe(900);
        expect(mark(A)).toBeUndefined();
    });

    it('a refused one that a later correction replaced leaves no mark', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await myCorrection('REJECTED_USER_REVIEW', 1);
        await serverCorrection('90000000-0000-4000-8000-000000000002', A, 700, new Date(Date.now() + 60_000).toISOString());
        await financeService.refreshFromPhone();
        expect(total()).toBe(700);
        expect(mark(A)).toBeUndefined();
    });

    it('a "same purchase" answer still waiting counts nowhere on the pages either', async () => {
        await seedServerMoney({ id: A, amount: 900 });
        await seedServerMoney({ id: B, amount: 900 });
        await myCorrection('PENDING', 0, { correctedAmount: 0, duplicateOfCostEntryId: B, reason: `Duplicate of ${B}` });
        await financeService.refreshFromPhone();
        expect(total()).toBe(1800);
        expect(mark(A)).toBeUndefined();
    });
});

describe('finding 3 - wages are never asked as one purchase', () => {
    const twoOf = async (category: string) => {
        const first = new Date(Date.now() - 30 * 60_000).toISOString();
        const second = new Date(Date.now() - 20 * 60_000).toISOString();
        await seedServerMoney({ id: A, amount: 400, category, plotId: PLOT_A, createdAt: first });
        await seedServerMoney({ id: B, amount: 400, category, plotId: PLOT_A, createdAt: second });
        await noteServerRepeatFlag({ costEntryId: B }, { isPotentialDuplicate: true });
    };

    it('two workers each paid ₹400, flagged by the server: no question', async () => {
        await twoOf('labour_misc');
        expect(await repeats()).toEqual([]);
    });

    it('the server flag still asks about two inputs', async () => {
        await twoOf('fertilizer');
        expect(await repeats()).toMatchObject([{ serverFlagged: true, state: 'asking' }]);
    });
});

/** Two bills from one shop with the same two lines. */
async function twoBills() {
    const bill = async (billId: string, photo: string, ids: [string, string], createdAt: string) => {
        await seedPhoto(photo, 'Bill', 'farm');
        const lines: [string, number, string][] = [[ids[0], 600, LINE_1], [ids[1], 300, LINE_2]];
        for (const [id, amount, line] of lines) {
            await seedServerMoney({ id, amount, category: 'fertilizer', description: `${billId}:${line}`, attachments: [photo], vendorName: 'कृषी केंद्र', createdAt });
        }
    };
    await bill(BILL_A, PHOTO_1, [K1, K2], '2026-10-27T08:00:00Z');
    await bill(BILL_B, PHOTO_B, [B1, B2], '2026-10-27T09:00:00Z');
}

const aboutBothBills = async () => (await repeats()).find(p => p.earlier.entryIds.length === 2 && p.newer.entryIds.length === 2)!;
const rowsFor = async (id: string) => (await corrections()).filter(r => (r.payload as { costEntryId: string }).costEntryId === id);

describe('finding 6 - a partly refused answer for a bill of several lines can be given again', () => {
    it('keeps one request per line, reads as waiting again, and leaves nothing refused behind once done', async () => {
        await twoBills();
        await keepOne(await aboutBothBills(), 'earlier');
        const [first] = await rowsFor(B1);
        const [second] = await rowsFor(B2);
        await mutationQueue.markApplied(first.id as number);
        await mutationQueue.markRejectedUserReview(second.id as number, 'refused', 'ShramSafal.InvalidCommand');

        const left = await repeats();
        expect(left).toMatchObject([{ state: 'failed' }]);
        const failed = left[0];
        expect(failed[failed.kept!].entryIds).toEqual([K1, K2]);

        await keepOne(failed, failed.kept!);
        expect(await rowsFor(B2)).toMatchObject([{ status: 'PENDING', clientRequestId: second.clientRequestId }]);
        expect(await repeats()).toMatchObject([{ state: 'sending' }]);

        await mutationQueue.markApplied((await rowsFor(B2))[0].id as number);
        expect(await repeats()).toEqual([]);
        expect((await corrections()).map(r => r.status)).toEqual(['APPLIED', 'APPLIED']);
    });
});

async function spokenAndBill() {
    await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }] });
    await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer', description: 'युरिया', createdAt: '2026-10-27T08:00:00Z' });
    await seedPhoto(PHOTO_1, 'Bill', 'farm');
    await seedServerMoney({ id: BILLED, amount: 900, category: 'fertilizer', description: `${BILL_A}:total`, attachments: [PHOTO_1], createdAt: '2026-10-27T09:00:00Z' });
}

const keepSpoken = async () => {
    const [pair] = await repeats();
    await keepOne(pair, pair.earlier.entryIds[0] === SPOKEN ? 'earlier' : 'newer');
};

describe('finding 7 - the same pair answered again after it was done', () => {
    it('queues a new correction once the entry was corrected back up', async () => {
        await spokenAndBill();
        await keepSpoken();
        const [done] = await corrections();
        await mutationQueue.markApplied(done.id as number);
        const doneId = (done.payload as { financeCorrectionId: string }).financeCorrectionId;
        await serverCorrection(doneId, BILLED, 0, '2026-10-28T05:00:00Z', `Duplicate of ${SPOKEN}`);
        await serverCorrection('90000000-0000-4000-8000-000000000009', BILLED, 900, '2026-10-29T05:00:00Z');

        await keepSpoken();
        const rows = await corrections();
        expect(rows).toHaveLength(2);
        expect(rows.filter(r => r.status === 'PENDING')).toHaveLength(1);
        expect((await repeats())[0]).toMatchObject({ state: 'sending' });
    });

    it('a second tap on the same answer still queues once', async () => {
        await spokenAndBill();
        const [pair] = await repeats();
        const keep = pair.earlier.entryIds[0] === SPOKEN ? 'earlier' : 'newer';
        await keepOne(pair, keep);
        await keepOne(pair, keep);
        expect(await corrections()).toHaveLength(1);
    });
});

describe('finding 8 - an entry on its way to nothing is never the one kept', () => {
    const three = async () => {
        await seedServerMoney({ id: A, amount: 900, category: 'fuel', createdAt: '2026-10-27T08:00:00Z' });
        await seedServerMoney({ id: B, amount: 900, category: 'fuel', createdAt: '2026-10-27T09:00:00Z' });
        await seedServerMoney({ id: C, amount: 900, category: 'fuel', createdAt: '2026-10-27T10:00:00Z' });
    };
    const named = async (one: string, other: string) => pairOf(await snapshot(), [one], [other])!;

    it('A repeats B, B repeats C: C cannot then be said to repeat A', async () => {
        await three();
        await keepOne(await named(A, B), 'newer');
        await keepOne(await named(B, C), 'newer');
        await expect(keepOne(await named(A, C), 'earlier')).rejects.toThrow('The entry that is being removed cannot be the one kept.');
        expect(await corrections()).toHaveLength(2);
    });

    it('the other way round is still his to change: the unsent answer is taken back', async () => {
        await three();
        await keepOne(await named(A, B), 'newer');
        await keepOne(await named(A, B), 'earlier');
        const live = (await corrections()).filter(r => r.status === 'PENDING');
        expect(live.map(r => (r.payload as { costEntryId: string }).costEntryId)).toEqual([B]);
    });

    it('the list to name from leaves out an entry on its way to nothing, and offers it again once refused', async () => {
        await three();
        await keepOne(await named(A, B), 'newer');
        expect(sameAsCandidates(await snapshot(), C).map(f => f.event.id)).toEqual([B]);
        const [sent] = await corrections();
        await mutationQueue.markRejectedUserReview(sent.id as number, 'refused', 'ShramSafal.DuplicateOfNotCounted.InvalidCommand');
        expect(sameAsCandidates(await snapshot(), C).map(f => f.event.id).sort()).toEqual([A, B]);
    });

    it('a pair holding an entry that is on its way to nothing is not asked', async () => {
        await spokenAndBill();
        const SECOND_SPOKEN = '60000000-0000-4000-8000-0000000000d1';
        await seedServerMoney({ id: SECOND_SPOKEN, amount: 900, category: 'fertilizer', description: 'सुफला', createdAt: '2026-10-27T10:00:00Z' });
        expect(await repeats()).toHaveLength(2);
        const withSpoken = (await repeats()).find(p => [...p.earlier.entryIds, ...p.newer.entryIds].includes(SPOKEN))!;
        await keepOne(withSpoken, withSpoken.earlier.entryIds[0] === SPOKEN ? 'earlier' : 'newer');
        const after = await repeats();
        expect(after).toMatchObject([{ state: 'sending' }]);
    });
});

describe('finding 9 - a split left behind never reads as reached', () => {
    const threePlots = async () => {
        await seedRecord(LOG_1, THREE, { labour: [{ id: 'l1', amount: 3000 }] });
        await seedServerMoney({ id: WAGES, amount: 3000 });
    };
    const splitAndApply = async () => {
        const [expense] = await shared();
        await confirmSplit(expense, splitEqually(3000, THREE));
        const [sent] = await allocationRows();
        await mutationQueue.markApplied(sent.id as number);
        expect((await shared())[0].state).toBe('sent');
    };
    const movedAwayAndBack = async () => {
        await serverCorrection('90000000-0000-4000-8000-000000000011', WAGES, 2500, '2026-10-28T05:00:00Z');
        await serverCorrection('90000000-0000-4000-8000-000000000012', WAGES, 3000, '2026-10-29T05:00:00Z');
    };

    it.each([
        ['the server sends the split with no lines', true],
        ['no split has come back from the server', false],
    ])('amount moved away and back, %s: it can be split again, as a new request', async (_name, ledger) => {
        await threePlots();
        await splitAndApply();
        await movedAwayAndBack();
        if (ledger) await seedDayLedger(WAGES, []);

        const [expense] = await shared();
        expect(expense).toMatchObject({ amount: 3000, state: 'outdated' });
        await confirmSplit(expense, splitEqually(3000, THREE));
        const rows = await allocationRows();
        expect(rows.map(r => r.status).sort()).toEqual(['APPLIED', 'PENDING']);
        expect(new Set(rows.map(r => r.clientRequestId)).size).toBe(2);
        expect((await shared())[0].state).toBe('waiting');
    });

    it('a different split is never silently dropped under a request still waiting', async () => {
        await threePlots();
        const [expense] = await shared();
        await confirmSplit(expense, splitEqually(3000, THREE));
        const other = [{ plotId: PLOT_A, amount: 2000 }, { plotId: PLOT_B, amount: 500 }, { plotId: PLOT_C, amount: 500 }];
        // A sheet opened before the first send, confirmed after it.
        await confirmSplit(expense, other);
        const live = (await allocationRows()).filter(r => r.status === 'PENDING');
        expect(live).toMatchObject([{ payload: { allocations: other } }]);
    });
});

describe('finding 11 - every server refusal of money is final', () => {
    it.each([
        'ShramSafal.InvalidCommand',
        'ShramSafal.InvalidAmount',
        'ShramSafal.CostEntryNotFound',
        'ShramSafal.DuplicateOfNotCounted.InvalidCommand',
        'ShramSafal.SplitAlreadyStands',
        'ShramSafal.SplitPlotNotInRecord.InvalidCommand',
        'ShramSafal.SplitMustBeStated.InvalidCommand',
        'ShramSafal.BillPrice.Conflict',
    ])('%s', errorCode => {
        expect(categorizeRejection({ errorCode, errorMessage: 'refused' })).toBe('PERMANENT');
    });

    it('a split refused for a plot outside the record is said in words, under the code the server sends', async () => {
        await row(SyncMutationName.AllocateGlobalExpense, 'split-x', { costEntryId: A }, 'REJECTED_USER_REVIEW', 1);
        const [held] = await allocationRows();
        await getDatabase().mutationQueue.update(held.id as number, { errorCode: 'ShramSafal.SplitPlotNotInRecord.InvalidCommand', lastError: 'refused' });
        const [listed] = await ConflictResolutionService.list('mr');
        expect(listed.hint).toContain('या नोंदीत नसलेला प्लॉट होता');
    });
});
