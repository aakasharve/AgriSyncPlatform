/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * A saved boundary of one plot: queued for the server (`set_plot_boundary`, so it works in a field with no signal), then
 * handed back as the plot the phone shows. The plot's recorded area changes ONLY when the person ticked it. A plot with no
 * server identity cannot be sent: its shape stays on this phone and says so.
 */
import { SetPlotBoundaryCommand } from '../../../application/usecases/sync/SetPlotBoundaryCommand';
import type { BoundaryPoint } from '../../../domain/plotBoundary/boundaryGeometry';
import { withMeasuredBoundary } from '../../../domain/plotBoundary/plotBoundaryOnPlot';
import type { Plot, PlotBoundarySource, PlotGeoData } from '../../../domain/types/farm.types';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { isGuidString } from '../../../infrastructure/voice/archiveClipId';
import { readPlotFarmIndex } from './plotFarmIndex';

export interface PlotBoundaryChoice {
    points: BoundaryPoint[];
    source: PlotBoundarySource;
    useAsPlotArea: boolean;
}

/** The measured area as a plot's area: 2 places, as the server stores it. */
export const asPlotArea = (acres: number): number => Math.round(acres * 100) / 100;

/**
 * Queues the save, then returns how the plot changes. Throws when it could not be queued: nothing is then shown as saved.
 */
export async function saveMeasuredPlotBoundary(input: {
    plot: Plot;
    geoData: PlotGeoData;
    choice: PlotBoundaryChoice;
    openFarmId: string | null;
}): Promise<(plot: Plot) => Plot> {
    const { plot, geoData, choice, openFarmId } = input;
    const farmId = (await readPlotFarmIndex())?.plotFarm.get(plot.id) ?? plot.farmId ?? openFarmId;

    let clientRequestId: string | undefined;
    if (farmId && isGuidString(farmId) && isGuidString(plot.id)) {
        clientRequestId = SetPlotBoundaryCommand.newRequestId(plot.id);
        await SetPlotBoundaryCommand.enqueue({
            farmId,
            plotId: plot.id,
            boundary: choice.points,
            source: choice.source,
            useAsPlotArea: choice.useAsPlotArea,
        }, clientRequestId);
        backgroundSyncWorker.triggerNow().catch((err: unknown) => console.warn('[plotBoundary] sync could not start now', err));
    }

    return current => {
        const measured = withMeasuredBoundary(current, {
            // The corners as saved (each with its accuracy, null = placed on the map), so a fixed corner shows at once.
            boundary: choice.points,
            centre: geoData.center,
            areaAcres: geoData.calculatedAreaAcres,
            source: choice.source,
            measuredAtUtc: geoData.drawnAt,
            accuracyMeters: geoData.accuracyMeters ?? null,
            ...(clientRequestId ? { clientRequestId } : { localOnly: true }),
        });
        return choice.useAsPlotArea
            ? { ...measured, baseline: { ...measured.baseline, totalArea: asPlotArea(geoData.calculatedAreaAcres), unit: 'Acre' } }
            : measured;
    };
}
