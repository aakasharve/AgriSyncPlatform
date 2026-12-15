/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12) — THE PARTS OF WHAT HE SAID
 * THAT SATHI COULD NOT UNDERSTAND, kept WITH the record instead of being dropped at save, so they are still there after a reload
 * and on another phone.
 *
 * One shape everywhere (`LogUnclearSegment`), exactly the contract's `{id, rawText?, reason?}` (`_log_content.zod.ts`
 * `ZUnclearSegment`): the parse's `confidence` / `userMessage` / `highlightRange` are NOT kept. They are a list BESIDE the record's
 * buckets: never a task line, never a money row, never a labour row. `rawText` is HIS words (a words key: erased and withheld with
 * the rest of his words by the server).
 *
 * `unclearSegmentsFrom` is the ONE rule for what is kept, used at the save (from the parse), on the wire (from the record) and on
 * the pull (from the server's document), so the three can never disagree: at most 50 parts, each with a non-empty id (the parse's
 * own, else a stable one by position), `rawText` and `reason` clamped to the contract's bounds (never refused, P9), a part that
 * says nothing (no words and no reason) dropped, and a repeated id the source gave dropped (the contract refuses two parts with one
 * id); a made-up id never clashes with a given one.
 */
import {
    LOG_CONTENT_ITEM_ID_MAX,
    LOG_CONTENT_UNCLEAR_MAX,
    LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX,
    LOG_CONTENT_UNCLEAR_REASON_MAX,
} from '../../../../../../sync-contract/schemas/payloads/_log_content.zod';

/** One part of what he said that was not understood, as a record holds it. */
export interface LogUnclearSegment {
    id: string;
    rawText?: string;
    reason?: string;
}

/** `text` cut to at most `max` UTF-16 units, never ending on half a surrogate pair. Shared with `labourParts.ts`. */
export const clamp = (text: string, max: number): string => {
    if (text.length <= max) return text;
    let cut = text.slice(0, max);
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    return cut;
};

export const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The parts to keep, from anything that may hold them (a parse's `unclearSegments`, a record's, a server document's). Never throws:
 * a non-array, a `null` entry or a field of the wrong type is shed. `undefined` when nothing is left, so no key is written.
 */
export function unclearSegmentsFrom(source: unknown): LogUnclearSegment[] | undefined {
    if (!Array.isArray(source)) return undefined;
    // Pass 1: the parts that say something, each with the id the source GAVE it (if any). A repeated GIVEN id is a repeat of the
    // same part (the contract refuses two): the first stays, the later ones go.
    const given = new Set<string>();
    const parts: Array<{ index: number; id: string; rawText: string; reason: string }> = [];
    source.forEach((raw, index) => {
        if (raw === null || typeof raw !== 'object') return;
        const part = raw as { id?: unknown; rawText?: unknown; reason?: unknown };
        const rawText = clamp(textOf(part.rawText), LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX);
        const reason = clamp(textOf(part.reason), LOG_CONTENT_UNCLEAR_REASON_MAX);
        if (!rawText && !reason) return;
        const id = clamp(textOf(part.id), LOG_CONTENT_ITEM_ID_MAX);
        if (id) {
            if (given.has(id)) return;
            given.add(id);
        }
        parts.push({ index, id, rawText, reason });
    });
    // Pass 2: a part with no id gets one by its place (`unclear_<n>`); when that name is already some part's own id, another free
    // name is made (`unclear_<n>_2`, …) — a real part is never dropped because of a name this rule made up.
    const used = new Set(given);
    const kept = parts.slice(0, LOG_CONTENT_UNCLEAR_MAX).map(({ index, id, rawText, reason }): LogUnclearSegment => {
        let own = id;
        if (!own) {
            own = `unclear_${index + 1}`;
            for (let k = 2; used.has(own); k++) own = `unclear_${index + 1}_${k}`;
            used.add(own);
        }
        return { id: own, ...(rawText && { rawText }), ...(reason && { reason }) };
    });
    return kept.length > 0 ? kept : undefined;
}

/**
 * The parse's unclear parts put on the record that carries his words (the record his words are read from on every screen:
 * the first one holding `fullTranscript`, else the first), and on no other record of the same save — one set of parts said
 * once is never copied onto three plots. Returns the same array, each record unchanged when there is nothing to keep.
 */
export function withUnclearSegments<T extends { fullTranscript?: string; unclearSegments?: LogUnclearSegment[] }>(
    logs: T[],
    parsed: unknown,
): T[] {
    const parts = unclearSegmentsFrom(parsed);
    if (!parts || logs.length === 0) return logs;
    const carrier = logs.find(log => !!log.fullTranscript) ?? logs[0];
    carrier.unclearSegments = parts;
    return logs;
}

/** His words of the unclear parts of these records, in order, for the screen that lists them; `[]` when none kept words. */
export function unclearWordsOf(logs: readonly { unclearSegments?: readonly LogUnclearSegment[] }[]): string[] {
    return logs.flatMap(log => (log.unclearSegments ?? []).map(part => part.rawText?.trim() ?? '')).filter(text => text.length > 0);
}
