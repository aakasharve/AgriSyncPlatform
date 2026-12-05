/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18, D-19, D-41) - shared seeds for the money-question tests: a phone
 * database holding records, the server's money copies, the outbox, day ledgers and attachments. Test data only.
 */
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import type { MutationQueueStatus } from '../../../../infrastructure/storage/DexieDatabase.types';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { moneyEntryIdFor } from '../../moneyEntryIdentity';
import { recordMoneySourceKey } from '../../recordMoneyLines';
import type { DailyLog } from '../../../../types';

export const FARM = 'f0000000-0000-4000-8000-000000000001';
export const PLOT_A = 'a0000000-0000-4000-8000-00000000000a';
export const PLOT_B = 'b0000000-0000-4000-8000-00000000000b';
export const PLOT_C = 'c0000000-0000-4000-8000-00000000000c';
export const OWNER = 'd0000000-0000-4000-8000-000000000001';
export const LOG_1 = '10000000-0000-4000-8000-000000000001';
export const LOG_2 = '10000000-0000-4000-8000-000000000002';
export const BILL_1 = '20000000-0000-4000-8000-000000000001';
export const PHOTO_1 = '30000000-0000-4000-8000-000000000001';

export const PLOT_NAMES: Record<string, string> = { [PLOT_A]: 'थॉम्पसन', [PLOT_B]: 'सोनाका', [PLOT_C]: 'माणिक' };

/** The money id a record line's money is made under. */
export const recordMoneyId = (logId: string, kind: 'labour' | 'input', lineId: string) =>
    moneyEntryIdFor(recordMoneySourceKey(logId, kind, lineId));

export async function clearPhone(): Promise<void> {
    const db = getDatabase();
    await Promise.all([
        db.logs.clear(), db.costEntries.clear(), db.financeCorrections.clear(), db.mutationQueue.clear(),
        db.dayLedgers.clear(), db.attachments.clear(), db.uploadQueue.clear(), db.appMeta.clear(),
    ]);
}

export interface SeedLine { id: string; amount: number; name?: string }

/** A record on this phone naming `plots`, with priced input lines and labour lines. */
export async function seedRecord(
    id: string,
    plots: readonly string[],
    lines: { labour?: SeedLine[]; inputs?: SeedLine[] },
    date = '2026-10-27',
): Promise<void> {
    const log = {
        id,
        date,
        context: {
            selection: [{
                cropId: 'c1', cropName: 'Grapes',
                selectedPlotIds: [...plots], selectedPlotNames: plots.map(p => PLOT_NAMES[p] ?? 'Unknown Plot'),
            }],
        },
        labour: (lines.labour ?? []).map(l => ({ id: l.id, totalCost: l.amount, activity: l.name ?? 'फवारणी' })),
        inputs: (lines.inputs ?? []).map(l => ({ id: l.id, cost: l.amount, productName: l.name ?? 'युरिया' })),
        machinery: [],
        activityExpenses: [],
        meta: { farmId: FARM, createdByOperatorId: OWNER, createdAtISO: `${date}T06:00:00Z` },
    } as unknown as DailyLog;
    await getDatabase().logs.put({ id, schemaVersion: 1, log, date, isDeleted: 0 });
}

export interface SeedMoney {
    id: string;
    amount: number;
    category?: string;
    description?: string;
    plotId?: string;
    date?: string;
    createdAt?: string;
    attachments?: string[];
    vendorName?: string;
    farmId?: string;
}

/** The server's copy of a money entry, as a pull leaves it. */
export async function seedServerMoney(m: SeedMoney): Promise<void> {
    const date = m.date ?? '2026-10-27';
    const farmId = m.farmId ?? FARM;
    await getDatabase().costEntries.put({
        id: m.id, farmId, updatedAt: `${date}T08:00:00Z`,
        payload: {
            id: m.id, farmId, categoryId: m.category ?? 'labour_misc', description: m.description ?? 'फवारणी',
            amount: m.amount, entryDate: date, createdByUserId: OWNER, createdAtUtc: m.createdAt ?? `${date}T08:00:00Z`,
            direction: 'Expense', ...(m.plotId ? { plotId: m.plotId } : {}),
            ...(m.vendorName ? { vendorName: m.vendorName } : {}),
            ...(m.attachments ? { clientAttachmentIds: m.attachments } : {}),
        },
    });
}

let rows = 0;
export async function seedQueueRow(
    mutationType: string, payload: unknown, status: MutationQueueStatus = 'PENDING', createdAt = new Date().toISOString(),
): Promise<void> {
    rows += 1;
    await getDatabase().mutationQueue.add({
        deviceId: 'dev-1', clientRequestId: `seed-${rows}`, clientCommandId: `seed-${rows}`,
        mutationType, payload, status, createdAt, updatedAt: createdAt, retryCount: 0,
    });
}

/** A money entry this phone queued (`add_cost_entry`) that the server has not sent back yet. */
export async function seedQueuedMoney(m: SeedMoney, status: MutationQueueStatus = 'PENDING'): Promise<void> {
    const date = m.date ?? '2026-10-27';
    await seedQueueRow(SyncMutationName.AddCostEntry, {
        costEntryId: m.id, farmId: m.farmId ?? FARM, categoryId: m.category ?? 'labour_misc',
        description: m.description ?? 'फवारणी', amount: m.amount, currencyCode: 'INR', entryDate: date, direction: 'Expense',
        attachments: m.attachments ?? [], ...(m.plotId ? { plotId: m.plotId } : {}),
        ...(m.vendorName ? { vendorName: m.vendorName } : {}),
    }, status, m.createdAt ?? new Date().toISOString());
}

export async function seedDayLedger(costEntryId: string, shares: [string, number][], createdBy = OWNER): Promise<void> {
    const id = `4${costEntryId.slice(1)}`;
    const payload = {
        id, farmId: FARM, sourceCostEntryId: costEntryId, ledgerDate: '2026-10-27', allocationBasis: 'custom',
        createdByUserId: createdBy, createdAtUtc: '2026-10-28T05:00:00Z', modifiedAtUtc: '2026-10-28T05:00:00Z',
        allocations: shares.map(([plotId, allocatedAmount], i) => ({
            id: `a${i}`, plotId, allocatedAmount, currencyCode: 'INR', allocatedAtUtc: '2026-10-28T05:00:00Z',
        })),
    };
    await getDatabase().dayLedgers.put({ id, farmId: FARM, dateKey: '2026-10-27', payload, updatedAt: payload.createdAtUtc });
}

export async function seedCorrection(costEntryId: string, amount: number, reason = 'Owner correction'): Promise<void> {
    const id = `5${costEntryId.slice(1)}`;
    await getDatabase().financeCorrections.put({
        id, costEntryId, updatedAt: '2026-10-29T05:00:00Z',
        payload: { id, costEntryId, correctedAmount: amount, reason, correctedByUserId: OWNER, correctedAtUtc: '2026-10-29T05:00:00Z' },
    });
}

export async function seedPhoto(id: string, linkedEntityType: string, linkedEntityId: string, status: 'pending' | 'uploaded' | 'failed' = 'uploaded'): Promise<void> {
    await getDatabase().attachments.put({
        id, farmId: FARM, linkedEntityType, linkedEntityId, localPath: '', originalFileName: 'bill.jpg', mimeType: 'image/jpeg',
        sizeBytes: 10, status, createdAt: '2026-10-27T07:00:00Z', updatedAt: '2026-10-27T07:00:00Z', retryCount: 0,
    });
}

export async function queueRows(mutationType: string) {
    return getDatabase().mutationQueue.where('mutationType').equals(mutationType).toArray();
}
