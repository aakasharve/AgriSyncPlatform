/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (B9) - THE FARM JOB SATHI COULD NOT PLACE, asked on the saved screen.
 *
 * The sorting heard a job nobody does ("नाती लावणे", heard for "माती लावणे"). The server does not store it as work: it takes the row out
 * of `cropActivities` and sends it back WHOLE on one unclear item (A2, `FarmOperationGuard.cs`):
 *   `{ id: "unclear_op_<n>", rawText: his words (or the title), reason: "unknown_vocabulary", kind: "farmOperation",
 *      suggestedRephrase?: the ONE near job, row: the removed row }`.
 * The phone reads that item off the PARSE (its `.passthrough()` keeps `kind`, `suggestedRephrase` and `row`) while the saved screen is
 * open. The record never holds those keys: it keeps each unclear part as the strict `{id, rawText, reason}` (`unclearSegmentsFrom`), so
 * after the screen closes his words stay "not understood", and the question is not asked again (founder gate G2).
 *
 * "हो" is a new record version (P3) that puts the row back with only its title changed (its id, place marks and numbers kept, so a
 * `linkedActivityId` naming it resolves again), takes that unclear part off the record, and names the job on the labour part whose
 * words hold the row's words (the server took that part's job away with the row; the same whole-word rule put it there,
 * `LabourPartsGuard.JobTitleWithin`). No count is touched (P7) and nothing is made up (P4): a row the phone cannot read as crop work
 * comes back as his job title and his words only.
 */
import { CropActivityEventSchema } from '../../../../domain/ai/contracts/AgriLogResponseSchema';
import { textOf } from '../../../../domain/logs/unclearSegments';
import type { LabourPart } from '../../../../domain/types/log.labour.types';
import type { CropActivityEvent, DailyLog } from '../../../../types';

/** The unclear kind the server writes for a farm job it could not place (`FarmOperationGuard.Kind`). */
const FARM_OPERATION = 'farmOperation';

/** One farm job to ask him about. */
export interface OperationSuggestion {
    /** The unclear part's id, as the record keeps it ("unclear_op_1"). */
    segmentId: string;
    /** His words (or the heard title when there were none). */
    heard: string;
    /** The one known job near what was heard; absent when none or more than one was near (no guess, P4). */
    suggested?: string;
    /** The work row the server took out, whole. */
    row?: Record<string, unknown>;
}

/** His answer on the card. */
export type SuggestionAnswer = 'yes' | 'other' | 'again';

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The farm-job questions among a parse's unclear items: only `kind: "farmOperation"`, each with an id and his words. Never throws;
 * anything else is shed. A repeated id is one question (the first stays), as the record keeps one part per id.
 */
export function operationSuggestionsFrom(unclearSegments: unknown): OperationSuggestion[] {
    if (!Array.isArray(unclearSegments)) return [];
    const seen = new Set<string>();
    return unclearSegments.flatMap((raw): OperationSuggestion[] => {
        if (!isObject(raw) || raw.kind !== FARM_OPERATION) return [];
        const segmentId = textOf(raw.id);
        const heard = textOf(raw.rawText);
        if (!segmentId || !heard || seen.has(segmentId)) return [];
        seen.add(segmentId);
        const suggested = textOf(raw.suggestedRephrase);
        return [{ segmentId, heard, ...(suggested && { suggested }), ...(isObject(raw.row) && { row: raw.row }) }];
    });
}

/** Words as the server compares them (`LabourPartsGuard.Plain`): lower case, letters, digits and vowel signs, one space between. */
const plain = (text: unknown): string => textOf(text).toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

/** The row as it comes back: the whole row, its title the job he confirmed. A row the phone cannot read is his title and his words.
 *  Merge-gate ruling (B9 item 6): the job codes (`workTypes`) and the reading (`systemInterpretation`) the model made of the MISHEARD
 *  job are dropped - he never confirmed them, and they would count the wrong job in the day summary and score (P4). */
function restoredRow(s: OperationSuggestion, title: string): CropActivityEvent {
    const { workTypes: _misheardCodes, systemInterpretation: _misheardReading, ...row } = s.row ?? {};
    const id = textOf(row.id) ? (row.id as string) : s.segmentId;
    const whole = CropActivityEventSchema.safeParse({ ...row, id, title });
    return (whole.success ? whole.data : { id, title, sourceText: s.heard }) as CropActivityEvent;
}

/**
 * "हो": what changes on the record. Only the keys that change: the crop work with the row back (a row of the same id is replaced,
 * never doubled), the unclear parts without this one, and the labour rows when a part's job was filled. Nothing for a question with no
 * near job (there is no "हो" to it).
 */
export function acceptSuggestedOperation(log: DailyLog, s: OperationSuggestion): Partial<DailyLog> {
    if (!s.suggested) return {};
    const row = restoredRow(s, s.suggested);
    const updates: Partial<DailyLog> = {
        cropActivities: [...(log.cropActivities ?? []).filter(a => a.id !== row.id), row],
        unclearSegments: (log.unclearSegments ?? []).filter(u => u.id !== s.segmentId),
    };
    const words = plain(row.sourceText);
    if (!words) return updates;
    // A part with no job whose words hold the row's words, whole words only (the server's rule that named it before).
    const named = (p: LabourPart): boolean => !textOf(p.activity) && ` ${plain(p.sourceText)} `.includes(` ${words} `);
    if (!(log.labour ?? []).some(event => event.parts?.some(named))) return updates;
    const labour = (log.labour ?? []).map(event => (event.parts?.some(named)
        ? { ...event, parts: event.parts.map(p => (named(p) ? { ...p, activity: s.suggested } : p)) }
        : event));
    return { ...updates, labour };
}
