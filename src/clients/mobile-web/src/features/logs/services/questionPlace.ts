/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder D-205: one record is on each plot he picked) — Sathi's question
 * on the saved screens works by ONE plot (its schedule, its open tasks, its stage, and the plot his answer is filed on). So it
 * is given a plot only when everything just recorded is on that one plot, and a crop only when it is all one crop. Otherwise
 * neither is guessed from the first, and the panel leaves the questions that need a plot out.
 */
import type { DailyLog, SelectedCropContext } from '../../../types';

/** A part for the whole farm, or for a crop with no plot named, is not "on that plot": with one, nothing is one plot's. */
export const everyPartNamesAPlot = (selections: readonly SelectedCropContext[]): boolean =>
    selections.every(s => (s.selectedPlotIds?.length ?? 0) > 0);

export function questionPlaceOf(logs: readonly DailyLog[]): { plotId: string | null; crop: string } {
    const selections = logs.flatMap(log => log.context?.selection ?? []);
    const plots = [...new Set(selections.flatMap(s => s.selectedPlotIds ?? []))];
    const crops = [...new Set(selections.map(s => s.cropName ?? ''))];
    return {
        plotId: plots.length === 1 && everyPartNamesAPlot(selections) ? plots[0] : null,
        crop: crops.length === 1 ? crops[0] : '',
    };
}
