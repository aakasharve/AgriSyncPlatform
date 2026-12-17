/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - what is done with a plot the add-plot cards made, when the
 * cards were opened from a door that has no crop of its own (the farm-ready home). The SAME steps `useCropPlotState.handleAddPlot` takes for a plot
 * added from a crop's page: the plot and its crop cycle (and its schedule choice) are queued for the server, the plot's water is queued AFTER it,
 * and the farm's list gets the plot. Two things are new: a NEW crop is added together with its plot in one list update (two updates in a row would
 * each start from the same stale list), and a boundary walked on the cards is sent after the plot's rows (`newPlotBoundary.ts`).
 * Every effect is injected so the order is tested without a database. Never throws into the screen (P9): a failure is logged.
 */
import type { CropProfile, PlotGeoData } from '../../types';
import type { BoundarySaveDetails } from '../mapping/boundary/BoundaryScreen';
import { registerNewPlotOnServer, type RegisterPlotOutcome } from '../sync/plots/registerNewPlotOnServer';
import { setPlotWater, type PlotWaterInput } from '../profile/farmSetup/farmSetupCommands';
import { queueBoundaryAfterPlot, type AfterPlotOptions } from './newPlotBoundary';
import type { MadePlot } from './PlotCardsDeck';

export interface CommitDeps {
    crops: CropProfile[];
    farmId: string | null;
    onUpdateCrops: (next: CropProfile[]) => void;
    register: typeof registerNewPlotOnServer;
    setWater: (input: PlotWaterInput) => Promise<unknown>;
    afterPlot: (plotId: string, options: Pick<AfterPlotOptions, 'save'>) => Promise<boolean>;
    /** The ordinary save of a plot's measured boundary on the farm's list (`useCropPlotState.handleSaveMap`); true when it was queued. */
    saveBoundary: (cropId: string, plotId: string, geoData: PlotGeoData, choice: BoundarySaveDetails) => Promise<boolean>;
}

/** The real effects, for the app (`PlotsHost`). */
export function realCommitDeps(input: Pick<CommitDeps, 'crops' | 'farmId' | 'onUpdateCrops' | 'saveBoundary'>): CommitDeps {
    return { ...input, register: registerNewPlotOnServer, setWater: setPlotWater, afterPlot: (id, options) => queueBoundaryAfterPlot(id, options) };
}

export async function commitMadePlot(made: MadePlot, deps: CommitDeps): Promise<void> {
    const { plot, crop, start, water, boundary } = made;

    // The plot goes to the server's outbox first and the farm's list second (as `handleAddPlot` does); neither waits for the other to succeed.
    const registered: Promise<RegisterPlotOutcome | 'failed'> = Promise.resolve()
        .then(() => deps.register({
            plot, cropName: crop.name, ...(deps.farmId ? { farmId: deps.farmId } : {}),
            // R16 L5 - a plot in land preparation has no day 1 and adopts nothing yet (no reminder before day 1).
            schedule: start.scheduleTemplateId && start.referenceDate ? { templateId: start.scheduleTemplateId, referenceDate: start.referenceDate } : null,
        }))
        .catch((error: unknown) => { console.error('[commitMadePlot] the new plot could not be queued for the server', plot.id, error); return 'failed' as const; });

    if (crop.isNew && crop.profile) {
        deps.onUpdateCrops([...deps.crops, { ...crop.profile, plots: [plot] }]);
    } else {
        deps.onUpdateCrops(deps.crops.map(c => (c.id !== crop.id ? c : { ...c, plots: [...c.plots, plot] })));
    }

    const outcome = await registered;
    // The plot's water goes AFTER the plot (refused PlotNotFound while it is still on its way); only when the plot itself was queued.
    if (water && outcome === 'queued') {
        await deps.setWater({ ...water, plotId: plot.id }).catch((error: unknown) => console.error('[commitMadePlot] the new plot\'s water could not be queued', plot.id, error));
    }
    if (boundary) {
        await deps.afterPlot(plot.id, { save: () => deps.saveBoundary(crop.id, plot.id, boundary.geoData, boundary.choice) })
            .catch((error: unknown) => console.error('[commitMadePlot] the new plot\'s boundary could not be sent', plot.id, error));
    }
}
