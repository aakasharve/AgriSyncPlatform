/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — a record ADDED LATER says from what:
 * Sathi's question, the question about a part that was not told, or "tell more". So what he first told and what came after being asked
 * can be told apart (P8). It is set by the button that opened the mic, never read out of his words. The server keeps the same shape
 * (`AddedFrom`) and a later correction never changes it.
 */
export const ADDED_PARTS = ['crop', 'labour', 'irrigation', 'inputs', 'expense', 'machinery', 'observation', 'planned'] as const;
export type AddedPart = (typeof ADDED_PARTS)[number];

export type AddedFrom =
    | { kind: 'question' }
    | { kind: 'part'; part: AddedPart }
    | { kind: 'more' };

/** The mark as stored or as sent, or nothing: junk is no mark, never a guess. */
export function addedFromOf(value: unknown): AddedFrom | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const { kind, part } = value as { kind?: unknown; part?: unknown };
    if (kind === 'question' || kind === 'more') return { kind };
    if (kind === 'part' && ADDED_PARTS.includes(part as AddedPart)) return { kind, part: part as AddedPart };
    return undefined;
}
