/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b; register F305) - what "save group" and "remove group" change. A group
 * is only a label on each of its plots, saved plot by plot, online only (`savePlotGroup`): only the plots whose label really moves are
 * sent, one after the other, and the first one the server does not accept stops the run. What was accepted stays; nothing else is claimed.
 */
import { groupNameOf, type GroupablePlot } from './groupsOfCrop';
import type { PlotGroupFailure } from './plotGroupClient';
import { savePlotGroup, type SavePlotGroupResult } from './savePlotGroup';

export interface GroupChange { plotId: string; groupName: string | null }

/**
 * Saving the editor: every chosen plot gets `name`; a plot of the group being edited (`original`, null for a new group) that is no longer
 * chosen is cleared. A plot that already carries what it should is not sent.
 */
export function changesToSave(plots: readonly GroupablePlot[], original: string | null, name: string, chosen: readonly string[]): GroupChange[] {
    return plots.flatMap((plot): GroupChange[] => {
        const current = groupNameOf(plot);
        if (chosen.includes(plot.id)) return current === name ? [] : [{ plotId: plot.id, groupName: name }];
        return original !== null && current === original ? [{ plotId: plot.id, groupName: null }] : [];
    });
}

/** Removing a group: its label comes off the plots that carry it. The plots and their records are not touched. */
export function removalOf(plots: readonly GroupablePlot[], name: string): GroupChange[] {
    return plots.filter(plot => groupNameOf(plot) === name).map(plot => ({ plotId: plot.id, groupName: null }));
}

export interface GroupSaveOutcome {
    /** How many changes the server accepted. */
    done: number;
    total: number;
    /** Why the run stopped; null when every change was accepted. */
    failure: PlotGroupFailure | null;
}

export async function saveGroupChanges(
    changes: readonly GroupChange[],
    save: (plotId: string, groupName: string | null) => Promise<SavePlotGroupResult> = savePlotGroup,
): Promise<GroupSaveOutcome> {
    let done = 0;
    for (const change of changes) {
        const result = await save(change.plotId, change.groupName);
        if (result.saved === false) return { done, total: changes.length, failure: result.reason };
        done += 1;
    }
    return { done, total: changes.length, failure: null };
}
