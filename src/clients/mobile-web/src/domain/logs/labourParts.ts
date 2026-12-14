/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A1b-phone, design A0) - THE PARTS OF A LABOUR TOTAL ("15 जण होती. त्यातल्या 5
 * जणांनी नाती लावली. 10 जणांनी सरी काढल्या." = one row of 15 with parts 5 and 10), kept with the record so they are still there after
 * a reload and on another phone.
 *
 * Labour rows are not in the content document, so the parts travel BESIDE its buckets (`content.labourParts`, `_log_content.zod.ts`
 * `ZLabourPartsEntry`): one entry per labour row that has parts, its `id` = the row's `labourAssignmentId` (never its position),
 * each part exactly the contract's `{id, count?, activity?, sourceText?}`. An overlay, never a headcount (P7): nothing here reads
 * or changes a row's `count`, and the parts are never added up.
 *
 * `labourPartsFrom` is the ONE rule for what is kept - on the wire (from the record's rows), on the pull (from the server's stored
 * entries) and for "did this edit change them?" - so the three can never disagree, and `MutationQueue.enqueue` (which refuses a
 * payload the contract refuses) never throws on what this builds:
 *   - at most 50 entries and 20 parts an entry; an entry only for a row with an assignment id the contract can carry (1..64), the
 *     first row of a repeated id;
 *   - `count` only when it is a whole number from 1 to 10000 - otherwise the part loses its count and keeps its words: never
 *     rounded, never cut down to fit (P4);
 *   - `activity` and `sourceText` clamped to the contract's bounds (never refused, P9);
 *   - a part that says nothing (no count, no job, no words) dropped; a repeated given id dropped (the first stays); a part with no
 *     id gets one by its place (`part_<n>`, the sorting's own naming) that never clashes with a given one.
 * Never `null` anywhere: a value it cannot keep is left out.
 */
import {
    LOG_CONTENT_ITEM_ID_MAX,
    LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX,
    LOG_CONTENT_LABOUR_PARTS_MAX,
    LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX,
    LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX,
    LOG_CONTENT_LABOUR_PART_COUNT_MAX,
    LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX,
} from '../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import type { LabourPart } from '../types/log.labour.types';
import { clamp, textOf } from './unclearSegments';

/** One part as the contract carries it. */
export interface LogLabourPart {
    id: string;
    count?: number;
    activity?: string;
    sourceText?: string;
}

/** One labour row's parts as the contract carries them: `id` is the row's `labourAssignmentId`. */
export interface LogLabourParts {
    id: string;
    parts: LogLabourPart[];
}

/** A whole number from 1 to the contract's ceiling, else nothing. */
const countOf = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= LOG_CONTENT_LABOUR_PART_COUNT_MAX ? value : undefined;

/** One row's parts by the keeping rule; `[]` when none is left. Also what a screen draws (A1c), so it never shows a part the wire drops. */
export function partsFrom(source: unknown): LogLabourPart[] {
    if (!Array.isArray(source)) return [];
    // Pass 1: the parts that say something, each with the id the source GAVE it (if any); a repeated given id goes.
    const given = new Set<string>();
    const said: Array<{ index: number; id: string; part: Omit<LogLabourPart, 'id'> }> = [];
    source.forEach((raw, index) => {
        if (raw === null || typeof raw !== 'object') return;
        const value = raw as { id?: unknown; count?: unknown; activity?: unknown; sourceText?: unknown };
        const count = countOf(value.count);
        const activity = clamp(textOf(value.activity), LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX);
        const sourceText = clamp(textOf(value.sourceText), LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX);
        if (count === undefined && !activity && !sourceText) return;
        const id = clamp(textOf(value.id), LOG_CONTENT_ITEM_ID_MAX);
        if (id) {
            if (given.has(id)) return;
            given.add(id);
        }
        said.push({ index, id, part: { ...(count !== undefined && { count }), ...(activity && { activity }), ...(sourceText && { sourceText }) } });
    });
    // Pass 2: a part with no id is named by its place; a name some part already owns gets a free one (`part_<n>_2`, ...).
    const used = new Set(given);
    return said.slice(0, LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX).map(({ index, id, part }): LogLabourPart => {
        let own = id;
        if (!own) {
            own = `part_${index + 1}`;
            for (let k = 2; used.has(own); k++) own = `part_${index + 1}_${k}`;
            used.add(own);
        }
        return { id: own, ...part };
    });
}

/**
 * The parts to send, from a record's labour rows (`log.labour`). Never throws: a non-array, a `null` row or a field of the wrong
 * type is shed. `undefined` when no row has a part left, so no key is written.
 */
export function labourPartsFrom(labour: unknown): LogLabourParts[] | undefined {
    if (!Array.isArray(labour)) return undefined;
    const seen = new Set<string>();
    const entries: LogLabourParts[] = [];
    for (const raw of labour) {
        if (raw === null || typeof raw !== 'object') continue;
        const row = raw as { labourAssignmentId?: unknown; parts?: unknown };
        const id = typeof row.labourAssignmentId === 'string' ? row.labourAssignmentId : '';
        // An id is never cut to fit: a shortened one would name another row (or none) on the server.
        if (!id || id.length > LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX || seen.has(id)) continue;
        seen.add(id);
        const parts = partsFrom(row.parts);
        if (parts.length > 0) entries.push({ id, parts });
    }
    const kept = entries.slice(0, LOG_CONTENT_LABOUR_PARTS_MAX);
    return kept.length > 0 ? kept : undefined;
}

/** Did this edit change the parts as they go on the wire (so the server must be told)? */
export function changesLabourParts(before: { labour?: unknown }, after: { labour?: unknown }): boolean {
    return JSON.stringify(labourPartsFrom(before.labour) ?? null) !== JSON.stringify(labourPartsFrom(after.labour) ?? null);
}

interface RowIds { id?: string; labourAssignmentId?: string; parts?: LabourPart[] }

/**
 * `rows` of labour (a pull's engagement rows) with the server's STORED parts (`content.labourParts`) on the row each entry names
 * (entry id = `labourAssignmentId`), read by the same keeping rule. A row with no entry gets none; an entry naming no row is left.
 */
export function withLabourParts<T extends { labourAssignmentId?: string }>(rows: T[], stated: unknown): T[] {
    if (!Array.isArray(stated)) return rows;
    const asRows = stated.map(entry => (entry !== null && typeof entry === 'object'
        ? { labourAssignmentId: (entry as { id?: unknown }).id, parts: (entry as { parts?: unknown }).parts }
        : entry));
    const byRow = new Map((labourPartsFrom(asRows) ?? []).map(entry => [entry.id, entry.parts]));
    if (byRow.size === 0) return rows;
    return rows.map(row => {
        const parts = row.labourAssignmentId ? byRow.get(row.labourAssignmentId) : undefined;
        return parts ? { ...row, parts } : row;
    });
}

/**
 * A pull whose server states no stored record (its task lines only, so nothing about parts): each row keeps the parts this phone
 * holds for the same engagement. A server that states its record decides instead (`withLabourParts`).
 */
export function keepLabourParts<T extends RowIds>(incoming: T[], existing: readonly T[] | undefined): T[] {
    const held = new Map((existing ?? []).filter(row => row.labourAssignmentId && row.parts !== undefined).map(row => [row.labourAssignmentId as string, row.parts]));
    if (held.size === 0) return incoming;
    return incoming.map(row => {
        const parts = row.parts === undefined && row.labourAssignmentId ? held.get(row.labourAssignmentId) : undefined;
        return parts ? { ...row, parts } : row;
    });
}

// ---- the queued edit's snapshot (register G60): what to put back when he discards an edit ----------------------------------------

/** One labour line's parts as they stood before an edit (`parts` absent = it had none). Phone only, never sent. */
export interface HeldLabourParts { id?: string; labourAssignmentId?: string; parts?: LabourPart[] }

const sameRow = (a: RowIds, b: RowIds): boolean =>
    (!!a.labourAssignmentId && a.labourAssignmentId === b.labourAssignmentId) || (!!a.id && a.id === b.id);

const asSent = (parts: unknown): string => JSON.stringify(partsFrom(parts));

/** Each labour line whose parts `after` holds differently from `before`, with its parts as `before` held them. */
export function labourPartsBefore(before: { labour?: readonly RowIds[] }, after: { labour?: readonly RowIds[] }): HeldLabourParts[] {
    const now = after.labour ?? [];
    return (before.labour ?? []).flatMap(was => {
        const is = now.find(row => sameRow(row, was));
        if (!is || asSent(is.parts) === asSent(was.parts)) return [];
        return [{
            ...(was.id && { id: was.id }),
            ...(was.labourAssignmentId && { labourAssignmentId: was.labourAssignmentId }),
            ...(was.parts !== undefined && { parts: was.parts }),
        }];
    });
}

/** `rows` of labour with each held line's parts as they were; every other line is left as it is. */
export function putLabourPartsBack<T>(rows: T[], held: unknown): T[] {
    if (!Array.isArray(held)) return rows;
    return rows.map(value => {
        const was = (held as HeldLabourParts[]).find(h => sameRow(value as RowIds, h));
        if (!was) return value;
        const restored = { ...(value as Record<string, unknown>) };
        if (was.parts !== undefined) restored.parts = was.parts;
        else delete restored.parts;
        return restored as T;
    });
}

/** The held lines of two queued edits: for a line both held, what stood before the EARLIER edit wins. */
export function mergeHeldLabourParts(earlier: unknown, later: unknown): HeldLabourParts[] | undefined {
    const first = Array.isArray(earlier) ? earlier as HeldLabourParts[] : [];
    const rest = (Array.isArray(later) ? later as HeldLabourParts[] : []).filter(l => !first.some(f => sameRow(f, l)));
    const all = [...first, ...rest];
    return all.length > 0 ? all : undefined;
}
