// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3, D-204; doctrine P7, P9, P10) - the record whose
 * plot was not decided: he picks one, or says it was the chosen one after all, or says nothing. Moving it changes only the
 * place - never a quantity or an amount - and makes no second record; until then its money names no plot.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { LogCommandServiceImpl } from '../../../../../application/services/LogCommandService';
import type { LogsRepository } from '../../../../../application/ports';
import { isOpenPlaceLog } from '../../../../../domain/logs/openPlace';
import { CANE, CROPS, G1, ON_CANE, ON_G1, PROFILE, plotsOf, save } from '../../../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLog, LogScope } from '../../../../../types';
import { PLACE_ANSWER_REASON, queueSavedEntryMove, type SavedEntryMoveDeps } from '../correctionCapabilities';

const FARM = '0f5e2000-0000-4000-8000-0000000000f1';

vi.mock('../../../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => '0f5e2000-0000-4000-8000-0000000000f1', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

/** The edit path as a stand-in that keeps what it was asked to write (the real one is `UpdateLog`). */
const deps = (open: DailyLog, others: DailyLog[]) => {
    const written: Array<{ updates: Partial<DailyLog>; reason: string }> = [];
    let held = open;
    let history: DailyLog[] = [open, ...others];
    const d: SavedEntryMoveDeps = {
        crops: CROPS,
        profile: PROFILE,
        updateLog: async (_id, updates, _profile, reason) => {
            written.push({ updates, reason });
            held = { ...held, ...updates } as DailyLog;
            return { success: true, log: held };
        },
        setHistory: update => { history = update(history); },
    };
    return { d, written, history: () => history };
};

const queued = async (name: string) => (await getDatabase().mutationQueue.toArray()).filter(r => r.mutationType === name);
const two = () => {
    const logs = save();
    return { open: logs.find(isOpenPlaceLog)!, placed: logs.find(l => !isOpenPlaceLog(l))! };
};
/** Everything of a record except where it is and the marks of his answer. */
const quantities = (log: DailyLog) => ({
    crop: log.cropActivities.map(a => a.title), labour: log.labour.map(l => [l.count, l.totalCost]),
    inputs: log.inputs.map(i => i.productName), money: log.financialSummary, words: log.cropActivities.map(a => a.sourceText),
});

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});

describe('he picks the plot', () => {
    it('the record goes to ऊस प्लॉट by the existing queued move: one record, same quantities, same money', async () => {
        const { open, placed } = two();
        const { d, history } = deps(open, [placed]);
        const moved = await queueSavedEntryMove(open, { scope: ON_CANE }, d);

        const rows = await queued(SyncMutationName.MoveDailyLog);
        expect(rows).toHaveLength(1);
        expect(rows[0].payload).toMatchObject({ dailyLogId: open.id, newPlotIds: [CANE] });
        expect(plotsOf(moved)).toEqual([CANE]);
        expect(isOpenPlaceLog(moved)).toBe(false);
        expect(quantities(moved)).toEqual(quantities(open));
        // Nothing duplicated: still the same two records, and the chosen plot's one is untouched.
        expect(history().map(l => l.id).sort()).toEqual([open.id, placed.id].sort());
        expect(history().find(l => l.id === placed.id)).toBe(placed);
    });

    it('a move the server refuses puts the record back on its anchor, and it reads "not decided" again', async () => {
        const { open, placed } = two();
        const moved = await queueSavedEntryMove(open, { scope: ON_CANE }, deps(open, [placed]).d);

        expect(isOpenPlaceLog({ ...moved, context: open.context })).toBe(true);
    });

    it('it was the chosen plot after all: nothing moves; each open line is marked answered and nothing else changes', async () => {
        const { open, placed } = two();
        const { d, written } = deps(open, [placed]);
        const kept = await queueSavedEntryMove(open, { scope: ON_G1 }, d);

        expect(await queued(SyncMutationName.MoveDailyLog)).toHaveLength(0);
        expect(written.map(w => w.reason)).toEqual([PLACE_ANSWER_REASON]);
        expect(Object.keys(written[0].updates).sort()).toEqual(['cropActivities', 'labour']);
        expect(kept.cropActivities[0]).toMatchObject({ placeAnswered: true, placeSaid: 'उसाला', placeKind: 'otherPlace' });
        expect(isOpenPlaceLog(kept)).toBe(false);
        expect(plotsOf(kept)).toEqual([G1]);
        expect(quantities(kept)).toEqual(quantities(open));
    });

    it('moved away and then put back on the chosen plot: that is an answer too', async () => {
        const { open, placed } = two();
        const { d } = deps(open, [placed]);
        const away = await queueSavedEntryMove(open, { scope: ON_CANE }, d);
        const back = await queueSavedEntryMove(away, { scope: ON_G1 as LogScope }, d);

        expect(plotsOf(back)).toEqual([G1]);
        expect(isOpenPlaceLog(back)).toBe(false);
    });
});

describe('he says nothing', () => {
    it('saving is not held back, the record stays "not decided", and its stated money names no plot and no crop', async () => {
        const { open } = two();
        await getDatabase().farms.put({ id: FARM, payload: { id: FARM }, updatedAt: '2026-10-26T00:00:00.000Z' });
        await getDatabase().plots.put({ id: G1, payload: { id: G1, farmId: FARM }, updatedAt: '2026-10-26T00:00:00.000Z' } as never);
        const batchSave = vi.fn().mockResolvedValue(undefined);

        await new LogCommandServiceImpl({ batchSave } as unknown as LogsRepository).confirmAndSave([open]);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(batchSave).toHaveBeenCalledTimes(1);
        expect(isOpenPlaceLog(open)).toBe(true);
        const money = await queued(SyncMutationName.AddCostEntry);
        expect(money).toHaveLength(1);
        const payload = money[0].payload as Record<string, unknown>;
        expect(payload).toMatchObject({ farmId: FARM, amount: 1200 });
        expect(payload.plotId).toBeUndefined();
        expect(payload.cropCycleId).toBeUndefined();
    });
});
