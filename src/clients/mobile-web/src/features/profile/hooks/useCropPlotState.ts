/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sub-plan 04 Task 6 — extracted from ProfilePage.tsx.
 *
 * Owns the structure-tab UI state + crop/plot mutation helpers.
 * ProfilePage stays a thin orchestrator; the underlying data still
 * flows in via the `crops` prop and out via `onUpdateCrops`.
 */

import React from 'react';
import type { CropProfile, Plot, PlotGeoData } from '../../../types';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import { systemClock } from '../../../core/domain/services/Clock';
import { getTemplatesForCrop as getSchedulesForCrop } from '../../../infrastructure/reference/TemplateCatalog';
import { getNextUnusedColor } from '../helpers/cropPalette';
import { registerNewPlotOnServer } from '../../sync/plots/registerNewPlotOnServer';
import { setPlotWater, type PlotWaterInput } from '../farmSetup/farmSetupCommands';
import type { NewPlotStart } from '../plotStart/plotStartChoice';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { saveMeasuredPlotBoundary, type PlotBoundaryChoice } from '../../sync/plots/saveMeasuredPlotBoundary';
import { plotWithDayOne, recordPlotDayOne } from '../../sync/plots/recordPlotDayOne';
import { getDateKey } from '../../../core/domain/services/DateKeyService';

export interface UseCropPlotStateInput {
    crops: CropProfile[];
    onUpdateCrops: (next: CropProfile[]) => void;
}

export interface UseCropPlotStateResult {
    isAddingCrop: boolean;
    setIsAddingCrop: React.Dispatch<React.SetStateAction<boolean>>;
    newCropData: Partial<CropProfile>;
    setNewCropData: React.Dispatch<React.SetStateAction<Partial<CropProfile>>>;
    cropNameError: string;
    setCropNameError: React.Dispatch<React.SetStateAction<string>>;
    wizardCropId: string | null;
    setWizardCropId: React.Dispatch<React.SetStateAction<string | null>>;
    mappingPlotId: { cropId: string; plotId: string } | null;
    setMappingPlotId: React.Dispatch<React.SetStateAction<{ cropId: string; plotId: string } | null>>;
    normalizeCropName: (name: string) => string;
    normalizedNewCropName: string;
    isDuplicateCropName: boolean;
    handleAddCrop: () => void;
    handleAddPlot: (plot: Plot, start?: NewPlotStart, water?: Omit<PlotWaterInput, 'plotId'>) => void;
    handleSaveMap: (cropId: string, plotId: string, geoData: PlotGeoData, choice: PlotBoundaryChoice) => Promise<boolean>;
    deleteCrop: (id: string) => void;
    deletePlot: (cId: string, pId: string) => void;
    /** R16 L5 - "लागवड झाली? दिवस १ निवडा": resolves true once day 1 is queued and the plot here took it. */
    recordDayOne: (cropId: string, plotId: string, dayOneKey: string) => Promise<boolean>;
}

const normalizeCropName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export function useCropPlotState({ crops, onUpdateCrops }: UseCropPlotStateInput): UseCropPlotStateResult {
    const [isAddingCrop, setIsAddingCrop] = React.useState(false);
    const [newCropData, setNewCropData] = React.useState<Partial<CropProfile>>({ iconName: 'Sprout' });
    const [cropNameError, setCropNameError] = React.useState<string>('');
    const [wizardCropId, setWizardCropId] = React.useState<string | null>(null);
    const [mappingPlotId, setMappingPlotId] = React.useState<{ cropId: string; plotId: string } | null>(null);
    // Repair FIX-2 - the farm in the header (FarmContext, the one source since FIX-1). A new plot is sent to the server on THIS
    // farm, the same farm the crop list marks it with (`useAppData`'s merge-safe save), so the screen and the server agree.
    const openFarmId = useOptionalFarmContext()?.currentFarmId ?? null;

    const normalizedNewCropName = normalizeCropName(newCropData.name || '');
    const isDuplicateCropName = normalizedNewCropName.length > 0
        && crops.some(c => normalizeCropName(c.name) === normalizedNewCropName);

    const handleAddCrop = () => {
        const trimmedName = newCropData.name?.trim() || '';
        if (trimmedName.length < 2) {
            setCropNameError('Crop name is required (at least 2 characters)');
            return;
        }
        if (crops.some(c => normalizeCropName(c.name) === normalizeCropName(trimmedName))) {
            setCropNameError('This crop already exists. One crop can be added only once.');
            return;
        }
        setCropNameError('');

        const autoColor = getNextUnusedColor(crops);
        const defaultScheduleId = getSchedulesForCrop(trimmedName)[0]?.id || null;
        const newCrop: CropProfile = {
            id: `c_${idGenerator.generate()}`,
            name: trimmedName,
            // spec I18 — a crop chosen from the founder's crop master keeps its MHCR id (display + picture).
            ...(newCropData.masterId ? { masterId: newCropData.masterId } : {}),
            iconName: newCropData.iconName!,
            color: autoColor,
            plots: [],
            activeScheduleId: defaultScheduleId,
            supportedTasks: ['General'],
            workflow: [],
            createdAt: systemClock.nowISO(),
        };
        onUpdateCrops([...crops, newCrop]);
        setIsAddingCrop(false);
        setNewCropData({ iconName: 'Sprout' });
    };

    const handleAddPlot = (plot: Plot, start?: NewPlotStart, water?: Omit<PlotWaterInput, 'plotId'>) => {
        // spec: plr-d10-redesign-real-integration-2026-10-25 (I9 — X3) — the new plot and its
        // crop cycle are sent to the server (they never were). Fire-and-forget: it never
        // throws, and a failure is reported as unsent by the sync badge.
        // spec: plr-d10 lane WIZARD-F2 (founder pick F2) — the schedule that follows by itself (the crop's
        // ShramSafal-checked one, chosen for him) travels with the plot as the ordinary `adopt_schedule`, queued
        // behind the plot and its cycle; a crop with no checked schedule sends none (`schedule: null`).
        const cropName = crops.find(crop => crop.id === wizardCropId)?.name;
        if (cropName) {
            const registered = registerNewPlotOnServer({
                plot,
                cropName,
                // R16 L5 - a plot in land preparation has no day 1 and adopts nothing yet (no reminder before day 1).
                schedule: start?.scheduleTemplateId && start.referenceDate ? { templateId: start.scheduleTemplateId, referenceDate: start.referenceDate } : null,
                ...(openFarmId ? { farmId: openFarmId } : {}),
            });
            // repair D-9 (P7) - the plot's water goes AFTER the plot (`create_plot` first, then `farmsetup.plot_water.set`; refused PlotNotFound while the
            // plot is still on its way, it waits for it). Only when the plot itself was queued: a water answer for a plot that never goes up would wait for
            // nothing. Never throws into the save.
            if (water) {
                void registered.then(outcome => (outcome === 'queued' ? setPlotWater({ ...water, plotId: plot.id }) : undefined))
                    .catch((err: unknown) => console.error('[useCropPlotState] the new plot\'s water could not be queued', plot.id, err));
            }
        }

        // spec: plr-d10 lane WIZARD-F2 — ONLY the new plot gets a schedule. The old code copied the wizard's pick onto EVERY plot of the
        // crop (and cleared their stage and task edits), and rewrote the crop's legacy `activeScheduleId`, which outranks a plot's own
        // schedule on the schedule page. Existing plots, and that field, are left exactly as they were.
        onUpdateCrops(crops.map(crop => (crop.id !== wizardCropId ? crop : { ...crop, plots: [...crop.plots, plot] })));
        setWizardCropId(null);
    };

    // The save is queued first, so it is read back after a wait: the list as it is THEN is the one edited.
    const latestCrops = React.useRef(crops);
    latestCrops.current = crops;

    // spec: plr-d10 (plot boundary measured in the field) - the boundary is queued for the server, and the plot's recorded
    // area changes only when the person ticked it (it used to be overwritten without asking).
    const handleSaveMap = async (cropId: string, plotId: string, geoData: PlotGeoData, choice: PlotBoundaryChoice): Promise<boolean> => {
        const plot = latestCrops.current.find(c => c.id === cropId)?.plots.find(p => p.id === plotId);
        if (!plot) return false;
        try {
            const apply = await saveMeasuredPlotBoundary({ plot, geoData, choice, openFarmId });
            onUpdateCrops(latestCrops.current.map(c => (c.id !== cropId
                ? c
                : { ...c, plots: c.plots.map(p => (p.id === plotId ? apply(p) : p)) })));
            return true;
        } catch (err) {
            console.error('[useCropPlotState] the plot boundary could not be saved', plotId, err);
            return false;
        }
    };

    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - "लागवड झाली? दिवस १ निवडा": day 1 is queued for the server (then the crop's
    // checked schedule counting from it); only once queued does the plot on this phone take day 1 as its start (no reminder before it).
    const recordDayOne = async (cropId: string, plotId: string, dayOneKey: string): Promise<boolean> => {
        const crop = latestCrops.current.find(c => c.id === cropId);
        const plot = crop?.plots.find(p => p.id === plotId);
        if (!crop || !plot) return false;
        const outcome = await recordPlotDayOne({ plot, cropName: crop.name, dayOneKey, todayKey: getDateKey() });
        if (outcome !== 'queued') return false;
        onUpdateCrops(latestCrops.current.map(c => (c.id !== cropId
            ? c
            : { ...c, plots: c.plots.map(p => (p.id === plotId ? plotWithDayOne(p, crop.name, dayOneKey) : p)) })));
        return true;
    };

    const deleteCrop = (id: string) => onUpdateCrops(crops.filter(c => c.id !== id));
    const deletePlot = (cId: string, pId: string) => onUpdateCrops(
        crops.map(c => c.id === cId ? { ...c, plots: c.plots.filter(p => p.id !== pId) } : c),
    );

    return {
        isAddingCrop, setIsAddingCrop,
        newCropData, setNewCropData,
        cropNameError, setCropNameError,
        wizardCropId, setWizardCropId,
        mappingPlotId, setMappingPlotId,
        normalizeCropName, normalizedNewCropName, isDuplicateCropName,
        handleAddCrop, handleAddPlot, handleSaveMap,
        deleteCrop, deletePlot, recordDayOne,
    };
}
