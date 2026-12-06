/**
 * S5 stage 1 (lane E review B005, CTO ruling 6 Dec) - a confirm of a rate-list estimate is NOT a material change of the record: it adds
 * one marked expense line and changes nothing he said, so it must never undo a verification or a confirmation. The confirm path says so
 * with its own reason (`RATE_CONFIRM_REASON`, the flag), and the change must also BE confirm-only: the update carries the expense list
 * alone, every line already on the record stays exactly as it was (same order), and every line it adds carries a `rateConfirmed` mark.
 * Anything else (an ordinary expense edit, a change riding along) is an ordinary edit and resets as before. Pure.
 */
import type { DailyLog } from '../types/log.types';

/** Recorded with the new version (server history, the phone's audit row) - never shown to the farmer. Also the confirm-only flag. */
export const RATE_CONFIRM_REASON = 'Rate-list estimate confirmed';

export function isConfirmOnlyChange(existing: DailyLog, updates: Partial<DailyLog>, reason: string | undefined): boolean {
    if (reason !== RATE_CONFIRM_REASON) return false;
    const keys = Object.keys(updates);
    if (keys.length !== 1 || keys[0] !== 'activityExpenses' || !Array.isArray(updates.activityExpenses)) return false;
    const before = existing.activityExpenses ?? [];
    const after = updates.activityExpenses;
    if (after.length <= before.length) return false;
    if (JSON.stringify(after.slice(0, before.length)) !== JSON.stringify(before)) return false;
    return after.slice(before.length).every(line => !!line?.rateConfirmed);
}
