/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; founder 9 Dec).
 *
 * A plot without its OWN measured boundary is "pending" ("हद्द बाकी"). This is the ONE rule: the settings row and the plot card (the red
 * "हद्द बाकी" tag), the weather stamp (a pending plot gets none: the farm's centre is not that plot's place, P4) and the voice save
 * (it stops and sends the farmer to draw the boundary, with a one-tap way out to the whole farm) all read it from here.
 *
 * Pending is `!plot.geoData`, the same test `profile/sections/plotPending.ts` already uses for its 'boundary' reason. A place that was only
 * typed or guessed (`plot.geo` from the map picker) is NOT a measured boundary. Pure: no React, no storage.
 */
import type { CropProfile, LogScope, Plot, PlotGeo } from '../../types';
import { MEASURED_PLOT_PLACE } from '../../domain/plotBoundary/plotBoundaryOnPlot';

export const isBoundaryPending = (plot: Pick<Plot, 'geoData'>): boolean => !plot.geoData;

export interface PendingPlotRef {
    cropId: string;
    plotId: string;
    plotName: string;
}

/** The chosen plots (of the plots this phone knows) that still have no measured boundary. The whole farm names no plot, so it is never pending. */
export function pendingPlotsInScope(scope: Pick<LogScope, 'selectedPlotIds' | 'selectedCropIds'>, crops: readonly CropProfile[]): PendingPlotRef[] {
    const chosen = new Set(scope.selectedPlotIds);
    const out: PendingPlotRef[] = [];
    if (chosen.size === 0) return out;
    for (const crop of crops) {
        for (const plot of crop.plots ?? []) {
            if (chosen.has(plot.id) && isBoundaryPending(plot)) out.push({ cropId: crop.id, plotId: plot.id, plotName: plot.name });
        }
    }
    return out;
}

/**
 * The place weather may be asked for on a plot: its own measured centre. `null` for a pending plot, so nothing falls back to the farm's
 * centre (the old 'approx' fallback). A plot with a boundary and no stored place gets the middle of its boundary.
 */
export function measuredPlaceOf(plot: Plot): PlotGeo | null {
    if (!plot.geoData) return null;
    if (plot.geo && Number.isFinite(plot.geo.lat) && Number.isFinite(plot.geo.lon) && !(plot.geo.lat === 0 && plot.geo.lon === 0)) return plot.geo;
    const { lat, lng } = plot.geoData.center;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
    return { lat, lon: lng, source: MEASURED_PLOT_PLACE };
}

/**
 * The voice save refuses a record on a pending plot: nothing is written (his clip and his parse stay on the phone) and the stop screen
 * asks him to draw the boundary or to put the record on the whole farm. A typed error, like `WorkKindsClosedError`, so a caller tells it
 * from any other failure.
 */
export class BoundaryPendingError extends Error {
    readonly plots: PendingPlotRef[];

    constructor(plots: PendingPlotRef[]) {
        super(`Boundary pending: ${plots.map(p => p.plotName).join(', ')}`);
        this.name = 'BoundaryPendingError';
        this.plots = plots;
    }
}
