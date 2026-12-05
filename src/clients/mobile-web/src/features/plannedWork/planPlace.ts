/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (G33, phone half; doctrine P4) - the place on the plan form, and what a recording
 * does to it. Speech owns at most the ONE thing it put there (a plot, or the whole farm). Whatever he chose by hand is his: tapping
 * beside speech's plot does not make that plot his, and a later recording that names no place takes back speech's one only. Pure.
 */

/** The selector's own id for "संपूर्ण शेत". */
export const WHOLE_FARM = 'FARM_GLOBAL';

/** What the crop -> plot selector holds, and which of its two steps is open. */
export interface PlanPlace {
    crops: string[];
    plots: Record<string, string[]>;
    step: 'crop' | 'plot';
}

export const NO_PLACE: PlanPlace = { crops: [], plots: {}, step: 'crop' };

/** What a recording's words named: one plot, or the whole farm. */
export type NamedPlace = { cropId: string; plotId: string } | 'farm';

export const placeIdOf = (named: NamedPlace): string => (named === 'farm' ? WHOLE_FARM : named.plotId);

export const isChosen = (place: PlanPlace, id: string): boolean => (id === WHOLE_FARM
    ? place.crops.includes(WHOLE_FARM)
    : Object.values(place.plots).some(ids => ids.includes(id)));

const only = (named: NamedPlace): PlanPlace => (named === 'farm'
    ? { crops: [WHOLE_FARM], plots: {}, step: 'plot' }
    : { crops: [named.cropId], plots: { [named.cropId]: [named.plotId] }, step: 'plot' });

/** The place without that one thing. A crop that loses its last plot goes with it; the rest is untouched. */
function without(place: PlanPlace, id: string): PlanPlace {
    if (!isChosen(place, id)) return place;
    const emptied = Object.keys(place.plots).filter(cropId => place.plots[cropId].length > 0 && place.plots[cropId].every(plotId => plotId === id));
    const crops = place.crops.filter(cropId => cropId !== id && !emptied.includes(cropId));
    const plots = Object.fromEntries(Object.entries(place.plots)
        .filter(([cropId]) => !emptied.includes(cropId))
        .map(([cropId, ids]) => [cropId, ids.filter(plotId => plotId !== id)]));
    return crops.length === 0 ? NO_PLACE : { ...place, crops, plots };
}

/**
 * A recording was understood.
 * @param now      the place on the form
 * @param bySpeech the one thing on it that an earlier recording put there (null = nothing, or he has since taken it off)
 * @param named    what this recording's words named (null = no place, or words that fit none)
 * A place not yet on the form becomes THE place, and is speech's. One already there and chosen by his hand stays his.
 */
export function placeAfterSpeech(now: PlanPlace, bySpeech: string | null, named: NamedPlace | null): { place: PlanPlace; bySpeech: string | null } {
    if (named && !isChosen(now, placeIdOf(named))) return { place: only(named), bySpeech: placeIdOf(named) };
    if (named && placeIdOf(named) === bySpeech) return { place: now, bySpeech };
    return { place: bySpeech ? without(now, bySpeech) : now, bySpeech: null };
}
