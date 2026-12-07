import { v4 as uuidv4 } from 'uuid';
import type { BoundaryPoint } from '../../../domain/plotBoundary/boundaryGeometry';
import type { PlotBoundarySource } from '../../../domain/types/farm.types';
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, "Contract") - `set_plot_boundary`,
 * queued so a boundary measured in a field with no signal reaches the server later (P10). No area and no centre are sent:
 * the server measures both from the corners.
 */
export interface SetPlotBoundaryPayload {
    farmId: string;
    plotId: string;
    /** An open ring, 3 to 200 corners. */
    boundary: BoundaryPoint[];
    source: PlotBoundarySource;
    /** The person's own tick: take the measured area as the plot's area. Off unless he ticked it. */
    useAsPlotArea: boolean;
}

export class SetPlotBoundaryCommand {
    /** A new request id for one save: measuring again later is a new save, and the server applies them in order. */
    static newRequestId(plotId: string): string {
        return `${SyncMutationName.SetPlotBoundary}:${plotId}:${uuidv4()}`;
    }

    static async enqueue(payload: SetPlotBoundaryPayload, clientRequestId: string = SetPlotBoundaryCommand.newRequestId(payload.plotId)): Promise<string> {
        const wire: SetPlotBoundaryPayload = {
            farmId: payload.farmId,
            plotId: payload.plotId,
            boundary: payload.boundary.map(p => ({ lat: p.lat, lng: p.lng, accuracyMeters: p.accuracyMeters, capturedAtUtc: p.capturedAtUtc })),
            source: payload.source,
            useAsPlotArea: payload.useAsPlotArea === true,
        };
        return mutationQueue.enqueue(SyncMutationName.SetPlotBoundary, wire, { clientRequestId, clientCommandId: clientRequestId });
    }
}
