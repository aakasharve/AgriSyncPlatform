/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D11) - "काल फवारलं": the parse names the day his words are about
 * (`referenced_date`, an ISO `yyyy-MM-dd`, with a confidence and a reason). The phone never read it, so the record went on
 * today. This is the ONE reading of it, for whichever screen offers him that day: it never CHANGES a day, it only says which
 * day to OFFER.
 *
 * A day is offered only when it is a real calendar day strictly BEFORE the farm's today (`core/domain/services/farmDay`: the
 * one rule for the day a record may be put on - never a later one, and "today" needs no offer). Absent, malformed, not a real
 * date, today or a later day = `undefined` = do nothing. The model's own confidence is passed on as it stated it (never a
 * default, never a threshold here); its `referenced_date_reason` is audit text for people, not for the phone, and is not read.
 */
import { isBeforeFarmToday, isDayKey } from '../../core/domain/services/farmDay';

export interface ReferencedDay {
    /** `yyyy-MM-dd`: a real day before the farm's today. */
    day: string;
    /** What the model said it was sure of the day, 0..1, only when it stated one. */
    confidence?: number;
}

/** `2026-02-31` has the right shape and is not a day: round-trip it through the calendar. */
function isRealCalendarDay(key: string): boolean {
    if (!isDayKey(key)) return false;
    const [y, m, d] = key.split('-').map(Number);
    const probe = new Date(Date.UTC(y, m - 1, d));
    return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

/**
 * The past day this parse says his words are about, or `undefined` (nothing to offer).
 * @param parsedLog the parse as the phone holds it (`AgriLogResponse`, or the raw `parsedLog` payload).
 * @param todayKey  the farm's today (`yyyy-MM-dd`); tests pass it, the app leaves it to the farm clock.
 */
export function readReferencedDay(parsedLog: unknown, todayKey?: string): ReferencedDay | undefined {
    if (!parsedLog || typeof parsedLog !== 'object') return undefined;
    const answer = parsedLog as Record<string, unknown>;
    const said = answer['referenced_date'];
    if (typeof said !== 'string') return undefined;
    const day = said.trim();
    if (!isRealCalendarDay(day) || !isBeforeFarmToday(day, todayKey)) return undefined;
    const sure = answer['referenced_date_confidence'];
    const confidence = typeof sure === 'number' && Number.isFinite(sure) && sure >= 0 && sure <= 1 ? sure : undefined;
    return confidence === undefined ? { day } : { day, confidence };
}
