/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — WHAT SATHI UNDERSTOOD, as this
 * phone holds it, put on the wire so the server keeps it and no phone ever rebuilds a farmer's
 * record by guessing it back from flattened task lines.
 *
 * THE DOCUMENT IS THE LOG'S OWN BUCKETS, COPIED (`_log_content.zod.ts`): crop work, water,
 * inputs, notes, machinery, expenses and planned work — each item with its values, units,
 * `numbers{…spokenText}`, `sourceText` and `provenanceVerified` — plus the disturbance chip and
 * his whole words (founder D-40 §3). Labour is NOT here: it rides `labour[]` and its own
 * correction route, untouched. Only WHERE the labour was said to be travels beside the buckets
 * (`labourPlace`, register G58), so a record of labour alone can read "plot not decided", and the parts of a labour total
 * (`labourParts`, R14 A1b), keyed by each row's `labourAssignmentId`.
 *
 * NEVER THROWS (doctrine P9). `MutationQueue.enqueue` safe-parses every payload and throws on
 * failure, so the document is checked against the SAME schema here first; a log whose details do
 * not fit (an item with no id, more than the size cap) gets NO content and goes on the wire the
 * old way — the record is never refused over its details.
 */
import {
    LOG_CONTENT_BUCKETS,
    LOG_CONTENT_MAX_BYTES,
    LOG_CONTENT_SCHEMA_VERSION,
    LogContentSchema,
    logContentByteLength,
    type LogContentPayloadType,
} from '../../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import { labourPartsFrom } from '../../../domain/logs/labourParts';
import { labourPlaceOf } from '../../../domain/logs/openPlace';
import { unclearSegmentsFrom } from '../../../domain/logs/unclearSegments';
import { addedFromOf } from '../../../domain/logs/addedFrom';
import { savedByItselfOf } from '../../../domain/logs/savedByItself';
import { type DailyLog } from '../../../types';

export type LogContentPayload = LogContentPayloadType;

/** The buckets the document carries, in the order the server projects task lines from them. */
export const LOG_CONTENT_KEYS = LOG_CONTENT_BUCKETS;

/** JSON-shaped copy: what the wire carries and the server stores (no `undefined`, no functions). */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export interface BuildLogContentOptions {
    /**
     * `true`: a document with no items is still a statement and must reach the server — for an EDIT
     * ("he removed them all") and, since lane OF-S fix pass 4 (R3-2), for every CREATE outside the
     * हजेरी door, so the server holds each record's create-time details and decides alone which of
     * its money must move with it. Without it, a log with no details sends no document.
     */
    evenIfEmpty?: boolean;
    /**
     * R14 A1b-phone — `true` for an EDIT of a record that held labour parts before it. When it now holds none, `labourParts: []`
     * is sent: "he removed them". Without it no key is sent, and the server carries its stored parts forward (A0 §g).
     */
    heldLabourParts?: boolean;
}

/**
 * What a log's details amount to on the wire:
 *   - `content`  — the document, checked against the contract;
 *   - `none`     — nothing to send (the हजेरी door, B002; or no details and not `evenIfEmpty`);
 *   - `withheld` — there ARE details, but they do not fit the contract (over the size cap, or an
 *                  item the contract cannot carry). They stay on this phone, and the farmer is told so
 *                  (review S5) — never only a console line.
 */
export type LogContentOutcome =
    | { kind: 'content'; content: LogContentPayload }
    | { kind: 'none' }
    | { kind: 'withheld'; issues: string[] };

/**
 * The content document of a log, or `undefined` when it has none to send or it does not fit
 * the contract. A labour-door save (`captureScope: 'labour'`) never has one: the farmer
 * confirmed only labour there (B002).
 */
export function buildLogContent(log: DailyLog, options: BuildLogContentOptions = {}): LogContentPayload | undefined {
    const outcome = logContentFor(log, options);
    return outcome.kind === 'content' ? outcome.content : undefined;
}

/** {@link buildLogContent}, saying WHY there is no document when there is none. */
export function logContentFor(log: DailyLog, options: BuildLogContentOptions = {}): LogContentOutcome {
    if (log.captureScope === 'labour') {
        return { kind: 'none' };
    }

    const content: Record<string, unknown> = { schema: LOG_CONTENT_SCHEMA_VERSION };
    if (log.meta?.createdAtISO) {
        content.capturedAtUtc = log.meta.createdAtISO;
    }
    if (typeof log.fullTranscript === 'string' && log.fullTranscript.length > 0) {
        content.fullTranscript = log.fullTranscript;
    }
    for (const bucket of LOG_CONTENT_BUCKETS) {
        const rows = (log as unknown as Record<string, unknown>)[bucket];
        if (Array.isArray(rows) && rows.length > 0) {
            content[bucket] = plain(rows);
        }
    }
    if (log.disturbance && typeof log.disturbance === 'object') {
        content.disturbance = plain(log.disturbance);
    }
    // register G58 / G65 — absent when the labour carries no mark. RELEASE GATE: an older server refuses the key, so the server ships first.
    const labourPlace = labourPlaceOf(log);
    if (labourPlace) {
        content.labourPlace = labourPlace;
    }
    // founder 8 Dec 2026 — added later, from what. Beside the buckets; a record of labour alone carries it too. RELEASE GATE: server first.
    const addedFrom = addedFromOf(log.addedFrom);
    if (addedFrom) {
        content.addedFrom = addedFrom;
    }
    // R18 W3.1 (D-240 B) — saved by itself once the net came back, and when he spoke. Beside the buckets. RELEASE GATE: server first.
    const savedByItself = savedByItselfOf(log.savedByItself);
    if (savedByItself) {
        content.savedByItself = savedByItself;
    }
    // register S6 (D12) — the parts not understood, beside the buckets (never a bucket, never a task line), by the one keeping rule
    // (`unclearSegmentsFrom`: at most 50, clamped to the contract). Absent when there are none. RELEASE GATE: server first.
    // They never cost the record its details: when they alone push the document over the size cap, the LAST parts are left off
    // the wire until it fits, instead of the whole document being withheld. Those parts are LOST once the server answers: its
    // stored (shorter) list then replaces this phone's copy (`preserveLocalOnlyFields`). Far beyond any 60 s recording.
    const unclearSegments = unclearSegmentsFrom(log.unclearSegments);
    if (unclearSegments) {
        content.unclearSegments = unclearSegments;
        while (unclearSegments.length > 0 && logContentByteLength(content) > LOG_CONTENT_MAX_BYTES) unclearSegments.pop();
        if (unclearSegments.length === 0) delete content.unclearSegments;
    }
    // R14 A1b-phone (design A0) — the parts of a labour total, beside the buckets: one entry per labour row that has parts, keyed by
    // its `labourAssignmentId`, by the one keeping rule (`labourPartsFrom`: clamped to the contract, never null). RELEASE GATE: server
    // first. They never cost the record its details: a document they push over the cap, or that fails while holding them, goes
    // without them (on an edit the server then keeps its stored parts).
    const labourParts = labourPartsFrom(log.labour) ?? (options.heldLabourParts ? [] : undefined);
    if (labourParts) {
        content.labourParts = labourParts;
        if (!LogContentSchema.safeParse(content).success) delete content.labourParts;
    }
    const carriesSomething = Object.keys(content).some(key => key !== 'schema' && key !== 'capturedAtUtc');
    if (!carriesSomething && !options.evenIfEmpty) {
        return { kind: 'none' };
    }

    const checked = LogContentSchema.safeParse(content);
    if (!checked.success) {
        const issues = checked.error.issues.slice(0, 3).map(issue => `${issue.path.join('.') || '<root>'} ${issue.message}`);
        console.warn(JSON.stringify({ component: 'logContentPayload', action: 'content_withheld', logId: log.id, issues }));
        return { kind: 'withheld', issues };
    }
    return { kind: 'content', content: content as LogContentPayload };
}

/**
 * The details a CREATE carries, as the sender asks for them. The ONE question "will this record's details really go on the wire as
 * `content`?" - asked by the sender (`logSyncMutationService`) and, before a task's closed kinds are kept on a record
 * (`doneFlow/taskRecord`), by the save, so the two can never answer differently (register G65, fix round 2). When it is anything but
 * `content`, the server never sees the record's task pointer and the closed kinds would travel as plain task lines it refuses.
 */
export function contentForCreate(log: DailyLog): LogContentOutcome {
    return logContentFor(log, { evenIfEmpty: true });
}
