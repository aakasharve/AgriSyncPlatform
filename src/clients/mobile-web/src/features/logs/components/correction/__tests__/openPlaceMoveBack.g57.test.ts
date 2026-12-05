// @vitest-environment jsdom
/**
 * register G57 (D-204, the phone half) - an entry whose plot was not decided, moved to another plot and then moved back:
 * the phone must SEND that this is his answer (`placeAnswered`), and send it before the move back, because the server
 * judges the record when the move arrives (`MoveDailyLogHandler`): unanswered there, it reads "not decided" again and
 * what follows the record (its money, its observations) names no plot. Run through the real edit path and outbox.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, resetDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { DexieLogsRepository } from '../../../../../infrastructure/storage/DexieLogsRepository';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import { updateLog } from '../../../../../application/usecases/UpdateLog';
import { isOpenPlaceLog } from '../../../../../domain/logs/openPlace';
import { CANE, CROPS, G1, ON_CANE, ON_G1, PROFILE, plotsOf, save } from '../../../../../domain/logs/__tests__/openPlaceFixtures';
import type { DailyLog } from '../../../../../types';
import { queueSavedEntryMove, type SavedEntryMoveDeps } from '../correctionCapabilities';

vi.mock('../../../../../infrastructure/storage/SessionStore', () => ({
    SessionStore: { getCurrentFarmId: () => '0f5e2000-0000-4000-8000-0000000000f1', setCurrentFarmId: vi.fn(), clearCurrentFarmId: vi.fn() },
}));

const deps: SavedEntryMoveDeps = {
    crops: CROPS,
    profile: PROFILE,
    updateLog: (logId, updates, profile, reason) => updateLog(
        { logId, updatedData: updates, actorId: 'owner', reason }, DexieLogsRepository.getInstance(), profile),
    setHistory: () => undefined,
};

const keptOnPhone = async (): Promise<DailyLog> => {
    const open = { ...save().find(isOpenPlaceLog)!, contentVersion: 1 } as DailyLog;
    await getDatabase().logs.put({
        id: open.id, schemaVersion: 2, log: open, date: open.date, createdByOperatorId: 'owner', isDeleted: 0,
    });
    return open;
};

interface Sent { base: number; toPlots?: string[]; answered?: boolean; kind: 'move' | 'edit' }

const outbox = async (): Promise<Sent[]> => (await getDatabase().mutationQueue.toArray())
    .filter(r => r.mutationType === SyncMutationName.MoveDailyLog || r.mutationType === SyncMutationName.ReviseLogContent)
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
    .map(r => {
        const p = r.payload as { baseVersion: number; newPlotIds?: string[]; content?: { cropActivities?: { placeAnswered?: boolean }[] } };
        return r.mutationType === SyncMutationName.MoveDailyLog
            ? { kind: 'move', base: p.baseVersion, toPlots: p.newPlotIds }
            : { kind: 'edit', base: p.baseVersion, answered: p.content?.cropActivities?.every(a => a.placeAnswered === true) };
    });

beforeEach(async () => {
    try { await getDatabase().delete(); } catch { /* first run */ }
    await resetDatabase();
});

describe('G57 - an undecided entry moved away and back', () => {
    it('moving it away sends the move alone: the plot he names is not the one it was kept on', async () => {
        const open = await keptOnPhone();

        const away = await queueSavedEntryMove(open, { scope: ON_CANE }, deps);

        expect(await outbox()).toEqual([{ kind: 'move', base: 1, toPlots: [CANE] }]);
        expect(isOpenPlaceLog(away)).toBe(false);
    });

    it('moving it back sends his answer first and then the move, each on the version the one before leaves', async () => {
        const open = await keptOnPhone();
        const away = await queueSavedEntryMove(open, { scope: ON_CANE }, deps);

        const back = await queueSavedEntryMove(away, { scope: ON_G1 }, deps);

        expect(await outbox()).toEqual([
            { kind: 'move', base: 1, toPlots: [CANE] },
            { kind: 'edit', base: 2, answered: true },
            { kind: 'move', base: 3, toPlots: [G1] },
        ]);
        expect(plotsOf(back)).toEqual([G1]);
        expect(back.contentVersion).toBe(4);
        expect(isOpenPlaceLog(back)).toBe(false);
        expect(isOpenPlaceLog((await getDatabase().logs.get(open.id))!.log)).toBe(false);
    });
});
