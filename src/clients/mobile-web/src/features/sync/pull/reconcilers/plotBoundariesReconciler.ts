/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2; doctrine P10)
 *
 * The plot boundaries the server holds, written onto the plots this phone shows (shape, centre, weather place, area), so
 * every phone of the farm sees the same edge. A change of this phone still waiting for the server wins until the server
 * answers; one the server refused gives way to the server's shape and area. Runs after the crop list is merged, because
 * that merge only touches a plot whose crop cycle is in the same pull.
 */
import { measureBoundary } from '../../../../domain/plotBoundary/boundaryGeometry';
import { accuracyRangeOf } from '../../../../domain/plotBoundary/cornerReadings';
import { withMeasuredBoundary, withoutBoundary } from '../../../../domain/plotBoundary/plotBoundaryOnPlot';
import type { SetPlotBoundaryPayload } from '../../../../application/usecases/sync/SetPlotBoundaryCommand';
import type { SyncPullResponse } from '../../../../infrastructure/api/AgriSyncClient';
import { parsePlotBoundaries, type PlotBoundaryDto } from '../../../../infrastructure/api/plotBoundaryDtos';
import { isReadableScope } from '../../../../infrastructure/storage/accessScopeStore';
import { DexieCropsRepository } from '../../../../infrastructure/storage/DexieCropsRepository';
import type { AgriLogDatabase, MutationQueueItem } from '../../../../infrastructure/storage/DexieDatabase';
import { readPlotBoundaries, writePlotBoundaries } from '../../../../infrastructure/storage/plotBoundaryStore';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import type { Plot } from '../../../../types';
import { areaInAcres } from '../../plots/plotArea';
import { asPlotArea } from '../../plots/saveMeasuredPlotBoundary';
import { coveredPlots } from './plotScopePurge';

/** Not answered yet. A FAILED row is still his change: it can be sent again. */
const isUnsent = (row: MutationQueueItem): boolean => row.status === 'PENDING' || row.status === 'SENDING' || row.status === 'FAILED';

const payloadOf = (row: MutationQueueItem): Partial<SetPlotBoundaryPayload> => (row.payload ?? {}) as Partial<SetPlotBoundaryPayload>;

/** The server's acres on the plot; the person's own unit stays while it still says the same (as the plot download does). */
function withServerArea(plot: Plot, acres: number | undefined): Plot {
    if (!acres || acres <= 0) return plot;
    const local = areaInAcres(plot.baseline?.totalArea, plot.baseline?.unit);
    if (local > 0 && Math.abs(asPlotArea(local) - acres) < 0.005) return plot;
    return { ...plot, baseline: { ...plot.baseline, totalArea: acres, unit: 'Acre' } };
}

function withServerShape(plot: Plot, row: PlotBoundaryDto): Plot {
    return withMeasuredBoundary(plot, {
        boundary: row.boundary,
        centre: { lat: row.centreLat, lng: row.centreLng },
        areaAcres: row.areaAcres,
        source: row.source,
        measuredAtUtc: row.createdAtUtc,
        accuracyMeters: accuracyRangeOf(row.boundary)?.worstMeters ?? null,
        serverVersion: row.version,
    });
}

/** The plot as this phone's own unsent change makes it. */
function withQueuedShape(plot: Plot, row: MutationQueueItem): Plot {
    const { boundary, source, useAsPlotArea } = payloadOf(row);
    if (!Array.isArray(boundary) || !source) return plot;
    const measured = measureBoundary(boundary);
    if (measured.ok === false) return plot;
    const { ring, centre, areaAcres } = measured.measurement;
    const shaped = plot.geoData?.clientRequestId === row.clientRequestId ? plot : withMeasuredBoundary(plot, {
        boundary: ring,
        centre,
        areaAcres,
        source,
        measuredAtUtc: row.createdAt,
        accuracyMeters: accuracyRangeOf(ring)?.worstMeters ?? null,
        clientRequestId: row.clientRequestId,
    });
    return useAsPlotArea ? withServerArea(shaped, asPlotArea(areaAcres)) : shaped;
}

export async function reconcilePlotBoundaries(db: AgriLogDatabase, payload: SyncPullResponse, receivedAtUtc: string): Promise<void> {
    const incoming = parsePlotBoundaries(payload.plotBoundaries);
    const held = await readPlotBoundaries(db);
    let heldChanged = false;
    for (const row of incoming) {
        const had = held.get(row.plotId);
        if (had && had.version > row.version) continue;
        held.set(row.plotId, row);
        heldChanged = true;
    }
    // A farm no longer his, or a plot outside a chosen-plots seat, takes its boundary with it.
    for (const scope of payload.accessScopes ?? []) {
        const covered = coveredPlots(scope);
        for (const row of [...held.values()]) {
            if (row.farmId !== scope.farmId) continue;
            if (!isReadableScope(scope) || (covered && !covered.has(row.plotId))) {
                held.delete(row.plotId);
                heldChanged = true;
            }
        }
    }
    if (heldChanged) await writePlotBoundaries(db, held, receivedAtUtc);

    const queued = (await db.mutationQueue.where('mutationType').equals(SyncMutationName.SetPlotBoundary).toArray())
        .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    const rowsByPlot = new Map<string, MutationQueueItem[]>();
    for (const row of queued) {
        const plotId = payloadOf(row).plotId;
        if (plotId) rowsByPlot.set(plotId, [...(rowsByPlot.get(plotId) ?? []), row]);
    }

    const touched = [...new Set([...held.keys(), ...rowsByPlot.keys()])];
    if (touched.length === 0) return;

    const arrived = new Set(incoming.map(row => row.plotId));
    const pulledAcres = new Map(payload.plots.map(plot => [plot.id, plot.areaInAcres]));
    const storedAcres = new Map<string, number>();
    for (const row of await db.plots.bulkGet(touched)) {
        const acres = (row?.payload as { areaInAcres?: unknown } | undefined)?.areaInAcres;
        if (row && typeof acres === 'number') storedAcres.set(row.id, acres);
    }

    const reconciled = (plot: Plot): Plot => {
        const mine = rowsByPlot.get(plot.id) ?? [];
        const unsent = mine.filter(isUnsent).pop();
        if (unsent) return withQueuedShape(plot, unsent);

        const server = held.get(plot.id);
        // The change this phone is showing, when the server refused it (parked) or the person then removed it.
        const refused = mine.find(row => row.clientRequestId === plot.geoData?.clientRequestId
            && (row.status === 'REJECTED_USER_REVIEW' || row.status === 'REJECTED_DROPPED'));
        let next = plot;
        if (refused) {
            // Its area was never taken: back to the server's.
            if (payloadOf(refused).useAsPlotArea) next = withServerArea(next, pulledAcres.get(plot.id) ?? storedAcres.get(plot.id));
            if (server) next = withServerShape(next, server);
            else if (refused.status === 'REJECTED_DROPPED') next = withoutBoundary(next);
        } else if (server && (arrived.has(plot.id) || !plot.geoData)) {
            next = withServerShape(next, server);
        }
        return server ? withServerArea(next, pulledAcres.get(plot.id)) : next;
    };

    const wanted = new Set(touched);
    await new DexieCropsRepository().saveMerged(crops => crops.map(crop => ({
        ...crop,
        plots: crop.plots.map(plot => (wanted.has(plot.id) ? reconciled(plot) : plot)),
    })));
}
