/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3, founder decision D-228; R15 sheet A3 r15-pic-sari) - "सरी सोडल्या"
 * on a day the water did not run. Pure.
 *
 * सरी सोडणे can mean the work on the furrows, or letting water into them. When the SAME record says the water did not run (its
 * stoppage stops the water, or a water row says it was not given) and no water was given, Sathi cannot know which he meant, so the
 * saved screen asks instead of guessing. Asked about a crop work row whose words hold a furrow word right before "सोड…" ("सऱ्या
 * सोडल्या", "सरी सोडल्या"); never about "सरी काढल्या" (the work, plainly) or "सरीत पाणी सोडलं" (water, plainly).
 *
 * The answer "सरीत पाणी सोडलं" is a new record version (P3): each such row becomes a water row in his same words - no hours, no
 * litres, no method (none were said, P4) - and a labour PART whose words hold the phrase is named "पाणी देणे". No count is touched
 * (P7). A labour ROW's job is not changed here: only its counts and hours travel to the server (`buildLabourCorrections`), so a
 * change of its job would live on this phone alone (P10). "सरीचं काम केलं" changes nothing: the record already says the work.
 */
import { isCompletedIrrigationEvent, isIssueOnlyIrrigation } from '../../../../core/domain/services/IrrigationCompletionService';
import type { CropActivityEvent, DailyLog, IrrigationEvent } from '../../../../types';
import type { LabourEvent } from '../../../../domain/types/log.labour.types';
import { blockerOf } from './resultModel';

/** What a labour part's job becomes when he says the water was let in. The sorting's own word for watering work. */
const WATER_JOB = 'पाणी देणे'; // PROPOSED (Marathi) - the irrigation word the sorting already uses (MarathiPromptData "पाणी देणे")

/** A furrow word right before a "release" word: "सऱ्या सोडल्या", "सरी सोडल्या", "सर्‍या सोडल्या". Never with a word between them. */
const FURROW_LET = /(?<![\p{L}\p{M}])(?:सरी|सऱ्या|सर्‍या|सर्या|सऱ्यां|सरीं)\s*सोड[\p{L}\p{M}]*/u;

/** One question: per crop work row group across the plots of this talk (one log per plot, the same row in each). */
export interface FurrowQuestion {
    /** Stable for this talk: `furrow:<the row's id before its plot mark>`. */
    key: string;
    /** The furrow words as he said them ("सऱ्या सोडल्या"). */
    phrase: string;
    /** The clause of his words around them ("5 जणांनी सऱ्या सोडल्या"), else the row's own words. */
    heard: string;
    /** The stoppage as he said it (the record's own), or '' when none is written. */
    stop: string;
    /** The rows asked about, per record. */
    targets: Array<{ logId: string; rowIds: string[] }>;
}

export type FurrowAnswer = 'work' | 'water' | 'again';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const baseIdOf = (id: string): string => (id.includes('::') ? id.slice(0, id.indexOf('::')) : id);

/** The furrow phrase of a row: from his words first, then the row's title. */
function phraseOf(row: CropActivityEvent): string | null {
    for (const words of [text(row.sourceText), text(row.title)]) {
        const hit = words.match(FURROW_LET);
        if (hit) return hit[0].trim();
    }
    return null;
}

/** The same record says the water did not run, and none was given. */
function waterDidNotRun(log: DailyLog): boolean {
    const water = log.irrigation ?? [];
    if (water.some(e => e.role !== 'spray-carrier' && !isIssueOnlyIrrigation(e) && isCompletedIrrigationEvent(e))) return false;
    return (log.disturbance?.blockedSegments ?? []).includes('irrigation') || water.some(isIssueOnlyIrrigation);
}

/** The clause of his transcript that holds the phrase (between punctuation), when there is one. */
function clauseOf(transcript: string, phrase: string): string | null {
    const clause = transcript.split(/[.,।!?\n]/).map(c => c.trim()).find(c => c.includes(phrase));
    return clause && clause.length <= 80 ? clause : null;
}

export function furrowQuestionsOf(logs: readonly DailyLog[], language: string | null | undefined): FurrowQuestion[] {
    const byKey = new Map<string, FurrowQuestion>();
    for (const log of logs) {
        if (log.deletion || !waterDidNotRun(log)) continue;
        for (const row of log.cropActivities ?? []) {
            const phrase = row.id ? phraseOf(row) : null;
            if (!phrase) continue;
            const key = `furrow:${baseIdOf(row.id)}`;
            const known = byKey.get(key);
            if (known) {
                const target = known.targets.find(t => t.logId === log.id);
                if (target) target.rowIds.push(row.id); else known.targets.push({ logId: log.id, rowIds: [row.id] });
                continue;
            }
            const heard = clauseOf(text(log.fullTranscript), phrase) ?? (text(row.sourceText) || phrase);
            byKey.set(key, { key, phrase, heard, stop: blockerOf(log, language)?.value ?? '', targets: [{ logId: log.id, rowIds: [row.id] }] });
        }
    }
    return [...byKey.values()];
}

/** Words as compared for "this part holds the phrase": letters, digits and vowel signs, one space between. */
const plain = (v: unknown): string => text(v).toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

/** The water row a work row becomes: his words and the row's place marks, nothing else (no method, hours or litres). */
function waterRowOf(row: CropActivityEvent): IrrigationEvent {
    const r = row as unknown as Record<string, unknown>;
    const id = `${row.id}:water`;
    const out: Record<string, unknown> = { id: id.length <= 128 ? id : row.id };
    const words = text(row.sourceText) || text(row.title);
    if (words) out.sourceText = words;
    if (typeof row.provenanceVerified === 'boolean') out.provenanceVerified = row.provenanceVerified;
    for (const key of ['targetPlotName', 'placeSaid', 'placeWords', 'placeKind', 'placeAnchor', 'placeAnswered']) {
        if (r[key] !== undefined) out[key] = r[key];
    }
    return out as unknown as IrrigationEvent;
}

/**
 * "सरीत पाणी सोडलं": what changes on ONE record. Only the keys that change; `{}` when none of the rows is there any more (an answer
 * already saved, or a record changed meanwhile).
 */
export function furrowWaterUpdates(log: DailyLog, rowIds: readonly string[]): Partial<DailyLog> {
    const rows = (log.cropActivities ?? []).filter(a => rowIds.includes(a.id) && !!phraseOf(a));
    if (rows.length === 0) return {};
    const water = rows.map(waterRowOf);
    const updates: Partial<DailyLog> = {
        cropActivities: (log.cropActivities ?? []).filter(a => !rows.includes(a)),
        irrigation: [...(log.irrigation ?? []).filter(w => !water.some(n => n.id === w.id)), ...water],
    };
    const phrases = rows.map(r => plain(phraseOf(r)));
    const named = (sourceText: unknown): boolean => phrases.some(p => !!p && ` ${plain(sourceText)} `.includes(` ${p} `));
    const labour = log.labour ?? [];
    if (!labour.some(e => e.parts?.some(p => named(p.sourceText) && p.activity !== WATER_JOB))) return updates;
    return {
        ...updates,
        labour: labour.map((e): LabourEvent => (e.parts?.some(p => named(p.sourceText))
            ? { ...e, parts: e.parts.map(p => (named(p.sourceText) ? { ...p, activity: WATER_JOB } : p)) }
            : e)),
    };
}
