/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12) — the ONE keeping rule for the
 * parts of what he said that were not understood, measured against the REAL contract schema (`LogContentSchema`), not a copy of
 * its numbers.
 */
import { describe, expect, it } from 'vitest';
import { unclearSegmentsFrom, unclearWordsOf, withUnclearSegments } from '../unclearSegments';
import {
    LOG_CONTENT_UNCLEAR_MAX,
    LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX,
    LOG_CONTENT_UNCLEAR_REASON_MAX,
    LogContentSchema,
} from '../../../../../../../sync-contract/schemas/payloads/_log_content.zod';

const accepted = (parts: unknown) => LogContentSchema.safeParse({ schema: 1, unclearSegments: parts }).success;

describe('unclearSegmentsFrom — what is kept', () => {
    it('keeps exactly {id, rawText, reason}: the parse\'s confidence, message and range are NOT kept', () => {
        expect(unclearSegmentsFrom([{
            id: 'u1', rawText: ' तो बांधावरचा प्रकार ', reason: 'unknown_vocabulary', confidence: 0.4,
            userMessage: 'हे कळलं नाही', highlightRange: [3, 9], suggestedRephrase: 'x',
        }])).toEqual([{ id: 'u1', rawText: 'तो बांधावरचा प्रकार', reason: 'unknown_vocabulary' }]);
    });

    it('a part with no id gets a stable one by its place; a repeated id is dropped (the contract refuses two)', () => {
        const kept = unclearSegmentsFrom([{ rawText: 'एक' }, { id: 'u9', rawText: 'दोन' }, { id: 'u9', rawText: 'तीन' }]);
        expect(kept).toEqual([{ id: 'unclear_1', rawText: 'एक' }, { id: 'u9', rawText: 'दोन' }]);
        expect(accepted(kept)).toBe(true);
    });

    it('review round 1: a made-up id that clashes with a later part\'s OWN id gets another name; no real part is dropped', () => {
        const kept = unclearSegmentsFrom([{ rawText: 'a' }, { id: 'unclear_1', rawText: 'b' }]);
        expect(kept).toEqual([{ id: 'unclear_1_2', rawText: 'a' }, { id: 'unclear_1', rawText: 'b' }]);
        expect(accepted(kept)).toBe(true);
        // A clash with the second made-up name too: the next free one.
        expect(unclearSegmentsFrom([{ rawText: 'a' }, { id: 'unclear_1', rawText: 'b' }, { id: 'unclear_1_2', rawText: 'c' }]))
            .toEqual([{ id: 'unclear_1_3', rawText: 'a' }, { id: 'unclear_1', rawText: 'b' }, { id: 'unclear_1_2', rawText: 'c' }]);
    });

    it('a repeated id the PARSE gave is still dropped (first one stays)', () => {
        expect(unclearSegmentsFrom([{ id: 'p1', rawText: 'एक' }, { id: 'p1', rawText: 'दुसरं' }, { rawText: 'तीन' }]))
            .toEqual([{ id: 'p1', rawText: 'एक' }, { id: 'unclear_3', rawText: 'तीन' }]);
    });

    it('a part that says nothing is dropped; nothing kept = undefined (no key written)', () => {
        expect(unclearSegmentsFrom([{ id: 'u1' }, { id: 'u2', rawText: '  ', reason: '' }])).toBeUndefined();
        expect(unclearSegmentsFrom([])).toBeUndefined();
        expect(unclearSegmentsFrom(undefined)).toBeUndefined();
        expect(unclearSegmentsFrom('मागचं')).toBeUndefined();
    });

    it('never throws on a corrupt entry (null, a number, wrong field types): it is shed', () => {
        expect(unclearSegmentsFrom([null, 7, 'x', { id: 3, rawText: 5, reason: 'audio_quality' }])).toEqual([{ id: 'unclear_4', reason: 'audio_quality' }]);
    });

    it('P9 — over-long words, reason and too many parts are CLAMPED to what the real contract accepts', () => {
        const many = Array.from({ length: LOG_CONTENT_UNCLEAR_MAX + 7 }, (_, i) => ({
            // ASCII words here: 50 Devanagari parts of 1000 letters pass the bound per part but not the document's 64 KB cap, which
            // `logContentPayload` handles on its own (it sheds the last parts, see unclearSegments.roundTrip.s6.test.ts).
            id: `u${i}`, rawText: 'a'.repeat(LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX + 10), reason: 'r'.repeat(LOG_CONTENT_UNCLEAR_REASON_MAX + 10),
        }));
        const kept = unclearSegmentsFrom(many)!;
        expect(kept).toHaveLength(LOG_CONTENT_UNCLEAR_MAX);
        expect(kept[0].rawText).toHaveLength(LOG_CONTENT_UNCLEAR_RAW_TEXT_MAX);
        expect(kept[0].reason).toHaveLength(LOG_CONTENT_UNCLEAR_REASON_MAX);
        expect(accepted(kept)).toBe(true);
        expect(accepted(many)).toBe(false); // the clamp is load-bearing
    });
});

describe('withUnclearSegments — put on the record that carries his words, once', () => {
    it('only the record holding his words gets them; the other plots\' records get none (said once is never copied)', () => {
        const logs = [{ id: 'a' }, { id: 'b', fullTranscript: 'आज काम' }, { id: 'c' }] as Array<{ id: string; fullTranscript?: string; unclearSegments?: unknown }>;
        withUnclearSegments(logs as never[], [{ id: 'u1', rawText: 'मागचं' }]);
        expect(logs.map(l => l.unclearSegments)).toEqual([undefined, [{ id: 'u1', rawText: 'मागचं' }], undefined]);
    });

    it('nothing to keep leaves every record untouched (no key)', () => {
        const logs = [{ id: 'a', fullTranscript: 'x' }] as Array<{ id: string; fullTranscript?: string; unclearSegments?: unknown }>;
        withUnclearSegments(logs as never[], []);
        expect(Object.prototype.hasOwnProperty.call(logs[0], 'unclearSegments')).toBe(false);
    });
});

describe('unclearWordsOf', () => {
    it('his words of the kept parts, in order; a part with only a reason shows nothing', () => {
        expect(unclearWordsOf([
            { unclearSegments: [{ id: 'u1', rawText: 'एक' }, { id: 'u2', reason: 'audio_quality' }] },
            {},
            { unclearSegments: [{ id: 'u1', rawText: 'दोन' }] },
        ])).toEqual(['एक', 'दोन']);
    });
});
