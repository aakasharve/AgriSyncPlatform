/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - the boundary walked on the add-plot cards is for a plot that
 * does not exist yet. The plot is made first (it carries the measured shape on this phone at once, so it is never "pending" and its weather
 * works), and the boundary is sent to the server only AFTER the plot's own rows (`create_plot`, `create_crop_cycle`) are in the outbox: the
 * queue sends oldest first and the server refuses a boundary for a plot it does not have. This waits for those rows, then runs the ordinary save
 * of a measured boundary (`saveMeasuredPlotBoundary`, through the caller's `save`), retrying while the plot is not on the list yet.
 * It never throws and never claims the boundary was sent: it answers whether the save was queued.
 */
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../infrastructure/sync/SyncMutationCatalog';

export interface AfterPlotOptions {
    /** The ordinary save of this plot's measured boundary; true when it was queued (false: the plot is not on the list yet, or nothing was saved). */
    save: () => Promise<boolean>;
    /** Give up after this long (the boundary then stays on this phone, shown as only on the phone). */
    timeoutMs?: number;
    pollMs?: number;
    /** Injected for tests. */
    sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Is the plot's crop-cycle row (queued right after its plot row) in the outbox? Any state counts: it was queued. */
export async function plotRowsAreQueued(plotId: string): Promise<boolean> {
    try {
        const rows = await getDatabase().mutationQueue.where('mutationType').equals(SyncMutationName.CreateCropCycle).toArray();
        return rows.some(row => (row.payload as { plotId?: unknown } | null)?.plotId === plotId);
    } catch {
        return false;
    }
}

/** Waits for the plot's rows, then saves its boundary. Resolves true once the boundary save was queued. */
export async function queueBoundaryAfterPlot(plotId: string, { save, timeoutMs = 20_000, pollMs = 400, sleep = realSleep }: AfterPlotOptions): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        if (await plotRowsAreQueued(plotId)) {
            try {
                if (await save()) return true;
            } catch (error) {
                console.error('[newPlotBoundary] the new plot\'s boundary could not be saved yet', plotId, error);
            }
        }
        if (Date.now() >= deadline) break;
        await sleep(pollMs);
    }
    // A plot that never reached the outbox (no farm, no area) has no server identity: its boundary is saved on the phone, honestly marked so.
    try { return await save(); } catch { return false; }
}
