// spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — WHAT SATHI UNDERSTOOD,
// as the phone holds it, carried to the server so no phone ever rebuilds a farmer's
// record by guessing it back from flattened task lines.
//
// THE DOCUMENT IS THE PHONE'S OWN BUCKETS, COPIED. Each item keeps its values, units,
// `mix[]`, carrier fields, `numbers{…spokenText}`, `sourceText`, `provenance` and
// `provenanceVerified` exactly as the phone wrote them; the server stores the document
// verbatim (one immutable row per record version, `ssf.daily_log_contents`) and the
// pull hands it back. Labour is NOT here: it has its own structured path.
//
// LOOSE ON PURPOSE, exactly like `manualDraft` (create_daily_log.zod.ts, `ZDraftBucket`):
// `MutationQueue.enqueue` safe-parses every payload and THROWS on failure, so a strict
// per-field schema would let one unexpected field cost the farmer his whole day (P9).
// What IS enforced — here and, identically, at the server's sync boundary
// (`LogContentDocument.Validate`) — is the STRUCTURE: only the known keys, each bucket
// an array of objects with a string `id`, and one size cap.
//
// NOT a `*Payload` export, so the C# generator and the payload barrel do not treat it as
// a mutation. The `.superRefine` makes it a ZodEffects, which the generator emits as
// `object` (a raw JSON element) — the server reads the document raw and never through a
// lossy generated record.
import { z } from 'zod';

/** The document format. Bumped only when a reader must interpret it differently. */
export const LOG_CONTENT_SCHEMA_VERSION = 1;

/**
 * One cap, the same number the server enforces (`LogContentDocument.MaxBytes`) and the
 * same as the manual draft's (`PushSyncBatchHandler.MaxManualDraftBytes`): a real day is a
 * few KB, even in Devanagari (3 bytes a character).
 */
export const LOG_CONTENT_MAX_BYTES = 64 * 1024;

/** The longest item id the server accepts. Local ids are short (`irr_1730000000000`, UUIDs). */
export const LOG_CONTENT_ITEM_ID_MAX = 128;

/** His whole spoken sentence (founder D-40 §3). Far above any real recording. */
export const LOG_CONTENT_TRANSCRIPT_MAX = 20000;

/** The seven item buckets, in the order the server projects task lines from them. */
export const LOG_CONTENT_BUCKETS = [
    'cropActivities',
    'irrigation',
    'inputs',
    'observations',
    'machinery',
    'activityExpenses',
    'plannedTasks',
] as const;

export type LogContentBucket = typeof LOG_CONTENT_BUCKETS[number];

const ZContentItem = z.object({
    id: z.string().min(1).max(LOG_CONTENT_ITEM_ID_MAX),
}).passthrough();

const ZContentBucket = z.array(ZContentItem);

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G58; founder D-204) — where the LABOUR of the record
// was said to be, when he named another place than the plot picked and has not answered. Labour rows are not part of this
// document, so a record of labour alone had no line that could say "which plot is not answered yet". Same words and the
// same rule as the `place*` marks the phone writes on every other line. `.strict()`: the phone builds it, field by field.
const ZLabourPlace = z.object({
    placeKind: z.enum(['otherPlace', 'allWord', 'unclear']),
    targetPlotName: z.string().max(200).optional(),
    /** The plots the record was saved on while its place was open. */
    placeAnchor: z.array(z.string().min(1).max(64)).min(1).max(200),
    /** He said it was the anchor itself. */
    placeAnswered: z.boolean().optional(),
}).strict();

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6; audit 29 Nov finding D12) - the parts of what he said that Sathi
// could NOT understand, kept WITH the record so they are still there tomorrow and on the owner's phone instead of being dropped at save.
// A list BESIDE the buckets, like `labourPlace`: it is never a work row and never a task line. Same numbers and the same rule as the
// server (`LogContentDocument.MaxUnclearSegments / MaxUnclearRawTextLength / MaxUnclearReasonLength`), pinned by
// tests/unclearSegments.parity.test.ts which measures THIS schema's accepted boundary rather than trusting these names. `rawText` is
// HIS words (already a words key: erased and gated with the rest); `reason` is a short code, kept whatever it says (only its length
// is policed). The phone maps what the AI returned to exactly {id, rawText, reason}: `confidence` / `userMessage` are NOT kept here.
// RELEASE GATE: server first.
export const LOG_CONTENT_UNCLEAR_MAX = 50;
export const LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX = 1000;
export const LOG_CONTENT_UNCLEAR_REASON_MAX = 40;

const ZUnclearSegment = z.object({
    id: z.string().min(1).max(LOG_CONTENT_ITEM_ID_MAX),
    rawText: z.string().max(LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX).optional(),
    reason: z.string().max(LOG_CONTENT_UNCLEAR_REASON_MAX).optional(),
}).strict();

// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-contract; design R14-A0) - for a labour row said as a total ("15 जण
// होती"), the groups he named inside it ("त्यातल्या 5 ... 10 ..."), keyed by the labour row's id (`labourAssignmentId`). Beside the
// buckets, strict, the same bounds as the server (`LogContentDocument.LabourPartsProblem`; `labourParts.parity.test.ts`). The total keeps
// its number and the parts never add to it (doctrine P7). `sourceText` is his words: a WordKeys entry, erased with the rest.
export const LOG_CONTENT_LABOUR_PARTS_MAX = 50;
export const LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX = 64;
export const LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX = 20;
export const LOG_CONTENT_LABOUR_PART_COUNT_MAX = 10000;
export const LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX = 200;
export const LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX = 1000;

const ZLabourPart = z.object({
    id: z.string().min(1).max(LOG_CONTENT_ITEM_ID_MAX),
    count: z.number().int().min(1).max(LOG_CONTENT_LABOUR_PART_COUNT_MAX).optional(),
    activity: z.string().max(LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX).optional(),
    sourceText: z.string().max(LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX).optional(),
}).strict();

const ZLabourPartsEntry = z.object({
    id: z.string().min(1).max(LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX),
    parts: z.array(ZLabourPart).min(1).max(LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX),
}).strict();

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026) - the record was added later, from what. Beside the buckets,
// strict, the same shapes as the server (`AddedFrom`): a part name only for `part`.
const ZAddedFrom = z.union([
    z.object({ kind: z.enum(['question', 'more']) }).strict(),
    z.object({
        kind: z.literal('part'),
        part: z.enum(['crop', 'labour', 'irrigation', 'inputs', 'expense', 'machinery', 'observation', 'planned']),
    }).strict(),
]);

const LogContentObject = z.object({
    schema: z.literal(LOG_CONTENT_SCHEMA_VERSION),
    /** When the phone captured it (`meta.createdAtISO`), the time its task lines carry. */
    capturedAtUtc: z.string().max(40).optional(),
    /** His whole words, as the phone holds them (founder D-40 §3). Personal data: erased with the rest. */
    fullTranscript: z.string().max(LOG_CONTENT_TRANSCRIPT_MAX).optional(),
    cropActivities: ZContentBucket.optional(),
    irrigation: ZContentBucket.optional(),
    inputs: ZContentBucket.optional(),
    observations: ZContentBucket.optional(),
    machinery: ZContentBucket.optional(),
    activityExpenses: ZContentBucket.optional(),
    plannedTasks: ZContentBucket.optional(),
    /** The day's disturbance chip, as the phone holds it (an object, not a bucket). */
    disturbance: z.object({}).passthrough().optional(),
    /** The record's labour was said at another place and that is not answered yet (`ZLabourPlace`). RELEASE GATE: server first. */
    labourPlace: ZLabourPlace.optional(),
    /** The parts of what he said that were not understood (`ZUnclearSegment`). Not a bucket. RELEASE GATE: server first. */
    unclearSegments: z.array(ZUnclearSegment).max(LOG_CONTENT_UNCLEAR_MAX).optional(),
    /** Added later, from what (`ZAddedFrom`). RELEASE GATE: server first. */
    addedFrom: ZAddedFrom.optional(),
    /** R18 W3.1 (D-240 B): the phone saved it by itself once the net came back; when he spoke (UTC, ends in Z). Strict. RELEASE GATE: server first. */
    savedByItself: z.object({ spokenAtUtc: z.string().max(40).datetime() }).strict().optional(),
    /** The groups inside a labour total, keyed by the labour row's id (`ZLabourPartsEntry`). Not a bucket. RELEASE GATE: server first. */
    labourParts: z.array(ZLabourPartsEntry).max(LOG_CONTENT_LABOUR_PARTS_MAX).optional(),
}).strict();

/** UTF-8 bytes of the document as it goes on the wire (`JSON.stringify`, no spaces). */
export function logContentByteLength(content: unknown): number {
    return new TextEncoder().encode(JSON.stringify(content)).length;
}

export const LogContentSchema = LogContentObject.superRefine((content, ctx) => {
    if (logContentByteLength(content) > LOG_CONTENT_MAX_BYTES) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `content exceeds ${LOG_CONTENT_MAX_BYTES} bytes`,
        });
    }
    // Review N2 — an item's id is how a later version names the SAME item (its task line, its
    // history), so two items in one bucket may not share one. Same rule as the server.
    for (const bucket of LOG_CONTENT_BUCKETS) {
        const seen = new Set<string>();
        for (const item of content[bucket] ?? []) {
            if (seen.has(item.id)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: [bucket],
                    message: `content bucket '${bucket}' holds two items with the same id`,
                });
                break;
            }
            seen.add(item.id);
        }
    }
    // The same rule for the unclear parts: the id is how a later version names the SAME part.
    const seenUnclear = new Set<string>();
    for (const part of content.unclearSegments ?? []) {
        if (seenUnclear.has(part.id)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['unclearSegments'],
                message: 'content unclearSegments holds two items with the same id',
            });
            break;
        }
        seenUnclear.add(part.id);
    }
    // The same rule for the labour parts, as the server: no two entries with one id, no two parts with one id inside one entry.
    const seenEntries = new Set<string>();
    for (const entry of content.labourParts ?? []) {
        if (seenEntries.has(entry.id)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['labourParts'],
                message: 'content labourParts holds two entries with the same id',
            });
            break;
        }
        seenEntries.add(entry.id);
        const seenParts = new Set<string>();
        for (const part of entry.parts) {
            if (seenParts.has(part.id)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['labourParts'],
                    message: 'content labourParts holds two parts with the same id in one entry',
                });
                break;
            }
            seenParts.add(part.id);
        }
    }
});

export type LogContentPayloadType = z.infer<typeof LogContentObject>;
