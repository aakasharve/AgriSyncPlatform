/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the boundary walked on the add-plot cards is sent only
 * AFTER the new plot's own rows are in the outbox (the queue sends oldest first; the server refuses a boundary for a plot it does not have).
 */
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';
import { plotRowsAreQueued, queueBoundaryAfterPlot } from '../newPlotBoundary';

const PLOT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AT = '2026-12-10T05:00:00.000Z';
const queueCycle = (plotId: string) => getDatabase().mutationQueue.add({
    deviceId: 'd', clientRequestId: `cycle-${plotId}`, clientCommandId: `cycle-${plotId}`, mutationType: SyncMutationName.CreateCropCycle,
    payload: { plotId, farmId: 'f' }, status: 'PENDING', createdAt: AT, updatedAt: AT, retryCount: 0,
} as never);

beforeEach(async () => { await getDatabase().mutationQueue.clear(); });

describe('plotRowsAreQueued', () => {
    it('is true only for the plot whose crop-cycle row is in the outbox', async () => {
        expect(await plotRowsAreQueued(PLOT)).toBe(false);
        await queueCycle('some-other-plot');
        expect(await plotRowsAreQueued(PLOT)).toBe(false);
        await queueCycle(PLOT);
        expect(await plotRowsAreQueued(PLOT)).toBe(true);
    });
});

describe('queueBoundaryAfterPlot', () => {
    it('does not save the boundary while the plot\'s rows are not queued, and saves it once they are', async () => {
        const save = vi.fn(async () => true);
        let slept = 0;
        const sleep = async () => { slept += 1; if (slept === 2) await queueCycle(PLOT); };
        const done = await queueBoundaryAfterPlot(PLOT, { save, sleep, pollMs: 1, timeoutMs: 60_000 });
        expect(done).toBe(true);
        expect(slept).toBe(2);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('keeps trying while the plot is not on the list yet (a save that says false), then succeeds', async () => {
        await queueCycle(PLOT);
        const answers = [false, false, true];
        const save = vi.fn(async () => answers.shift() ?? true);
        expect(await queueBoundaryAfterPlot(PLOT, { save, sleep: async () => undefined, pollMs: 1, timeoutMs: 60_000 })).toBe(true);
        expect(save).toHaveBeenCalledTimes(3);
    });

    it('a plot that never reaches the outbox is saved once at the end (on the phone, honestly marked) and the answer is the save\'s', async () => {
        const save = vi.fn(async () => true);
        const done = await queueBoundaryAfterPlot(PLOT, { save, sleep: async () => undefined, pollMs: 1, timeoutMs: 0 });
        expect(save).toHaveBeenCalledTimes(1);
        expect(done).toBe(true);
    });

    it('never throws: a save that throws is logged and the answer is false', async () => {
        await queueCycle(PLOT);
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const save = vi.fn(async () => { throw new Error('disk full'); });
        expect(await queueBoundaryAfterPlot(PLOT, { save, sleep: async () => undefined, pollMs: 1, timeoutMs: 0 })).toBe(false);
        quiet.mockRestore();
    });
});
