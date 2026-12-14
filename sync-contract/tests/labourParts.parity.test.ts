// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-contract; design R14-A0) - LABOUR-PARTS PARITY GATE.
//
// The record's content document may carry `labourParts`: for a labour row said as a total ("15 जण होती"), the groups he named inside it
// ("त्यातल्या 5 ... 10 ..."), kept beside the buckets and keyed by the labour row's id. The total keeps its number; the parts never add to
// it (doctrine P7). Its numbers live in two languages:
//   - the server refuses (LogContentDocument.LabourPartsProblem, the sync boundary) more than MaxLabourPartsEntries entries, an entry id
//     longer than MaxLabourPartsEntryIdLength, fewer than 1 or more than MaxPartsPerLabourEntry parts, a part id longer than
//     MaxItemIdLength, a count outside 1..MaxLabourPartCount, an activity longer than MaxLabourPartActivityLength and a sourceText longer
//     than MaxLabourPartSourceTextLength, any unknown key at either level, and two entries (or two parts of one entry) with one id;
//   - the client's MutationQueue.enqueue refuses - by THROWING - a payload this zod schema rejects.
// If the zod side is stricter, an accepted dictation throws on the phone; if the server is stricter, a queued payload is refused on every
// retry. So the two are compared here, MEASURED from the schema (safeParse at N and N+1), with the C# side read from source and its match
// count asserted, so a renamed constant fails loudly.
//
// One deliberate difference, not measured: the server takes `labourParts: null` as the key unsaid (the stored parts carry forward). The
// phone never writes null, so zod keeps the side keys' existing `.optional()` (as `labourPlace`) and refuses it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
    LOG_CONTENT_BUCKETS,
    LOG_CONTENT_LABOUR_PARTS_MAX,
    LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX,
    LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX,
    LOG_CONTENT_LABOUR_PART_COUNT_MAX,
    LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX,
    LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX,
    LOG_CONTENT_ITEM_ID_MAX,
    LogContentSchema,
} from '../schemas/payloads/_log_content.zod';

const here = dirname(fileURLToPath(import.meta.url));
const DOCUMENT_PATH = resolve(
    here,
    '../..',
    'src/apps/ShramSafal/ShramSafal.Application/UseCases/Logs/Content/LogContentDocument.cs',
);

const documentSource = readFileSync(DOCUMENT_PATH, 'utf8');

function csharpConst(name: string): number {
    const matches = [...documentSource.matchAll(new RegExp(`public\\s+const\\s+int\\s+${name}\\s*=\\s*(\\d+)\\s*;`, 'g'))];
    expect(matches, `expected exactly one 'public const int ${name}' in ${DOCUMENT_PATH}`).toHaveLength(1);
    return Number(matches[0][1]);
}

const CS_MAX_ENTRIES = csharpConst('MaxLabourPartsEntries');
const CS_MAX_ENTRY_ID = csharpConst('MaxLabourPartsEntryIdLength');
const CS_MAX_PARTS = csharpConst('MaxPartsPerLabourEntry');
const CS_MAX_COUNT = csharpConst('MaxLabourPartCount');
const CS_MAX_ACTIVITY = csharpConst('MaxLabourPartActivityLength');
const CS_MAX_SOURCE_TEXT = csharpConst('MaxLabourPartSourceTextLength');
const CS_MAX_ITEM_ID = csharpConst('MaxItemIdLength');

const accepts = (labourParts: unknown) => LogContentSchema.safeParse({ schema: 1, labourParts }).success;
const entry = (parts: unknown[], id = 'lab-1') => ({ id, parts });
const part = (over: Record<string, unknown> = {}) => ({ id: 'p1', ...over });

describe('labourParts - zod schema vs LogContentDocument', () => {
    it('reads the seven C# bounds as positive numbers', () => {
        for (const n of [CS_MAX_ENTRIES, CS_MAX_ENTRY_ID, CS_MAX_PARTS, CS_MAX_COUNT, CS_MAX_ACTIVITY, CS_MAX_SOURCE_TEXT, CS_MAX_ITEM_ID]) {
            expect(n).toBeGreaterThan(0);
        }
    });

    it('accepts the 10:08 note shape: one total row with parts 5 (खुरपणी) and 10 (फवारणी)', () => {
        expect(accepts([entry([
            { id: 'p1', count: 5, activity: 'खुरपणी', sourceText: 'त्यातल्या 5 जणांनी खुरपणी केली' },
            { id: 'p2', count: 10, activity: 'फवारणी', sourceText: '10 जणांनी फवारणी केली' },
        ])])).toBe(true);
    });

    it('accepts exactly MaxLabourPartsEntries entries and refuses one more', () => {
        const entries = (n: number) => Array.from({ length: n }, (_, i) => entry([part()], `lab-${i}`));
        expect(accepts(entries(CS_MAX_ENTRIES))).toBe(true);
        expect(accepts(entries(CS_MAX_ENTRIES + 1))).toBe(false);
    });

    it('accepts an entry id of exactly MaxLabourPartsEntryIdLength and refuses one longer or empty', () => {
        expect(accepts([entry([part()], 'e'.repeat(CS_MAX_ENTRY_ID))])).toBe(true);
        expect(accepts([entry([part()], 'e'.repeat(CS_MAX_ENTRY_ID + 1))])).toBe(false);
        expect(accepts([entry([part()], '')])).toBe(false);
    });

    it('accepts 1 to MaxPartsPerLabourEntry parts and refuses none or one more', () => {
        const parts = (n: number) => Array.from({ length: n }, (_, i) => part({ id: `p${i}` }));
        expect(accepts([entry(parts(1))])).toBe(true);
        expect(accepts([entry(parts(CS_MAX_PARTS))])).toBe(true);
        expect(accepts([entry(parts(CS_MAX_PARTS + 1))])).toBe(false);
        expect(accepts([entry([])])).toBe(false);
    });

    it('accepts a part id of exactly MaxItemIdLength and refuses one longer or empty', () => {
        expect(accepts([entry([part({ id: 'p'.repeat(CS_MAX_ITEM_ID) })])])).toBe(true);
        expect(accepts([entry([part({ id: 'p'.repeat(CS_MAX_ITEM_ID + 1) })])])).toBe(false);
        expect(accepts([entry([part({ id: '' })])])).toBe(false);
    });

    it('accepts a whole count from 1 to MaxLabourPartCount and refuses 0, negatives, fractions, past the cap, strings and null', () => {
        expect(accepts([entry([part({ count: 1 })])])).toBe(true);
        expect(accepts([entry([part({ count: CS_MAX_COUNT })])])).toBe(true);
        for (const bad of [0, -3, 1.5, CS_MAX_COUNT + 1, '5', null]) {
            expect(accepts([entry([part({ count: bad })])]), `count ${String(bad)}`).toBe(false);
        }
    });

    it('accepts an activity of exactly MaxLabourPartActivityLength and refuses one longer', () => {
        expect(accepts([entry([part({ activity: 'अ'.repeat(CS_MAX_ACTIVITY) })])])).toBe(true);
        expect(accepts([entry([part({ activity: 'अ'.repeat(CS_MAX_ACTIVITY + 1) })])])).toBe(false);
    });

    it('accepts a sourceText of exactly MaxLabourPartSourceTextLength and refuses one longer', () => {
        expect(accepts([entry([part({ sourceText: 'अ'.repeat(CS_MAX_SOURCE_TEXT) })])])).toBe(true);
        expect(accepts([entry([part({ sourceText: 'अ'.repeat(CS_MAX_SOURCE_TEXT + 1) })])])).toBe(false);
    });

    it('the constants the client clamps to are the server constants', () => {
        expect({
            entries: LOG_CONTENT_LABOUR_PARTS_MAX,
            entryId: LOG_CONTENT_LABOUR_PARTS_ENTRY_ID_MAX,
            parts: LOG_CONTENT_LABOUR_PARTS_PER_ENTRY_MAX,
            count: LOG_CONTENT_LABOUR_PART_COUNT_MAX,
            activity: LOG_CONTENT_LABOUR_PART_ACTIVITY_MAX,
            sourceText: LOG_CONTENT_LABOUR_PART_SOURCE_TEXT_MAX,
            itemId: LOG_CONTENT_ITEM_ID_MAX,
        }).toEqual({
            entries: CS_MAX_ENTRIES,
            entryId: CS_MAX_ENTRY_ID,
            parts: CS_MAX_PARTS,
            count: CS_MAX_COUNT,
            activity: CS_MAX_ACTIVITY,
            sourceText: CS_MAX_SOURCE_TEXT,
            itemId: CS_MAX_ITEM_ID,
        });
    });

    it('refuses an unknown key at either level, as the server does', () => {
        expect(accepts([{ id: 'lab-1', parts: [part()], total: 15 }])).toBe(false);
        expect(accepts([entry([part({ wage: 300 })])])).toBe(false);
        expect(accepts([entry([part({ names: ['रमेश'] })])])).toBe(false);
        expect(accepts([{ parts: [part()] }])).toBe(false);
        expect(accepts([{ id: 'lab-1' }])).toBe(false);
        expect(accepts([entry([{ count: 5 }])])).toBe(false);
    });

    it('refuses two entries with one id, and two parts with one id in one entry (the same id in two entries is fine)', () => {
        expect(accepts([entry([part()], 'lab-1'), entry([part()], 'lab-1')])).toBe(false);
        expect(accepts([entry([part({ id: 'p1' }), part({ id: 'p1' })])])).toBe(false);
        expect(accepts([entry([part({ id: 'p1' })], 'lab-1'), entry([part({ id: 'p1' })], 'lab-2')])).toBe(true);
    });

    it('accepts an empty list (an edit that removed every part), and a document without the key is exactly as valid as it was', () => {
        expect(accepts([])).toBe(true);
        expect(LogContentSchema.safeParse({ schema: 1, irrigation: [{ id: 'irr-1' }] }).success).toBe(true);
    });

    it('is not a bucket: the seven buckets of work are unchanged', () => {
        expect(LOG_CONTENT_BUCKETS).toHaveLength(7);
        expect((LOG_CONTENT_BUCKETS as readonly string[]).includes('labourParts')).toBe(false);
    });
});
