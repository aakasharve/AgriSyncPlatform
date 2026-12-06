/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The structured labour rows of `create_daily_log`, MOVED OUT of `logSyncMutationService.ts` (it stood at the 800-line cap
 * `scripts/check-file-sizes.mjs` enforces) and re-exported from there, so no import in the app changes.
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov findings D6 + D7) — what a labour
 * row STATED now travels beside its counts instead of being dropped at the queue:
 *   - D6: `sourceText` (his own phrase for the row, clamped to the contract's bound), `provenanceVerified` (the server's check
 *     mark, `false` being a stated fact), `gender` (the word the crew was named by). Each only when the row holds it: absent
 *     stays absent (P4), nothing is invented.
 *   - D7: a RATE IS NOT A WAGE. `wagePerPerson` is sent only from a wage he stated. `rate` and `rateBasis` go as their own
 *     keys, never folded into the wage: whether a rate is also the day wage (blank basis or per person per day, and a stated
 *     wage always wins) is the SERVER's rule, and this phone never applies it on its own.
 * RELEASE GATE: an older server refuses the new keys (strict allow-list), so the server ships first.
 */
import { type LabourItemPayload } from '../../../application/usecases/sync/CreateDailyLogCommand';
import { type DailyLog } from '../../../types';
import { engagedThroughForWire, ensureUuid } from './logTaskPayloads';
import {
    LABOUR_SOURCE_TEXT_MAX,
    WORKER_NAME_MAX_LENGTH,
    WORKER_NAMES_MAX_PER_ENGAGEMENT,
} from '../../../../../../../sync-contract/schemas/payloads/create_daily_log.zod';

/**
 * A number the wire schema will actually accept, or `undefined` so the key is
 * dropped. `Number.isFinite` rejects NaN and ±Infinity, which is not a
 * theoretical concern: `DetailSheet` writes `totalCost` and `contractQuantity`
 * with a bare `parseFloat(e.target.value)` and no fallback, and `parseFloat('')`
 * is NaN, so simply CLEARING a money field produces one.
 */
export function finiteOrOmitted(value: number | undefined): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Same, for the three headcount fields, which the schema pins as
 * `z.number().int()`. The inputs are `type="number"`, so "2.5" in Male Split is
 * reachable in one keystroke.
 *
 * A fractional count is DROPPED, never rounded. Rounding would assert a
 * headcount the farmer never stated, and the server deliberately preserves
 * silence as NULL ("we were not told") rather than as a number — inventing 3
 * from 2.5 would put a fabricated count into the canonical record, which is the
 * failure this whole plan exists to remove. The log still saves either way.
 * `Number.isInteger` is already false for NaN and ±Infinity.
 */
export function wholeOrOmitted(value: number | undefined): number | undefined {
    return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

/** `text` cut to at most `max` UTF-16 units, never ending on half a surrogate pair. */
export function clampText(text: string, max: number): string {
    if (text.length <= max) return text;
    let cut = text.slice(0, max);
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    return cut;
}

/**
 * spec: 2026-08-25-prod-cutover-waves — the names the farmer gave for one crew, in a
 * shape the contract can never refuse ("बरोबर doesn't save the name": the payload
 * carried no names, so the server never stored them and the next pull erased them).
 *
 * Same rule as the server's write boundary (`LabourAssignment.Create`, B002): trim
 * each name, shed blanks, never dedupe (two real people can both be बाळू). Then clamp
 * to the contract's own bounds, because `MutationQueue.enqueue` safeParses and THROWS
 * — one over-long dictation must not cost the farmer his whole day (P9). A cut never
 * ends on half a surrogate pair. `undefined` when nobody was named, so the key is not
 * sent. Identity only (P7): no count is read from or written to this list.
 */
export function workerNamesForWire(names: readonly unknown[] | undefined): string[] | undefined {
    if (!Array.isArray(names)) return undefined;
    const kept: string[] = [];
    for (const raw of names) {
        if (kept.length === WORKER_NAMES_MAX_PER_ENGAGEMENT) break;
        const name = typeof raw === 'string' ? raw.trim() : '';
        if (!name) continue;
        kept.push(clampText(name, WORKER_NAME_MAX_LENGTH).trimEnd());
    }
    return kept.length > 0 ? kept : undefined;
}

/**
 * D6 — his phrase for the row, as the contract accepts it (at most `LABOUR_SOURCE_TEXT_MAX`, P9: clamped, never refused).
 * `{}` when there is none, so the key is absent.
 */
export function labourStatedFactsForWire(event: { sourceText?: unknown; provenanceVerified?: unknown; gender?: unknown }): {
    sourceText?: string; provenanceVerified?: boolean; gender?: string;
} {
    const phrase = typeof event.sourceText === 'string' ? event.sourceText.trim() : '';
    const gender = typeof event.gender === 'string' ? event.gender.trim() : '';
    return {
        ...(phrase && { sourceText: clampText(phrase, LABOUR_SOURCE_TEXT_MAX) }),
        ...(typeof event.provenanceVerified === 'boolean' && { provenanceVerified: event.provenanceVerified }),
        ...(gender && { gender }),
    };
}

/**
 * D7 — a stated rate and WHAT IT IS PER, as their own keys. Never a wage: a 50 per vine is not a 50 per person per day.
 * The basis word travels as the row holds it (the contract takes any string; the server stores a word it does not know as
 * "other"), so no word is ever guessed here. `{}` when neither was stated.
 */
export function labourRateForWire(event: { rate?: unknown; rateBasis?: unknown }): { rate?: number; rateBasis?: string } {
    const rate = finiteOrOmitted(typeof event.rate === 'number' ? event.rate : undefined);
    const basis = typeof event.rateBasis === 'string' ? event.rateBasis.trim() : '';
    return {
        ...(rate !== undefined && { rate }),
        ...(basis && { rateBasis: basis }),
    };
}

/**
 * Labour V1 Task 8.1 — THE STRUCTURED LABOUR PAYLOAD.
 *
 * WHY THIS IS LOAD-BEARING, not a payload tweak: the server routes labour to
 * Phase 1 (atomic with the DailyLog) only when the confirm carries structured
 * `labour[]`. With no client producer, every confirmed labour row was written in
 * Phase 2 — the best-effort side-car, whose failure branches catch, log a
 * warning and return success. The log would commit, the labour rows would
 * vanish, and the idempotency early-return would hand back the existing log on
 * every retry. There is no backfill job in this system. Populating this array is
 * what closes that hole.
 *
 * DURATION: `durationHours` is OMITTED entirely when the farmer did not state
 * it. Absence is the client saying "not stated", and the server then records
 * LabourTime.ServerAssumed. Sending 0 — or any number nobody said — would
 * fabricate a measurement, which is the exact thing this plan removes.
 */
export function buildLabourPayloads(log: DailyLog): LabourItemPayload[] {
    return (log.labour || []).map(event => {
        // SANITISED BEFORE THE OBJECT IS BUILT — this is a correctness boundary,
        // not defensive padding. `MutationQueue.enqueue` validates every payload
        // against sync-contract/schemas/payloads/create_daily_log.zod.ts and
        // THROWS on failure, and `enqueueLogsForSync` has no try/catch, so one
        // malformed number would propagate out of the save handler: the farmer
        // sees "Failed to save logs", the log sits in Dexie, and NO mutation row
        // was ever written — so there is nothing queued to retry and, on a
        // multi-plot broadcast, every later log in the batch is abandoned too.
        //
        // It would also invert the doctrine the server deliberately honours:
        // CreateDailyLogHandler is fail-OPEN on these fields (P9 / Constraint 7
        // — no optional field may ever reject a record). The fix belongs HERE,
        // at the boundary that introduced the validation: never loosen the
        // schema, and never swallow the enqueue in a try/catch.
        const maleCount = wholeOrOmitted(event.maleCount);
        const femaleCount = wholeOrOmitted(event.femaleCount);
        const workerCount = wholeOrOmitted(event.count);
        // D7 (audit 29 Nov) — ONLY a wage he stated. The rate used to be folded in here (`wagePerPerson ?? rate`), which
        // turned "₹50 per vine" into "₹50 per person per day". The rate now rides its own keys below (NO-MULTIPLY, ADR 0023,
        // still holds: nothing is multiplied out into a total).
        const wagePerPerson = finiteOrOmitted(event.wagePerPerson);
        const contractQuantity = finiteOrOmitted(event.contractQuantity);
        // Only an explicitly stated total — never derived from rate × count.
        const totalCost = finiteOrOmitted(event.totalCost);
        // Absent means "the farmer did not state hours"; the server then records
        // Assumed. Zero and negatives are unstated too — not an error (P9).
        const durationHours = finiteOrOmitted(event.durationHours);
        const workerNames = workerNamesForWire(event.workerNames);
        // Conditional spreads, so a value we cannot send is simply NOT SENT: the
        // key is absent rather than present-and-undefined.
        return {
            // `ensureUuid` is the last line of defence: the server rejects a
            // missing/empty id as a malformed payload, which would 400 the WHOLE
            // log. Ids that already exist pass through untouched.
            labourAssignmentId: ensureUuid(event.labourAssignmentId),
            // The legacy HIRED/CONTRACT/SELF must be folded in HERE or a contract
            // engagement would silently record as Hired; `engagementType` is the
            // one REQUIRED string on this payload.
            engagementType: event.engagementType || event.type || 'hired_daily',
            ...(maleCount !== undefined && { maleCount }),
            ...(femaleCount !== undefined && { femaleCount }),
            ...(workerCount !== undefined && { workerCount }),
            ...(wagePerPerson !== undefined && { wagePerPerson }),
            ...(contractQuantity !== undefined && { contractQuantity }),
            ...(totalCost !== undefined && { totalCost }),
            ...(durationHours !== undefined && durationHours > 0 && { durationHours }),
            contractUnit: event.contractUnit,
            shift: event.shiftId,
            task: event.activity,
            notes: event.notes,
            ...(workerNames !== undefined && { workerNames }),
            ...engagedThroughForWire(event.engagedThroughFieldOperatorId), // FIX-1 item 8, "कोणामार्फत?" (see logTaskPayloads)
            ...labourStatedFactsForWire(event), // D6
            ...labourRateForWire(event), // D7
        };
    });
}
