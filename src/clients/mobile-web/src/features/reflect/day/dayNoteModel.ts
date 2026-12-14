/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14 B10 (founder round 2, card 2; merge-gate round 2 rulings 3 and 4) - what ONE voice note's card on "आजचा आढावा"
 * reads, beyond what the recording view already holds. Pure.
 *   - the groups it has, each with how many lines this note gave it ("मजूर 2"): only groups with something, in the result
 *     screen's own order (`PARTS`, all eight, none added). A count of THIS note's lines, never a value added up, and never
 *     across notes (P4);
 *   - its title: up to two understood jobs joined with " · ", then the app's "+N" when there are more; a note that understood
 *     no job keeps the feed card's headline rule (`DayRecording.headline`).
 */
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { partNameIn } from '../../logs/components/voiceResult/partNames';
import { PARTS, type PartKey, type RecordingView } from '../../logs/components/voiceResult/resultModel';
import type { DayRecording } from './dayRecordings';

export interface GroupCount {
    part: PartKey;
    /** The group's existing name, in his language. */
    label: string;
    /** How many lines of this note are in the group. */
    count: number;
}

/** The groups this note said something in, in `PARTS` order, with how many of its lines each holds. */
export function groupCountsOf(view: RecordingView, language?: string | null): GroupCount[] {
    return PARTS
        .map(p => ({ part: p.key, label: partNameIn(p.key, language), count: view.entries.filter(e => e.part === p.key).length }))
        .filter(g => g.count > 0);
}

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
