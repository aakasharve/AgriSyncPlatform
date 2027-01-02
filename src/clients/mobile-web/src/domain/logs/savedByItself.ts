/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.1, founder D-240 = B) — "saved by itself": this phone saved the record BY ITSELF once the net came
 * back, from a voice note he spoke while offline, through the same checked save as a tapped one. `spokenAtUtc` is when he spoke (the
 * waiting note's own time), so a notice can say it without a guess (P4). Beside the buckets like `addedFrom`: never a work row, no words,
 * no money, no quantity (P7). The server keeps the same strict shape (`SavedByItself.cs`) and carries it through a correction.
 */
export interface SavedByItself { spokenAtUtc: string }

/** ISO-8601 UTC ending in Z, at most 40 characters (the server's `MaxCapturedAtLength`). */
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

/** The mark as stored or as sent, or nothing: junk (or an extra key) is no mark, never a guess. */
export function savedByItselfOf(value: unknown): SavedByItself | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const keys = Object.keys(value);
    const spokenAtUtc = (value as { spokenAtUtc?: unknown }).spokenAtUtc;
    if (keys.length !== 1 || typeof spokenAtUtc !== 'string') return undefined;
    if (spokenAtUtc.length > 40 || !UTC_INSTANT.test(spokenAtUtc) || !Number.isFinite(Date.parse(spokenAtUtc))) return undefined;
    return { spokenAtUtc };
}

/** The mark for a note spoken at this instant (normalised to UTC with Z), or nothing when the instant cannot be read. */
export function savedByItselfAt(spokenAt: string | null | undefined): SavedByItself | undefined {
    const ms = typeof spokenAt === 'string' ? Date.parse(spokenAt) : NaN;
    return Number.isFinite(ms) ? savedByItselfOf({ spokenAtUtc: new Date(ms).toISOString() }) : undefined;
}
