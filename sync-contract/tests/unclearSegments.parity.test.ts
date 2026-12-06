// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12) - UNCLEAR-SEGMENTS PARITY GATE.
//
// The record's content document may carry `unclearSegments`: the parts of what he said that Sathi could not understand, kept WITH the
// record (a list beside the buckets - never a work row, never a task line). Its numbers live in two languages:
//   - the server refuses a list longer than LogContentDocument.MaxUnclearSegments, a rawText longer than MaxUnclearRawTextLength and a
//     reason longer than MaxUnclearReasonLength (LogContentDocument.Validate, the sync boundary);
//   - the client's MutationQueue.enqueue refuses - by THROWING - a payload this zod schema rejects.
// If the zod side is stricter, an accepted dictation throws on the phone and costs the farmer his day; if the server is stricter, a payload
// the phone queued is refused on every retry. So the two are compared here, MEASURED from the schema (safeParse at N and N+1) - not copied
// from the exported constants - and the C# side is read from source with its match count asserted, so a renamed constant fails loudly.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
    LOG_CONTENT_BUCKETS,
    LOG_CONTENT_UNCLEAR_MAX,
    LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX,
    LOG_CONTENT_UNCLEAR_REASON_MAX,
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

const CS_MAX_PARTS = csharpConst('MaxUnclearSegments');
const CS_MAX_RAW_TEXT = csharpConst('MaxUnclearRawTextLength');
const CS_MAX_REASON = csharpConst('MaxUnclearReasonLength');

const accepts = (unclearSegments: unknown) => LogContentSchema.safeParse({ schema: 1, unclearSegments }).success;

describe('unclearSegments - zod schema vs LogContentDocument', () => {
    it('reads the three C# bounds as positive numbers', () => {
        expect(CS_MAX_PARTS).toBeGreaterThan(0);
        expect(CS_MAX_RAW_TEXT).toBeGreaterThan(0);
        expect(CS_MAX_REASON).toBeGreaterThan(0);
    });

    it('accepts exactly MaxUnclearSegments parts and refuses one more', () => {
        const parts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `u${i}` }));
        expect(accepts(parts(CS_MAX_PARTS))).toBe(true);
        expect(accepts(parts(CS_MAX_PARTS + 1))).toBe(false);
    });

    it('accepts a rawText of exactly MaxUnclearRawTextLength and refuses one longer', () => {
        expect(accepts([{ id: 'u1', rawText: 'अ'.repeat(CS_MAX_RAW_TEXT) }])).toBe(true);
        expect(accepts([{ id: 'u1', rawText: 'अ'.repeat(CS_MAX_RAW_TEXT + 1) }])).toBe(false);
    });

    it('accepts a reason of exactly MaxUnclearReasonLength and refuses one longer', () => {
        expect(accepts([{ id: 'u1', reason: 'r'.repeat(CS_MAX_REASON) }])).toBe(true);
        expect(accepts([{ id: 'u1', reason: 'r'.repeat(CS_MAX_REASON + 1) }])).toBe(false);
    });

    it('the constants the client clamps to are the server constants', () => {
        expect({ parts: LOG_CONTENT_UNCLEAR_MAX, rawText: LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX, reason: LOG_CONTENT_UNCLEAR_REASON_MAX })
            .toEqual({ parts: CS_MAX_PARTS, rawText: CS_MAX_RAW_TEXT, reason: CS_MAX_REASON });
    });

    it('accepts an empty list, and a document without the list is exactly as valid as it was', () => {
        expect(accepts([])).toBe(true);
        expect(LogContentSchema.safeParse({ schema: 1, irrigation: [{ id: 'irr-1' }] }).success).toBe(true);
    });

    it('keeps only the three keys: a part with confidence or userMessage is refused, as on the server', () => {
        expect(accepts([{ id: 'u1', confidence: 0.4 }])).toBe(false);
        expect(accepts([{ id: 'u1', userMessage: 'किती वेळ?' }])).toBe(false);
    });

    it('needs an id on every part, and refuses two parts with one id', () => {
        expect(accepts([{ rawText: 'त्या गोळ्या' }])).toBe(false);
        expect(accepts([{ id: '' }])).toBe(false);
        expect(accepts([{ id: 'u1' }, { id: 'u1' }])).toBe(false);
    });

    it('is not a bucket: the seven buckets of work are unchanged', () => {
        expect(LOG_CONTENT_BUCKETS).toHaveLength(7);
        expect((LOG_CONTENT_BUCKETS as readonly string[]).includes('unclearSegments')).toBe(false);
    });
});
