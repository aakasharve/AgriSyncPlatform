/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; merge-gate round 2 rulings 3 and 4; B10 review rulings 1, 3 and 5) - what ONE voice
 * note's card on "आजचा आढावा" reads, beyond what the recording view already holds. Pure.
 *   - the groups it has, in the result screen's own order (`PARTS`, all eight, none added), each with how many lines this
 *     note gave it ("पाणी 2"). मजूर is different (P4): a number beside it reads as PEOPLE, so it carries the one count he
 *     said, and only when the note has exactly one labour row with a said count (an A1 total row with its parts is one
 *     row: its total). Otherwise the name alone. Rows are never added up, and nothing is added up across notes;
 *   - its title: up to two understood jobs joined with " · ", then the app's "+N" when there are more; a note that
 *     understood no job keeps the feed card's headline rule (`DayRecording.headline`);
 *   - its place: crop · plots, one per crop it named, the crop in his language and the plots as he named them; "not
 *     decided yet" (D-204) for a record whose place is open; the whole farm when it names no crop.
 */
import type { DailyLog } from '../../../types';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { openPlaceWords } from '../../logs/components/openPlace/openPlaceWords';
import { cropNameIn, partNameIn } from '../../logs/components/voiceResult/partNames';
import { PARTS, type PartKey, type RecordingView } from '../../logs/components/voiceResult/resultModel';
import type { DayRecording } from './dayRecordings';

export interface GroupCount {
    part: PartKey;
    /** The group's existing name, in his language. */
    label: string;
    /** The number beside the name; `null` = the name alone (मजूर without one count he said). */
    count: number | null;
}

/** The ONE crew size he said for the note: exactly one labour row, and that row's own count. Never a sum. */
export function saidLabourCountOf(logs: readonly DailyLog[]): number | null {
    const rows = logs.flatMap(l => l.labour ?? []);
    if (rows.length !== 1) return null;
    const count = rows[0].count;
    return typeof count === 'number' && count > 0 ? count : null;
}

/** The groups this note said something in, in `PARTS` order; `logs` = the note's logs (its labour rows). */
export function groupCountsOf(view: RecordingView, language: string | null | undefined, logs: readonly DailyLog[]): GroupCount[] {
    return PARTS.flatMap(p => {
        const lines = view.entries.filter(e => e.part === p.key).length;
        if (lines === 0) return [];
        return [{ part: p.key, label: partNameIn(p.key, language), count: p.key === 'labour' ? saidLabourCountOf(logs) : lines }];
    });
}

/** "मजूर 15", "पाणी 2", or "मजूर" alone; the number in his language's digits. */
export const groupChipText = (g: GroupCount, language: string | null | undefined): string =>
    (g.count === null ? g.label : `${g.label} ${digitsFor(g.count, language)}`);

const TITLE_JOBS = 2;

/**
 * Up to two understood jobs (crop work the server found in his words), then "+N" for the rest; with none, the headline.
 * A job reads as the result screen reads it (its title, and his note on it when there is one).
 */
export function noteTitleOf(rec: DayRecording, language?: string | null): string {
    const jobs = [...new Set(rec.view.entries
        .filter(e => e.part === 'crop' && e.verified)
        .map(e => (e.value ?? '').trim())
        .filter(Boolean))];
    if (jobs.length === 0) return rec.headline;
    const more = jobs.length - TITLE_JOBS;
    return `${jobs.slice(0, TITLE_JOBS).join(' · ')}${more > 0 ? ` ${digitsFor(`+${more}`, language)}` : ''}`;
}

const FARM_GLOBAL = 'FARM_GLOBAL';

/**
 * Where the note was about, one line per crop: "द्राक्ष · सोनाका, थॉम्पसन"; a crop with no plot by its name ("ऊस"); "not
 * decided yet" for an open place; `[wholeFarm]` when it names no crop. Names follow his language (`cropNameIn`); a plot's name
 * is his own text, shown as he gave it.
 */
export function notePlacesOf(rec: DayRecording, language: string | null | undefined, wholeFarm: string): string[] {
    const byCrop = new Map<string, { crop: string; plots: string[] }>();
    const open: string[] = [];
    for (const log of rec.logs) {
        if (isOpenPlaceLog(log)) {
            open.push(openPlaceWords(language).undecided);
            continue;
        }
        for (const s of log.context?.selection ?? []) {
            if (!s.cropId || s.cropId === FARM_GLOBAL) continue;
            const at = byCrop.get(s.cropId) ?? { crop: cropNameIn(s.cropName, language) || s.cropName || '', plots: [] };
            for (const plot of s.selectedPlotNames ?? []) if (plot && !at.plots.includes(plot)) at.plots.push(plot);
            byCrop.set(s.cropId, at);
        }
    }
    const crops = [...byCrop.values()].map(({ crop, plots }) => [crop, plots.join(', ')].filter(Boolean).join(' · ')).filter(Boolean);
    const all = [...new Set([...crops, ...open])];
    return all.length > 0 ? all : [wholeFarm];
}
