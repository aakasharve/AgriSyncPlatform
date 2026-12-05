// @vitest-environment jsdom
/**
 * spec: plr-d10 lane G-MONEY (founder D-19, D-41) - "बिल पाहा" opens the bill that belongs to an entry; all lines of
 * one bill open the same record; a bill attached later to a spoken purchase uses the existing attachment mechanism and
 * creates no second expense and changes no amount.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));
vi.mock('../../../../infrastructure/sync/AttachmentUploadWorker', () => ({ attachmentUploadWorker: { triggerNow: vi.fn() } }));

import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { attachBillLater, billOf, mayAttachBill, uploadStateOf } from '../entryBills';
import { readMoneySnapshot } from '../moneySnapshot';
import {
    BILL_1, FARM, LOG_1, PHOTO_1, PLOT_A, clearPhone, queueRows, recordMoneyId, seedCorrection, seedPhoto,
    seedQueuedMoney, seedRecord, seedServerMoney,
} from './seed';

const SPOKEN = recordMoneyId(LOG_1, 'input', 'i1');
const LINE_1 = '60000000-0000-4000-8000-000000000001';
const LINE_2 = '60000000-0000-4000-8000-000000000002';

const files = {
    saveFile: vi.fn(async () => 'blob:local-bill'),
    pickFile: vi.fn(),
};
const photo = () => new File([new Uint8Array([1, 2, 3])], 'pavti.jpg', { type: 'image/jpeg' });

beforeEach(async () => { await clearPhone(); vi.clearAllMocks(); });

describe('the bill of an entry', () => {
    it('every line of one bill opens the same photo and the same lines', async () => {
        await seedPhoto(PHOTO_1, 'Bill', FARM);
        await seedServerMoney({ id: LINE_1, amount: 500, category: 'fertilizer', description: `${BILL_1}:a`, attachments: [PHOTO_1] });
        await seedServerMoney({ id: LINE_2, amount: 400, category: 'pesticide', description: `${BILL_1}:b`, attachments: [PHOTO_1] });
        const snapshot = await readMoneySnapshot();
        for (const id of [LINE_1, LINE_2]) {
            const bill = billOf(snapshot, id)!;
            expect(bill.photos.map(p => p.id)).toEqual([PHOTO_1]);
            expect(bill.facts.map(f => f.event.id).sort()).toEqual([LINE_1, LINE_2]);
        }
    });

    it('an ordinary farm photo is not called a bill, and a spoken purchase with none has none', async () => {
        await seedPhoto(PHOTO_1, 'Farm', FARM);
        await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }] });
        await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer' });
        expect(billOf(await readMoneySnapshot(), SPOKEN)).toBeNull();
    });

    it('a bill counted in another entry (same purchase) opens from the kept entry - the photo is never lost', async () => {
        await seedPhoto(PHOTO_1, 'Bill', FARM);
        await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer' });
        await seedServerMoney({ id: LINE_1, amount: 900, category: 'fertilizer', description: `${BILL_1}:total`, attachments: [PHOTO_1] });
        await seedCorrection(LINE_1, 0, `Duplicate of ${SPOKEN}`);
        const bill = billOf(await readMoneySnapshot(), SPOKEN)!;
        expect(bill.photos.map(p => p.id)).toEqual([PHOTO_1]);
    });

    it('says honestly where the photo is', () => {
        expect(uploadStateOf({ status: 'pending' })).toBe('on-phone');
        expect(uploadStateOf({ status: 'uploading' })).toBe('on-phone');
        expect(uploadStateOf({ status: 'uploaded' })).toBe('on-server');
        expect(uploadStateOf({ status: 'failed' })).toBe('attention');
    });
});

describe('attaching the bill later to a spoken purchase', () => {
    it('links the photo to that very expense, and makes no new expense and changes no amount', async () => {
        await seedRecord(LOG_1, [PLOT_A], { inputs: [{ id: 'i1', amount: 900 }] });
        await seedServerMoney({ id: SPOKEN, amount: 900, category: 'fertilizer' });
        const fact = (await readMoneySnapshot()).byId.get(SPOKEN)!;
        expect(mayAttachBill(fact)).toBe(true);

        const record = await attachBillLater(fact, photo(), { filesService: files as never });

        expect(record).toMatchObject({ farmId: FARM, linkedEntityType: 'CostEntry', linkedEntityId: SPOKEN, status: 'pending' });
        const [queued] = await queueRows(SyncMutationName.CreateAttachment);
        expect(queued.payload).toMatchObject({ linkedEntityType: 'CostEntry', linkedEntityId: SPOKEN });
        expect(await queueRows(SyncMutationName.AddCostEntry)).toEqual([]);
        expect(await queueRows(SyncMutationName.CorrectCostEntry)).toEqual([]);
        expect(await getDatabase().costEntries.count()).toBe(1);

        const snapshot = await readMoneySnapshot();
        expect(snapshot.byId.get(SPOKEN)!.effectiveAmount).toBe(900);
        expect(billOf(snapshot, SPOKEN)!.photos.map(p => p.id)).toEqual([record.id]);
    });

    it('waits until the server holds the expense (the server refuses a photo for an expense it does not have)', async () => {
        await seedQueuedMoney({ id: SPOKEN, amount: 900, category: 'fertilizer' });
        const fact = (await readMoneySnapshot()).byId.get(SPOKEN)!;
        expect(fact.onServer).toBe(false);
        await expect(attachBillLater(fact, photo(), { filesService: files as never })).rejects.toThrow('The expense has not reached the server yet.');
        expect(await getDatabase().attachments.count()).toBe(0);
    });

    it('wages take no bill', async () => {
        await seedServerMoney({ id: SPOKEN, amount: 900, category: 'labour_misc' });
        expect(mayAttachBill((await readMoneySnapshot()).byId.get(SPOKEN)!)).toBe(false);
    });
});
