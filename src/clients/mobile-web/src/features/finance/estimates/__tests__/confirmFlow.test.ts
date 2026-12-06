// @vitest-environment jsdom
/**
 * S5 stage 1 (D-206) - a confirm through the REAL edit path, end to end on this phone (real `UpdateLog`, real Dexie on fake-indexeddb, the real
 * queue, the real discard and the real pull reconciler; nothing about money is mocked):
 *   - it queues ONE `revise_log_content` whose document carries the new line WITH its mark, and NO money of the phone's own: every total stays
 *     as it was until the server answers (the line is "held");
 *   - a refused confirm reads as refused (the right to check money entries); discarding it takes the line back off the record and the
 *     estimate shows again;
 *   - the mark survives the content document (`logContentPayload`) and a pull of it (`reconcileLogs`).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { updateLog } from '../../../../application/usecases/UpdateLog';
import { DexieLogsRepository } from '../../../../infrastructure/storage/DexieLogsRepository';
import { getDatabase, resetDatabase, type AgriLogDatabase, type DexieLogRecord } from '../../../../infrastructure/storage/DexieDatabase';
import type { QueueRowWithFacts } from '../../../../infrastructure/sync/queueRowFacts';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { takeBackDiscardedEdit } from '../../../sync/conflict/takeBackDiscardedEdit';
import { buildLogContent } from '../../../logs/services/logContentPayload';
import { reconcileLogs } from '../../../sync/pull/reconcilers/logsReconciler';
import type { PlotLookupEntry } from '../../../sync/pull/reconcilers/profileAndCropsReconciler';
import type { DailyLogDto, SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import type { DailyLog, FarmerProfile } from '../../../../types';
import { financeSelectors } from '../../financeSelectors';
import type { FarmRateRow } from '../../farmRates/farmRateSchema';
import { confirmEstimate, type ShownEstimate } from '../confirmEstimate';
import { readConfirmStates } from '../confirmState';
import { recordEstimates, type RecordEstimateInput } from '../recordEstimate';

const LOG = '0f5e7000-0000-4000-8000-0000000000e1';
const FARM = '0f5e7000-0000-4000-8000-0000000000f1';
const TRACTOR = '0f5e7000-0000-4000-8000-0000000000a1';
const PROFILE = { activeOperatorId: 'me', operators: [], trust: {} } as unknown as FarmerProfile;

const saved: DailyLog = {
    id: LOG, date: '2026-11-25',
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: ['p1'], selectedPlotNames: ['G1'] }] },
    cropActivities: [], irrigation: [], labour: [], inputs: [], activityExpenses: [],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2, sourceText: 'दोन तास ट्रॅक्टर' }],
    contentVersion: 1,
} as unknown as DailyLog;

const rate: FarmRateRow = {
    id: 'v1', rateLineId: TRACTOR, farmId: FARM, version: 1, kind: 'Work', itemName: 'जॉन डियर', unit: null, basis: 'PerHour', workerCategory: null,
    amount: 900, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null, retired: false, suggestionId: null,
    createdByUserId: 'owner', createdAtUtc: '2026-11-01T05:00:00.000Z',
};
const estimateInput = (log: DailyLog): RecordEstimateInput => ({
    logs: [log], machines: [{ id: TRACTOR, name: 'जॉन डियर', machineType: 'tractor', ownership: 'owned' }], rates: [rate],
    plotAreas: new Map(), money: [], farmId: FARM,
});

const repo = () => DexieLogsRepository.getInstance();
const revisions = async () => getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.ReviseLogContent).toArray();
const current = async () => (await repo().getById(LOG))!;

async function confirmNow(): Promise<ShownEstimate> {
    const [shown] = recordEstimates(estimateInput(await current()));
    if (shown.kind !== 'estimate') throw new Error('expected an estimate');
    const outcome = await confirmEstimate({
        updateLog: (logId, updatedData, profile, reason) => updateLog({ logId, updatedData, actorId: 'me', reason }, repo(), profile),
        setHistory: () => undefined, profile: PROFILE, language: 'mr',
    }, { log: await current(), shown, amount: shown.amount, recompute: async () => recordEstimates(estimateInput(await current()))[0] ?? null, newId: () => 'conf-1' });
    expect(outcome).toEqual({ kind: 'saved' });
    return shown;
}

describe('a confirm through the real edit path', () => {
    beforeEach(async () => {
        try { await getDatabase().delete(); } catch { /* first run */ }
        await resetDatabase();
        await repo().save(saved);
    });

    it('queues ONE content revision carrying the marked line, writes no money of its own, and reads "held" until the server answers', async () => {
        const totalBefore = financeSelectors.getTotalCost();
        await confirmNow();

        const rows = await revisions();
        expect(rows).toHaveLength(1);
        const line = (rows[0].payload as { content: { activityExpenses: Array<Record<string, unknown>> } }).content.activityExpenses[0];
        expect(line).toMatchObject({ id: 'conf-1', category: 'Machinery', totalAmount: 1800, provenance: 'confirmed', rateConfirmed: { forLineId: 'm1', rateVersion: 1, estimate: 1800 } });
        // CONFIRM-ONLY (lane S): the document is the stored one plus the one marked line - his rows exactly as saved, nothing else added.
        const content = (rows[0].payload as { content: Record<string, unknown> }).content;
        expect(content.machinery).toEqual(saved.machinery);
        expect(content.activityExpenses).toHaveLength(1);
        expect(Object.keys(content).sort()).toEqual(['activityExpenses', 'machinery', 'schema']);
        expect(Object.keys(line.rateConfirmed as object).sort()).toEqual(
            ['basis', 'estimate', 'forBucket', 'forLineId', 'quantity', 'quantityFrom', 'rateAmount', 'rateLineId', 'rateVersion']);
        expect(await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.AddCostEntry).count()).toBe(0);
        expect(await getDatabase().costEntries.count()).toBe(0);
        expect(financeSelectors.getTotalCost()).toBe(totalBefore);

        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'held' });
        expect(recordEstimates(estimateInput(await current())), 'the record holds the confirmed line: no second estimate').toEqual([]);

        await getDatabase().mutationQueue.update(rows[0].id!, { status: 'APPLIED' });
        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'sent' });
    });

    it('refused for the right: says so; discarding it takes the line back off the record and the estimate shows again', async () => {
        await confirmNow();
        const [row] = await revisions();
        await getDatabase().mutationQueue.update(row.id!, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.RateConfirm.Conflict', retryCount: 1 });
        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'refused', why: 'right' });

        await getDatabase().mutationQueue.update(row.id!, { status: 'REJECTED_DROPPED' });
        const dropped = (await getDatabase().mutationQueue.get(row.id!)) as QueueRowWithFacts;
        expect(await takeBackDiscardedEdit(getDatabase(), dropped, 'me')).toBe(true);

        const back = await current();
        expect(back.activityExpenses ?? []).toEqual([]);
        expect(recordEstimates(estimateInput(back))[0]).toMatchObject({ kind: 'estimate', amount: 1800 });
        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'sent' });
    });

    it('another refusal reads as refused, not as a missing right; a mark the server could not take reads as such', async () => {
        await confirmNow();
        const [row] = await revisions();
        await getDatabase().mutationQueue.update(row.id!, { status: 'REJECTED_USER_REVIEW', errorCode: 'ShramSafal.LogContent.Conflict', retryCount: 1 });
        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'refused', why: 'other' });
        await getDatabase().mutationQueue.update(row.id!, { errorCode: 'ShramSafal.RateConfirmMark.InvalidCommand' });
        expect((await readConfirmStates([LOG], ['conf-1'])).get('conf-1')).toEqual({ state: 'refused', why: 'mark' });
    });

    it('the mark survives the content document and a pull of it through the real reconciler', async () => {
        await confirmNow();
        const confirmed = await current();
        const document = buildLogContent(confirmed, { evenIfEmpty: true });
        expect(document).toBeDefined();

        const store = new Map<string, DexieLogRecord>();
        const db = {
            logs: { get: async (id: string) => store.get(id), put: async (row: DexieLogRecord) => { store.set(row.id, row); } },
        } as unknown as AgriLogDatabase;
        const dto = {
            id: LOG, farmId: FARM, plotId: 'p1', cropCycleId: 'cycle-1', operatorUserId: 'user-1', logDate: '2026-11-25',
            createdAtUtc: '2026-11-25T05:00:00.000Z', modifiedAtUtc: '2026-11-25T06:00:00.000Z', scope: 'Plot', plotIds: ['p1'], tasks: [],
            verificationEvents: [], content: { version: 2, schema: 1, document }, contentVersion: 2,
        } as unknown as DailyLogDto;
        const plotLookup = new Map<string, PlotLookupEntry>([['p1', { cropId: 'c1', cropName: 'द्राक्ष', plotName: 'G1' } as PlotLookupEntry]]);
        await reconcileLogs(db, { dailyLogs: [dto] } as unknown as SyncPullResponse, plotLookup, new Set());

        const pulled = store.get(LOG)!.log as DailyLog;
        expect(pulled.activityExpenses).toEqual(confirmed.activityExpenses);
        expect(pulled.activityExpenses?.[0].rateConfirmed).toEqual({
            forBucket: 'machinery', forLineId: 'm1', rateLineId: TRACTOR, rateVersion: 1, basis: 'PerHour', quantity: 2,
            quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800,
        });
        expect(recordEstimates(estimateInput(pulled)), 'on every phone after a pull: no second estimate').toEqual([]);
    });
});
