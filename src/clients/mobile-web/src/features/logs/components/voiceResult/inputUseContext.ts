/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: facts-card-input-truth-2026-11-19 (lane FACTS-1) - the day of the season and the stage of ONE use of a product, from the
 * plot's OWN schedule (the same engine the schedule page uses: day 0 = the schedule's reference date, less any recorded shift).
 * Never invented (P4): with no crop, no plot, or no schedule on this phone for it, the answer says nothing (day and stage null)
 * and the card simply leaves the line out. A date before day 0 (land preparation) has no day. Pure; reads, never changes, a record (P7).
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder D-205: one record is on each plot he picked) - a record on several
 * plots, or with a part that names no plot, has no ONE day or stage: `useContextFor` says neither, and `plotUsesFor` gives
 * each picked plot's own.
 */
import type { CropProfile, DailyLog, SelectedCropContext } from '../../../../types';
import type { UseContext } from '../../../../domain/inputs/ingredientFacts';
import { buildScheduleModel } from '../../../scheduler/schedulePage/scheduleModel';
import { resolvePlotSchedule } from '../../../scheduler/schedulePage/resolveSchedule';
import type { ScheduleChoice } from '../../../scheduler/schedulePage/scheduleSubscriptions';
import { everyPartNamesAPlot } from '../../services/questionPlace';

const NONE = (dateKey: string, cropName: string | null): UseContext => ({ dateKey, day: null, refType: null, stageName: null, nextStage: null, cropName });

interface UseArgs {
    log: DailyLog | undefined;
    crops: readonly CropProfile[];
    choices: ReadonlyMap<string, ScheduleChoice>;
}

/** One picked plot of a record, with that plot's own day and stage. */
export interface PlotUse {
    plotId: string;
    plotName: string;
    use: UseContext;
}

const ofACrop = (log: DailyLog): SelectedCropContext[] => (log.context?.selection ?? []).filter(s => !!s.cropId && s.cropId !== 'FARM_GLOBAL');

/** The plots this record is on: every picked plot of every crop, in the order he picked them (the whole farm names none). */
const pickedPlots = (log: DailyLog) => ofACrop(log)
    .flatMap(sel => (sel.selectedPlotIds ?? []).map((plotId, i) => ({ sel, plotId, name: sel.selectedPlotNames?.[i] })));

/** The day and stage of one use on one plot, as of the record's date. */
function onPlot(dateKey: string, sel: SelectedCropContext | undefined, plotId: string | undefined, { crops, choices }: UseArgs): UseContext {
    const cropName = sel?.cropName ?? null;
    if (!sel || !sel.cropId || sel.cropId === 'FARM_GLOBAL') return NONE(dateKey, cropName);
    const crop = crops.find(c => c.id === sel.cropId);
    const plot = crop?.plots.find(p => p.id === plotId);
    if (!crop || !plot) return NONE(dateKey, cropName);
    try {
        const resolved = resolvePlotSchedule(crop, plot, dateKey, choices.get(plot.id));
        if (!resolved) return NONE(dateKey, cropName);
        // Counting AS OF the day of the use (not today): the "today" of this model is the day he used it.
        const model = buildScheduleModel({ template: resolved.template, instance: resolved.instance, plotId: plot.id, logs: [], todayKey: dateKey, shifts: plot.scheduleShifts });
        const day = model.todayDay;
        const next = model.stages.filter(s => s.from > day).sort((a, b) => a.from - b.from)[0];
        return {
            dateKey,
            day: day >= 0 ? day : null,
            refType: resolved.instance.referenceType,
            stageName: model.currentStage?.name ?? null,
            nextStage: next ? { name: next.name, inDays: next.from - day } : null,
            cropName,
        };
    } catch {
        // A stored schedule this phone cannot read must never break the result screen (P11).
        return NONE(dateKey, cropName);
    }
}

/**
 * The one day and stage of a record's use. Neither (the crop only when it is one crop) for several picked plots, and when a
 * part of the record names no plot (the same rule as `questionPlaceOf`).
 */
export function useContextFor(args: UseArgs): UseContext | null {
    const { log } = args;
    if (!log) return null;
    const selections = log.context?.selection ?? [];
    if (pickedPlots(log).length > 1 || !everyPartNamesAPlot(selections)) {
        const cropNames = new Set(selections.map(s => s.cropName || null));
        return NONE(log.date, cropNames.size === 1 ? [...cropNames][0] : null);
    }
    const sel = selections[0];
    return onPlot(log.date, sel, sel?.selectedPlotIds?.[0], args);
}

/** Each picked plot's own day and stage, in the order he picked them. Empty for no record and for the whole farm. */
export function plotUsesFor(args: UseArgs): PlotUse[] {
    const { log, crops } = args;
    if (!log) return [];
    return pickedPlots(log).map(({ sel, plotId, name }) => ({
        plotId,
        plotName: name || crops.find(c => c.id === sel.cropId)?.plots.find(p => p.id === plotId)?.name || '',
        use: onPlot(log.date, sel, plotId, args),
    }));
}
