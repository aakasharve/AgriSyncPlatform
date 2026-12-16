/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, picture r16-review, founder 16 Dec 2026: "One crop picture as canonical if
 * crop, then flagged by Plot Numbers; the intention is user should be able to get understanding of on which plots work is being recorded for
 * that day and whole farm with one picture"). Pure.
 *
 * "आजचा आढावा" (`DayFeedSheet`) groups the day's voice notes by PLACE: one group per crop · plots a note is about, one for the whole farm
 * ("संपूर्ण शेत"), one for a note whose place is not decided yet (D-204). A recording that named two plots stays ONE note (R14 B10): it sits in
 * the one group that names both plots, never twice. From the same groups the top picture is drawn: a crop's plots, each flagged when a note of
 * that day is about it, and the whole farm flagged when whole-farm work was told. Nothing is summed (P4); a plot nobody told about is plain.
 */
import type { CropProfile } from '../../../types';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { openPlaceWords } from '../../logs/components/openPlace/openPlaceWords';
import { cropColorOf } from '../../context/components/CropPlotPicker';
import { cropWordsOf } from '../../context/components/PlotSelector';
import { naturalOrder, plotShortName } from '../../context/components/plotSelectorRules';
import { cropNameIn } from '../../logs/components/voiceResult/partNames';
import type { DayRecording } from './dayRecordings';

const FARM_GLOBAL = 'FARM_GLOBAL';
const FARM_COLOR = 'bg-stone-600';
const OPEN_COLOR = 'bg-stone-400';

type Part =
    | { kind: 'plot'; cropId: string; plotId: string; plotName: string; cropName: string }
    | { kind: 'crop'; cropId: string; cropName: string }
    | { kind: 'farm' }
    | { kind: 'open' };

const partKey = (p: Part): string => (p.kind === 'plot' ? `plot:${p.plotId}` : p.kind === 'crop' ? `crop:${p.cropId}` : p.kind);

/** The places one recording is about, once each, from its logs. A log that names nothing is the whole farm's. */
function partsOf(rec: DayRecording): Part[] {
    const seen = new Map<string, Part>();
    const add = (p: Part) => { if (!seen.has(partKey(p))) seen.set(partKey(p), p); };
    for (const log of rec.logs) {
        if (isOpenPlaceLog(log)) { add({ kind: 'open' }); continue; }
        const selection = log.context?.selection ?? [];
        if (selection.length === 0) { add({ kind: 'farm' }); continue; }
        for (const s of selection) {
            if (!s.cropId || s.cropId === FARM_GLOBAL) { add({ kind: 'farm' }); continue; }
            const ids = s.selectedPlotIds ?? [];
            if (ids.length === 0) { add({ kind: 'crop', cropId: s.cropId, cropName: s.cropName ?? '' }); continue; }
            ids.forEach((plotId, i) => add({ kind: 'plot', cropId: s.cropId, plotId, plotName: s.selectedPlotNames?.[i] ?? '', cropName: s.cropName ?? '' }));
        }
    }
    return [...seen.values()];
}

export interface NoteGroup {
    /** Stable for the day: the places it names. */
    key: string;
    /** "ऊस · S1", "ऊस · S1, S2", "संपूर्ण शेत", or "प्लॉट ठरलेला नाही". The crop once, each plot by its short name. */
    label: string;
    /** The first crop's colour class (a quiet grey for the whole farm and for a place not decided). */
    color: string;
    farm: boolean;
    undecided: boolean;
    /** The plots the notes of this group are about. */
    plotIds: string[];
    recs: DayRecording[];
}

export interface DayGroups {
    groups: NoteGroup[];
    /** A plot id -> the first group a note about it sits in (what a flagged chip scrolls to). */
    groupOfPlot: Map<string, string>;
    /** The first group with whole-farm work in it, when whole-farm work was told. */
    farmGroup: string | null;
    /** A note's place tag, for the "by type" lines. */
    tagOf: (rec: DayRecording) => { label: string; color: string };
}

/** The day's notes grouped by place, in the order each place was first told (the notes arrive in time order). */
export function groupNotesByPlace(notes: readonly DayRecording[], crops: readonly CropProfile[], language: string | null | undefined, wholeFarm: string): DayGroups {
    const byId = new Map(crops.map(c => [c.id, c]));
    const groups = new Map<string, NoteGroup>();
    const groupOfRec = new Map<string, NoteGroup>();
    for (const rec of notes) {
        const parts = partsOf(rec);
        const key = parts.map(partKey).sort().join('|') || 'farm';
        let group = groups.get(key);
        if (!group) {
            // one segment per crop: the crop once, then its plots by their short names
            const segments: string[] = [];
            const byCrop = new Map<string, { name: string; plots: string[] }>();
            for (const p of parts) {
                if (p.kind !== 'plot' && p.kind !== 'crop') continue;
                const crop = byId.get(p.cropId);
                const at = byCrop.get(p.cropId) ?? { name: cropNameIn(crop?.name ?? p.cropName, language) || p.cropName, plots: [] };
                if (p.kind === 'plot') {
                    const plot = crop?.plots.find(x => x.id === p.plotId);
                    const name = plot ? plotShortName(plot.name, crop ? cropWordsOf(crop) : []) : p.plotName;
                    if (name && !at.plots.includes(name)) at.plots.push(name);
                }
                byCrop.set(p.cropId, at);
            }
            for (const { name, plots } of byCrop.values()) segments.push([name, plots.join(', ')].filter(Boolean).join(' · '));
            if (parts.some(p => p.kind === 'farm')) segments.push(wholeFarm);
            if (parts.some(p => p.kind === 'open')) segments.push(openPlaceWords(language).undecided);
            const firstCrop = parts.find(p => p.kind === 'plot' || p.kind === 'crop') as Extract<Part, { cropId: string }> | undefined;
            const farm = parts.some(p => p.kind === 'farm');
            group = {
                key,
                label: segments.join(' / ') || wholeFarm,
                color: firstCrop ? cropColorOf(byId.get(firstCrop.cropId)?.color) : farm || parts.length === 0 ? FARM_COLOR : OPEN_COLOR,
                farm: farm || parts.length === 0,
                undecided: parts.some(p => p.kind === 'open'),
                plotIds: parts.flatMap(p => (p.kind === 'plot' ? [p.plotId] : [])),
                recs: [],
            };
            groups.set(key, group);
        }
        group.recs.push(rec);
        groupOfRec.set(rec.key, group);
    }
    const list = [...groups.values()];
    const groupOfPlot = new Map<string, string>();
    for (const g of list) for (const id of g.plotIds) if (!groupOfPlot.has(id)) groupOfPlot.set(id, g.key);
    return {
        groups: list,
        groupOfPlot,
        farmGroup: list.find(g => g.farm)?.key ?? null,
        tagOf: rec => {
            const g = groupOfRec.get(rec.key);
            return g ? { label: g.label, color: g.color } : { label: wholeFarm, color: FARM_COLOR };
        },
    };
}

export interface PictureRow {
    cropId: string;
    crop: CropProfile;
    /** Every plot of the crop in natural number order, each flagged when a note of the day is about it. */
    plots: Array<{ id: string; short: string; flagged: boolean }>;
}

/** The top picture's rows: one per crop that has plots (the farm's own order), a plot flagged when the day has a note about it. */
export function pictureRowsOf(crops: readonly CropProfile[], groupOfPlot: ReadonlyMap<string, string>): PictureRow[] {
    return crops.filter(c => (c.plots ?? []).length > 0).map(crop => {
        const words = cropWordsOf(crop);
        const order = naturalOrder(crop.plots.map(p => p.name));
        return {
            cropId: crop.id,
            crop,
            plots: order.map(i => crop.plots[i]).map(p => ({ id: p.id, short: plotShortName(p.name, words), flagged: groupOfPlot.has(p.id) })),
        };
    });
}
