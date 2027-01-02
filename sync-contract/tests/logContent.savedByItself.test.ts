// spec: r18-build-plan-2026-12-31 (W3.1, founder D-240 = B) - the content document's `savedByItself` mark: the phone saved the record by
// itself once the net came back, and when he spoke. The client's MutationQueue.enqueue THROWS on a payload this schema refuses, and the
// server refuses the same shapes (`SavedByItself.cs`, S1.1), so both lists are the same: an object with exactly `spokenAtUtc`, an ISO-8601
// UTC time ending in Z.
import { describe, expect, it } from 'vitest';
import { LogContentSchema } from '../schemas/payloads/_log_content.zod';

const accepts = (savedByItself: unknown) => LogContentSchema.safeParse({ schema: 1, savedByItself }).success;

describe('savedByItself in the log content document', () => {
    it('accepts the one shape, with or without milliseconds', () => {
        expect(accepts({ spokenAtUtc: '2026-12-31T04:45:00Z' })).toBe(true);
        expect(accepts({ spokenAtUtc: '2026-12-31T04:45:00.123Z' })).toBe(true);
        expect(LogContentSchema.safeParse({ schema: 1 }).success).toBe(true); // absent: saved by a tap
    });

    it('refuses what the server refuses', () => {
        for (const junk of [
            true, false, 'yes', 1, {}, null,
            { spokenAtUtc: '2026-12-31T04:45:00' }, // no Z
            { spokenAtUtc: '2026-12-31T04:45:00+05:30' }, // an offset is not UTC
            { spokenAtUtc: 'not a date' },
            { spokenAtUtc: '2026-12-31T04:45:00Z', x: 1 }, // an extra key
            { spokenAtUtc: `2026-12-31T04:45:00.${'1'.repeat(30)}Z` }, // longer than the server's 40
        ]) {
            expect(accepts(junk), JSON.stringify(junk)).toBe(false);
        }
    });
});
