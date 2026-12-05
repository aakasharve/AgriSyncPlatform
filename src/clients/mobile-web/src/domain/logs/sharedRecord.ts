/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A2, A6, G11; doctrine P4, P7) - what is true of ONE record
 * that covers several plots. It stays one record: its quantities and money exist once and no plot has a part of them.
 * Each plot's page shows that plot's OWN row from the server, and where there is none, nothing. Pure.
 */
import type { DailyLog } from '../types/log.types';
import type { PlannedTask } from '../types/observation.types';
import type { DailyLogPlotEntry } from '../types/plotEntry.types';
import { isOpenPlaceLog, saidElsewhere } from './openPlace';

const FARM_GLOBAL = 'FARM_GLOBAL';
const isPlot = (id: string | undefined | null): id is string => !!id && id !== FARM_GLOBAL;

/** The plots the record names on this phone, once each, in the order they were recorded. */
export function recordPlotIds(log: Pick<DailyLog, 'context'>): string[] {
    return [...new Set((log.context?.selection ?? []).flatMap(s => s.selectedPlotIds ?? []).filter(isPlot))];
}

/**
 * How many plots this ONE record covers, when two or more; else null. The server's count stands where this person was
 * sent only some of the plots. A record whose place is not decided yet (D-204) only sits on the picked plots: it is
 * not "one record of N plots".
 */
export function sharedPlotCountOf(log: DailyLog): number | null {
    if (isOpenPlaceLog(log)) return null;
    const count = Math.max(recordPlotIds(log).length, log.sharedPlotCount ?? 0);
    return count >= 2 ? count : null;
}

/**
 * The server's row for ONE plot of a record over several plots, for the day the record stands on. Undefined = nothing
 * is known for that plot: the caller shows nothing, and never fills it from the plot's season or schedule of today (P4).
 */
export function plotEntryOf(log: DailyLog, plotId: string): DailyLogPlotEntry | undefined {
    if (sharedPlotCountOf(log) === null || !recordPlotIds(log).includes(plotId)) return undefined;
    return log.plotEntries?.find(row => row.plotId === plotId && row.recordDate === log.date);
}

/**
 * G11 - a planned item of a record over several plots that names none of them belongs to THOSE plots, not to the whole
 * farm and not to the first one. They are read from the record as it stands (a moved record takes its items along).
 * An item he placed elsewhere, and a record whose place is not decided, claim no plot.
 */
export function taskOnRecordPlots(log: DailyLog, task: PlannedTask): PlannedTask {
    if (isOpenPlaceLog(log) || saidElsewhere(task) || isPlot(task.plotId)) return task;
    const plots = recordPlotIds(log);
    if (sharedPlotCountOf(log) !== null && plots.length > 0) return { ...task, plotIds: plots };
    if (!task.plotIds) return task;
    const rest = { ...task };
    delete rest.plotIds;
    return rest;
}
