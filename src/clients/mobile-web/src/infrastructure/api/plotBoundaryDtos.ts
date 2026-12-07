/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, "Contract") - a plot's active
 * measured edge on the `/sync/pull` wire (key `plotBoundaries`: the rows changed since the cursor; the server's
 * `PlotBoundaryDto`). Area and centre are the SERVER's own figures. A row that cannot be read is dropped, never half-read.
 */
import { z } from 'zod';

const corner = z.object({
    lat: z.number().gte(-90).lte(90),
    lng: z.number().gte(-180).lte(180),
    accuracyMeters: z.number().nonnegative().nullish().transform(v => v ?? null),
    capturedAtUtc: z.string().nullish().transform(v => v ?? null),
});

const plotBoundarySchema = z.object({
    id: z.string().min(1),
    farmId: z.string().min(1),
    plotId: z.string().min(1),
    boundary: z.array(corner).min(3),
    areaAcres: z.number().positive(),
    centreLat: z.number().gte(-90).lte(90),
    centreLng: z.number().gte(-180).lte(180),
    source: z.enum(['gps_walk', 'map_drawn']),
    version: z.number().int().positive(),
    createdByUserId: z.string().min(1),
    createdAtUtc: z.string().min(1),
});

export type PlotBoundaryDto = z.infer<typeof plotBoundarySchema>;

/** The readable rows, one per plot (the highest version wins). Never throws. */
export function parsePlotBoundaries(raw: unknown): PlotBoundaryDto[] {
    if (!Array.isArray(raw)) return [];
    const byPlot = new Map<string, PlotBoundaryDto>();
    for (const row of raw) {
        const parsed = plotBoundarySchema.safeParse(row);
        if (!parsed.success) continue;
        const had = byPlot.get(parsed.data.plotId);
        if (!had || parsed.data.version >= had.version) byPlot.set(parsed.data.plotId, parsed.data);
    }
    return [...byPlot.values()];
}
