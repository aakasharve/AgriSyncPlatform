/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2) - the plot boundaries
 * the SERVER holds, as this phone last received them, kept in `appMeta` (no Dexie version bump; the `planningStateStore.ts`
 * precedent). The pull sends only rows changed since the cursor, so they are kept here by plot: a plot that reaches the
 * crop list after its boundary did still gets it, and a refused change of this phone falls back to the server's shape.
 */
import type { PlotBoundaryDto } from '../api/plotBoundaryDtos';
import type { AgriLogDatabase } from './DexieDatabase';

export const PLOT_BOUNDARIES_META_ROW = 'shramsafal_plot_boundaries_v1';

export async function readPlotBoundaries(db: AgriLogDatabase): Promise<Map<string, PlotBoundaryDto>> {
    const row = await db.appMeta.get(PLOT_BOUNDARIES_META_ROW);
    const value = row?.value;
    return new Map(Array.isArray(value) ? (value as PlotBoundaryDto[]).map(b => [b.plotId, b]) : []);
}

export async function writePlotBoundaries(db: AgriLogDatabase, rows: ReadonlyMap<string, PlotBoundaryDto>, receivedAtUtc: string): Promise<void> {
    await db.appMeta.put({ key: PLOT_BOUNDARIES_META_ROW, value: [...rows.values()], updatedAt: receivedAtUtc });
}
