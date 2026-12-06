/**
 * S5 stage 1 (D-206, founder 29 Nov) - the ONE optional tap that turns a rate-list estimate into money: "हा खर्च बरोबर" (or "बदला" with another
 * amount and an optional reason). It adds exactly ONE new expense line to the record, through the ONE edit path every change of a saved record
 * takes (`saveSpokenCorrection` -> `LogCommandService.updateLog` -> `UpdateLog` -> `revise_log_content`; the server keeps every version, P3):
 *   { id, category: 'Machinery', reason: '<machine> — दरपत्रकातून', totalAmount: <confirmed>, provenance: 'confirmed',
 *     rateConfirmed: { forBucket, forLineId, rateLineId, rateVersion, basis, quantity, quantityFrom, rateAmount, estimate, reason? } }
 * His machine row is never touched (what he said stays as said, P7/P8). The SERVER makes the money from that line when the edit arrives; this
 * phone writes money only from the server's answer (`editMoney.ts`), so until then every total stays as it was (P10).
 *
 * At the tap the estimate is worked out AGAIN from what the phone holds now: when its amount, rate line, rate version or quantity differ from
 * what he was shown, nothing is saved and the new estimate is handed back to be shown and asked again.
 */
import type { ActivityExpenseEvent, DailyLog, RateConfirmedMark } from '../../../domain/types/log.types';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import { saveSpokenCorrection, type SaveCorrectionDeps } from '../../logs/components/correction/saveCorrection';
import { isOpenPlaceLog } from '../../../domain/logs/openPlace';
import { RATE_CONFIRM_REASON } from '../../../domain/logs/rateConfirmOnly';
import { confirmedLinesOf, type RecordEstimate } from './recordEstimate';
import { estimateWords } from './estimateWords';

/** Recorded with the new version (never shown to the farmer); also the flag that keeps a verification standing (review B005). */
export { RATE_CONFIRM_REASON };

/** The server's limits on a mark (lane S, `RateConfirmRevision`): reason up to 200, quantity up to 100000, estimate up to 10 crore, line id up to 64. */
const MAX_REASON = 200;
const MAX_QUANTITY = 100000;
const MAX_ESTIMATE = 100000000;
const MAX_LINE_ID = 64;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * May a mark be built from this estimate at all? Exactly what the server enforces: the basis IS the stored version's basis and the rate
 * amount IS its amount (never a mark with another basis or amount), a GUID rate line, a whole version, a quantity and an estimate within
 * range, and his machine line present by its own id in the record (the server checks it in the same document).
 */
export function markIsBuildable(shown: ShownEstimate, log: DailyLog): boolean {
    const { rate } = shown;
    return shown.basis === rate.basis && rate.amount > 0 && !rate.retired && GUID.test(rate.rateLineId)
        && Number.isInteger(rate.version) && rate.version >= 1
        && shown.quantity > 0 && shown.quantity <= MAX_QUANTITY && shown.amount >= 0 && shown.amount <= MAX_ESTIMATE
        && shown.amount === Math.round(rate.amount * shown.quantity * 100) / 100
        && shown.forLineId.length > 0 && shown.forLineId.length <= MAX_LINE_ID
        && (log.machinery ?? []).some(m => m.id === shown.forLineId)
        // The same work is confirmed once (the server refuses a second mark for it); a record whose place is not decided would give the
        // new line place marks, a key the confirm-only line may not carry.
        && !confirmedLinesOf(log).some(e => e.rateConfirmed?.forBucket === shown.forBucket && e.rateConfirmed.forLineId === shown.forLineId)
        && !isOpenPlaceLog(log);
}

export type ShownEstimate = Extract<RecordEstimate, { kind: 'estimate' }>;

export type ConfirmOutcome =
    | { kind: 'saved' }
    /** The estimate changed since it was shown (a new rate version, a changed record): show `fresh` (null = none now) and ask again. */
    | { kind: 'rateChanged'; fresh: RecordEstimate | null }
    /** Nothing was saved (an amount that is not money, or the edit path failed): the record stays as it was. */
    | { kind: 'failed' };

/** An amount that can be confirmed: a positive finite number, kept to the paisa. */
export function confirmableAmount(amount: number): number | null {
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
}

/** The mark of a confirmed line: the estimate as it was shown, with his optional reason. */
export function rateConfirmedMarkOf(shown: ShownEstimate, reason?: string): RateConfirmedMark {
    const said = reason?.trim().slice(0, MAX_REASON);
    return {
        forBucket: shown.forBucket,
        forLineId: shown.forLineId,
        rateLineId: shown.rate.rateLineId,
        rateVersion: shown.rate.version,
        basis: shown.basis,
        quantity: shown.quantity,
        quantityFrom: shown.quantityFrom,
        rateAmount: shown.rate.amount,
        estimate: shown.amount,
        ...(said ? { reason: said } : {}),
    };
}

/**
 * The ONE new expense line a confirm adds. `amount` = what he confirmed (the estimate, or the amount he changed it to). EXACTLY the keys the
 * server takes on a confirm-only line (lane S): id, category, reason, totalAmount, provenance, rateConfirmed - no `items`, notes or place
 * marks (the server adds what it needs). Typed as an expense line for the record; every reader of `items` on a line already meets pulled
 * lines without it.
 */
export function confirmedExpenseLine(shown: ShownEstimate, amount: number, reason: string | undefined, id: string): ActivityExpenseEvent {
    const line = {
        id,
        category: 'Machinery',
        reason: lineReasonWithin(shown.machine.name),
        totalAmount: amount,
        provenance: 'confirmed' as const,
        rateConfirmed: rateConfirmedMarkOf(shown, reason),
    };
    return line as unknown as ActivityExpenseEvent;
}

/**
 * The line's reason "<machine> — दरपत्रकातून" within the server's 200 characters (review minor 5): a long machine name is cut (by whole
 * characters, never half a surrogate pair), the "— दरपत्रकातून" part always stays.
 */
export function lineReasonWithin(machineName: string): string {
    // Counted the server's way (UTF-16 code units), cut by whole characters.
    const tail = estimateWords('mr').lineReason('').length;
    const chars = [...machineName.trim()];
    while (chars.length > 0 && chars.join('').length + tail > MAX_REASON) chars.pop();
    return estimateWords('mr').lineReason(chars.join('').trim());
}

const sameEstimate = (fresh: RecordEstimate | null, shown: ShownEstimate): boolean =>
    !!fresh && fresh.kind === 'estimate' && fresh.amount === shown.amount && fresh.quantity === shown.quantity
    && fresh.rate.rateLineId === shown.rate.rateLineId && fresh.rate.version === shown.rate.version;

export interface ConfirmRequest {
    log: DailyLog;
    shown: ShownEstimate;
    /** What he confirmed: the estimate's amount, or the amount he changed it to on "बदला". */
    amount: number;
    reason?: string;
    /**
     * The estimate of the same line worked out again from what the phone holds NOW (null = there is none now), from `stored`: the record as
     * this phone stores it at the tap (review minor 1 - never the screen's copy, whose hours may be stale).
     */
    recompute: (stored: DailyLog) => Promise<RecordEstimate | null> | RecordEstimate | null;
    /** The record as this phone holds it NOW (a screen may be stale: a line confirmed meanwhile must be seen, and never dropped). */
    current?: () => Promise<DailyLog | null | undefined>;
    newId?: () => string;
}

export async function confirmEstimate(deps: SaveCorrectionDeps, request: ConfirmRequest): Promise<ConfirmOutcome> {
    const amount = confirmableAmount(request.amount);
    if (amount === null || amount > MAX_ESTIMATE) return { kind: 'failed' };
    const log = (request.current ? await request.current().catch(() => null) : null) ?? request.log;
    const fresh = await request.recompute(log);
    if (!sameEstimate(fresh, request.shown)) return { kind: 'rateChanged', fresh };
    // A mark the server would refuse (another basis or amount than the stored version, a line not in the record, the same work already
    // confirmed) is never built.
    if (!markIsBuildable(request.shown, log)) return { kind: 'failed' };
    const line = confirmedExpenseLine(request.shown, amount, request.reason, (request.newId ?? (() => idGenerator.generate()))());
    const updates: Partial<DailyLog> = { activityExpenses: [...(log.activityExpenses ?? []), line] };
    // CONFIRM-ONLY (lane S): the update adds this one line and changes nothing else; every other row goes as the record holds it.
    // No toast: the line itself says "पक्का केला — अजून पाठवलेला नाही" until the server answers.
    const outcome = await saveSpokenCorrection({ ...deps, toast: undefined }, log, updates, RATE_CONFIRM_REASON);
    return outcome.ok ? { kind: 'saved' } : { kind: 'failed' };
}
