/**
 * register G57 / G60, review fix rounds 1 and 2 - the phone and the server the record-order tests share.
 *
 * Real edit path, move, split, confirm, outbox and BackgroundSyncWorker over fake-indexeddb; the test file mocks only the
 * network boundary. The mocked server judges each mutation in the order it receives it, as the real handlers do (a row's
 * refusal does not stop the rows after it): `MoveDailyLogHandler`, `AllocateGlobalExpenseHandler`, `VerifyLogHandler`
 * (a stated version that moved on is refused) and `MaterialChangeReopen` (a change takes a confirmed record back to Draft).
 */
import { AddCostEntryCommand } from '../../../application/usecases/sync/AddCostEntryCommand';
import { VerifyLogCommand } from '../../../application/usecases/sync/VerifyLogCommand';
import { updateLog } from '../../../application/usecases/UpdateLog';
import { CANE, CROPS, G1, G2, ON_CANE, ON_G1, PROFILE, mixedNote, save } from '../../../domain/logs/__tests__/openPlaceFixtures';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { financeService } from '../../../features/finance/financeService';
import { moneyEntryIdFor } from '../../../features/finance/moneyEntryIdentity';
import { readMoneySnapshot } from '../../../features/finance/questions/moneySnapshot';
import type { Share } from '../../../features/finance/confirmedSplits';
import { confirmSplit, sharedExpensesOf, splitEqually } from '../../../features/finance/questions/sharedExpense';
import { recordMoneyLineKeys, recordMoneySourceKey } from '../../../features/finance/recordMoneyLines';
import { queueSavedEntryMove, type SavedEntryMoveDeps } from '../../../features/logs/components/correction/correctionCapabilities';
import type { DailyLog, LogScope } from '../../../types';
import { getDatabase, resetDatabase, type MutationQueueItem } from '../../storage/DexieDatabase';
import { DexieLogsRepository } from '../../storage/DexieLogsRepository';
import { backgroundSyncWorker } from '../BackgroundSyncWorker';
import { mutationQueue } from '../MutationQueue';
import { MAX_AUTO_RETRY_COUNT } from '../retryCap';
import { SyncMutationName } from '../SyncMutationCatalog';

export const FARM = 'f0000000-0000-4000-8000-000000000001';
export const OWNER = 'f0000000-0000-4000-8000-0000000000aa';
export const TWO_PLOTS = [G1, G2];
export const ON_TWO: LogScope = { selectedPlotIds: TWO_PLOTS, selectedCropIds: ['crop-g'], mode: 'multi', applyPolicy: 'broadcast' };
export const NOT_DECIDED = 'ShramSafal.SplitPlotNotDecided.InvalidCommand';

export const deps: SavedEntryMoveDeps = {
    crops: CROPS,
    profile: PROFILE,
    updateLog: (logId, updates, profile, reason) => updateLog(
        { logId, updatedData: updates, actorId: 'owner', reason }, DexieLogsRepository.getInstance(), profile),
    setHistory: () => undefined,
};

// ---- the server -------------------------------------------------------------------------------------------------------

export interface ServerRecord { version: number; plots: string[]; anchor: string[]; answered: boolean; splitStands: boolean; status: string }
export type Mutation = { clientRequestId: string; mutationType: string; payload: Record<string, unknown> };

export const server = {
    records: new Map<string, ServerRecord>(),
    recordOfMoney: new Map<string, string>(),
    /** money id -> the plot it sits on (`null` = no plot); absent = the money has not arrived. */
    money: new Map<string, string | null>(),
    /** money id -> its amount as the server holds it. */
    amounts: new Map<string, number>(),
    /** money id -> the amount its split divided. */
    splitAmounts: new Map<string, number>(),
    /** mutation type -> the code the server refuses it with, once. */
    refuseOnce: new Map<string, string>(),
    /** mutation type -> this many pushes carrying it get no answer at all (the network drops). */
    dropOnce: new Set<string>(),
    /** What arrived, batch by batch, in order. */
    batches: [] as string[][],
};

const samePlots = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x));
const isUndecided = (r: ServerRecord) => !r.answered && samePlots(r.plots, r.anchor);
const PLACE_NAMES: Record<string, string> = { [G1]: 'G1', [G2]: 'G2', [CANE]: 'CANE' };

function answeredIn(content: unknown): boolean {
    const rows = Object.values((content ?? {}) as Record<string, unknown>)
        .flatMap(v => (Array.isArray(v) ? v : []))
        .filter(v => (v as { placeKind?: string }).placeKind && (v as { placeKind?: string }).placeKind !== 'chosen');
    return rows.length > 0 && rows.every(v => (v as { placeAnswered?: boolean }).placeAnswered === true);
}

function labelOf(m: Mutation): string {
    switch (m.mutationType) {
        case SyncMutationName.AddCostEntry: return 'money';
        case SyncMutationName.ReviseLogContent: return 'edit';
        case SyncMutationName.MoveDailyLog: return `move>${((m.payload.newPlotIds as string[] | undefined) ?? []).map(id => PLACE_NAMES[id] ?? id).join('+') || 'day'}`;
        case SyncMutationName.AllocateGlobalExpense: return 'split';
        case SyncMutationName.CorrectLabourAssignment: return 'count';
        case SyncMutationName.CorrectCostEntry: return 'correction';
        case SyncMutationName.VerifyLogV2: return 'confirm';
        case SyncMutationName.VerifyLog: return `verify:${String(m.payload.status)}`;
        case SyncMutationName.ApproveCostEntry: return 'approve';
        default: return m.mutationType;
    }
}

/** A change of what the record says: its version moves on and an earlier confirmation no longer covers it. */
function changed(record: ServerRecord) {
    record.version += 1;
    record.status = 'Draft';
}

function judge(m: Mutation): { code: string; message?: string } | null {
    const forced = server.refuseOnce.get(m.mutationType);
    if (forced) { server.refuseOnce.delete(m.mutationType); return { code: forced }; }
    const p = m.payload;
    const moneyOf = (logId: string) => [...server.recordOfMoney].filter(([, record]) => record === logId).map(([id]) => id);
    const recordFor = (logId: unknown) => server.records.get(logId as string);
    switch (m.mutationType) {
        case SyncMutationName.AddCostEntry: {
            const record = server.records.get(server.recordOfMoney.get(p.costEntryId as string) ?? '');
            server.money.set(p.costEntryId as string, record && !isUndecided(record) && record.plots.length === 1 ? record.plots[0] : null);
            server.amounts.set(p.costEntryId as string, p.amount as number);
            return null;
        }
        case SyncMutationName.ReviseLogContent: {
            const record = recordFor(p.dailyLogId);
            if (!record) return null;
            changed(record);
            record.answered = record.answered || answeredIn(p.content);
            for (const line of ((p.content as { inputs?: Array<{ id: string; cost?: number }> } | undefined)?.inputs ?? [])) {
                const id = moneyEntryIdFor(recordMoneySourceKey(p.dailyLogId as string, 'input', line.id));
                if (server.money.has(id) && typeof line.cost === 'number') server.amounts.set(id, line.cost);
            }
            return null;
        }
        case SyncMutationName.MoveDailyLog: {
            const record = recordFor(p.dailyLogId);
            const to = (p.newPlotIds as string[] | undefined) ?? [];
            // A day-only move leaves the place as it is.
            if (record && p.newPlotIds === undefined && !p.wholeFarm) { changed(record); return null; }
            if (!record || samePlots(to, record.plots)) return null;
            if ((p.baseVersion as number) < record.version) return { code: 'ShramSafal.LogMoveStale.Conflict' };
            const missing = moneyOf(p.dailyLogId as string).filter(id => !server.money.has(id));
            if (missing.length > 0) return { code: 'ShramSafal.LogMoveMoneyNotFound.Conflict', message: `The money is not here yet. [money:${missing.join(',')}]` };
            if (record.splitStands) return { code: 'ShramSafal.LogMoveMoneyShared.Conflict' };
            record.plots = to;
            changed(record);
            const landed = isUndecided(record) || to.length !== 1 ? null : to[0];
            moneyOf(p.dailyLogId as string).forEach(id => server.money.set(id, landed));
            return null;
        }
        case SyncMutationName.AllocateGlobalExpense: {
            const record = server.records.get(server.recordOfMoney.get(p.costEntryId as string) ?? '');
            if (!server.money.has(p.costEntryId as string) || !record) return { code: 'ShramSafal.CostEntryNotFound' };
            if (isUndecided(record)) return { code: NOT_DECIDED, message: 'This money belongs to an entry whose plot has not been answered.' };
            const divided = (p.allocations as Array<{ amount: number }>).reduce((sum, a) => sum + a.amount, 0);
            if (divided !== server.amounts.get(p.costEntryId as string)) return { code: 'ShramSafal.SplitAmountMismatch.InvalidCommand' };
            record.splitStands = true;
            server.splitAmounts.set(p.costEntryId as string, divided);
            return null;
        }
        case SyncMutationName.CorrectCostEntry:
            server.amounts.set(p.costEntryId as string, p.correctedAmount as number);
            return null;
        case SyncMutationName.VerifyLogV2: {
            const record = recordFor(p.logId);
            if (!record) return { code: 'ShramSafal.DailyLogNotFound' };
            if (p.logVersion !== undefined && p.logVersion !== record.version) return { code: 'ShramSafal.LogVersion.Conflict' };
            record.status = p.decision === 'dispute' ? 'Disputed' : 'Verified';
            return null;
        }
        case SyncMutationName.VerifyLog: {
            const record = recordFor(p.dailyLogId);
            if (!record) return { code: 'ShramSafal.DailyLogNotFound' };
            record.status = String(p.status).replace(/^./, c => c.toUpperCase());
            return null;
        }
        default:
            return null;
    }
}

export function serve(pushBatchMock: { mockImplementation: (impl: (request: { mutations: Mutation[] }) => Promise<unknown>) => unknown }) {
    pushBatchMock.mockImplementation(async (request: { mutations: Mutation[] }) => {
        const dropped = request.mutations.find(m => server.dropOnce.has(m.mutationType));
        if (dropped) {
            server.dropOnce.delete(dropped.mutationType);
            throw new TypeError('Failed to fetch');
        }
        const batch: string[] = [];
        server.batches.push(batch);
        return {
            serverTimeUtc: '2026-11-01T12:00:00.000Z',
            results: request.mutations.map(m => {
                const refusal = judge(m);
                batch.push(refusal ? `${labelOf(m)} refused ${refusal.code.split('.')[1]}` : labelOf(m));
                return {
                    clientRequestId: m.clientRequestId, mutationType: m.mutationType,
                    ...(refusal
                        ? { status: 'failed' as const, errorCode: refusal.code, errorMessage: refusal.message ?? 'refused' }
                        : { status: 'applied' as const, data: m.mutationType === SyncMutationName.MoveDailyLog ? { log: { id: m.payload.dailyLogId }, moneyMoved: [] } : null }),
                };
            }),
        };
    });
}

// ---- the phone --------------------------------------------------------------------------------------------------------

export const network = { online: false };
Object.defineProperty(window.navigator, 'onLine', { get: () => network.online, configurable: true });

/** A fresh phone, offline, and an empty server. */
export async function startAfresh(pushBatchMock: Parameters<typeof serve>[0] & { mockReset: () => unknown }) {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
    network.online = false;
    server.records.clear(); server.recordOfMoney.clear(); server.money.clear(); server.amounts.clear();
    server.splitAmounts.clear(); server.refuseOnce.clear(); server.dropOnce.clear(); server.batches.length = 0;
    pushBatchMock.mockReset();
    serve(pushBatchMock);
    await mutationQueue.setCursor('2026-10-30T00:00:00.000Z');
}

export const rows = async (type?: string): Promise<MutationQueueItem[]> => (await getDatabase().mutationQueue.toArray())
    .filter(r => !type || r.mutationType === type);
export const unfinished = async () => (await rows()).filter(r => r.status === 'PENDING' || r.status === 'SENDING'
    || (r.status === 'FAILED' && r.retryCount < MAX_AUTO_RETRY_COUNT)).map(r => r.mutationType);

/** Back-offs have run out (except on the rows held back), then one real worker cycle. */
export async function cycle(held: readonly string[] = []) {
    network.online = true;
    for (const row of await rows()) {
        if (!held.includes(row.mutationType)) await getDatabase().mutationQueue.update(row.id as number, { nextRetryAfterMs: undefined });
    }
    await backgroundSyncWorker.triggerNow();
}
export const cycles = async (n: number) => { for (let i = 0; i < n; i += 1) await cycle(); };
export const backOff = async (type: string) => {
    for (const row of (await rows(type)).filter(r => r.status !== 'APPLIED')) {
        await getDatabase().mutationQueue.update(row.id as number, { status: 'FAILED', retryCount: 1, nextRetryAfterMs: Date.now() + 3_600_000 });
    }
};

export interface Kept { log: DailyLog; money: string }

/**
 * An entry kept on `scope` with one stated input; the server holds the record, not yet its money. `open`: his words left
 * its plot undecided; otherwise it is on the chosen plot.
 */
export async function keep(scope: LogScope, cost: number, open = true): Promise<Kept> {
    const said = open ? { placeSaid: 'उसाला', placeKind: 'otherPlace', targetPlotName: 'ऊस प्लॉट' } : { placeSaid: 'द्राक्षात', placeKind: 'chosen' };
    const built = save(mixedNote({
        cropActivities: [], irrigation: [], labour: [],
        inputs: [{ id: 'in-open', method: 'Spray', type: 'pesticide', mix: [], productName: 'Solomon', rawProductName: 'सिलोमन', cost, sourceText: 'सिलोमन मारलं', provenanceVerified: true, ...said }],
    }), scope).find(candidate => isOpenPlaceLog(candidate) === open)!;
    const log = { ...built, contentVersion: 1, meta: { ...built.meta, farmId: FARM } } as DailyLog;
    await getDatabase().logs.put({ id: log.id, schemaVersion: 2, log, date: log.date, createdByOperatorId: 'owner', isDeleted: 0 });
    const [line] = recordMoneyLineKeys(log);
    const source = recordMoneySourceKey(log.id, line.kind, line.lineId);
    const money = moneyEntryIdFor(source);
    server.records.set(log.id, { version: 1, plots: [...scope.selectedPlotIds], anchor: [...scope.selectedPlotIds], answered: !open, splitStands: false, status: 'Draft' });
    server.recordOfMoney.set(money, log.id);
    await AddCostEntryCommand.enqueue({
        costEntryId: money, farmId: FARM, categoryId: 'other', description: 'Solomon', amount: cost, currencyCode: 'INR',
        entryDate: log.date, direction: 'Expense', attachments: [],
    }, { moneySource: source });
    await financeService.refreshFromPhone();
    return { log, money };
}

/** A record on its chosen plot, already on the server with its money, version 1, nothing unsent. */
export async function synced(scope: LogScope = ON_G1, cost = 800): Promise<Kept> {
    const kept = await keep(scope, cost, false);
    await cycle();
    network.online = false;
    server.batches.length = 0;
    return kept;
}

export const phoneLog = async (id: string): Promise<DailyLog> => (await getDatabase().logs.get(id))!.log as DailyLog;
export const sharedExpense = async (money: string) => sharedExpensesOf(await readMoneySnapshot()).find(x => x.costEntryId === money)!;
export const splitNow = async (money: string, shares?: Share[]) => confirmSplit(await sharedExpense(money), shares ?? splitEqually(3000, TWO_PLOTS));
export const awayAndBack = async (log: DailyLog) => queueSavedEntryMove(await queueSavedEntryMove(log, { scope: ON_CANE }, deps), { scope: ON_G1 }, deps);

/** A work line changed and saved through the real edit path. */
export async function changeWork(log: DailyLog, productName = 'Confidor') {
    const now = await phoneLog(log.id);
    const inputs = (now.inputs ?? []).map(input => ({ ...input, productName }));
    const result = await updateLog({ logId: log.id, updatedData: { inputs }, actorId: 'owner', reason: 'चूक' }, DexieLogsRepository.getInstance(), PROFILE);
    if (!result.success || !result.log) throw new Error(result.error ?? 'edit not saved');
    return result.log;
}

/** The price of the record's input changed and saved through the real edit path. */
export async function changePrice(log: DailyLog, cost: number) {
    const now = await phoneLog(log.id);
    const inputs = (now.inputs ?? []).map(input => ({ ...input, cost }));
    const result = await updateLog({ logId: log.id, updatedData: { inputs }, actorId: 'owner', reason: 'चूक' }, DexieLogsRepository.getInstance(), PROFILE);
    if (!result.success || !result.log) throw new Error(result.error ?? 'edit not saved');
    return result.log;
}

/** "पक्कं आहे" / मंजूर on the version the screen shows. */
export const confirmSeen = async (logId: string) => VerifyLogCommand.enqueueOwnerConfirmation(logId, {
    verifierUserId: OWNER, reviewBasis: 'read', logVersion: (await phoneLog(logId)).contentVersion,
});
