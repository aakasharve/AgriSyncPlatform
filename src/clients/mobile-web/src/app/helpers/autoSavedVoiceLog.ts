/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — founder decision 2026-09-02:
 * "auto-save immediately on a successful parse; captured is not reviewed".
 *
 * Two pure rules the voice auto-save leans on, kept out of the hooks so they can be read and tested alone.
 */
import { LogVerificationStatus, type AgriLogResponse, type DailyLog } from '../../types';
import { asTypedNotes } from '../../core/domain/helpers/typedNotes';
import type { AddedFrom } from '../../domain/logs/addedFrom';
import type { SavedByItself } from '../../domain/logs/savedByItself';
import { onDay } from './onDay';

/**
 * Is this parse worth saving without a review? Only when Sathi understood SOMETHING of the day: at least
 * one item in one of the eight parts, or a stoppage. A parse with nothing in it (or one the parser called
 * unrelated) is NOT auto-saved — it keeps today's review form, so an empty record is never written for him.
 */
export function isAutoSavableVoiceDraft(draft: AgriLogResponse): boolean {
    if (draft.dayOutcome === 'IRRELEVANT_INPUT') return false;
    // A parse can arrive WITHOUT one of these lists (`normalizeDriftedParsedLog` leaves a missing list missing).
    // Missing reads as empty — never a throw, which would reach him as the English "Could not process log…".
    const parts = [draft.cropActivities, draft.irrigation, draft.labour, draft.inputs, draft.machinery,
        draft.activityExpenses, draft.observations, draft.plannedTasks];
    return parts.some(part => (part?.length ?? 0) > 0) || !!draft.disturbance;
}

/**
 * The AI wants this save on a plot he did not pick: only the review form may do that, in front of him. Shared by the voice auto-save
 * and (R18 W3.2) the waiting-note auto-save, which leaves such a note in आवाज नोंदी for him.
 */
export const movesThePlot = (d: AgriLogResponse): boolean => !!(d.suggestedContext?.cropId && d.suggestedContext?.plotId);

/**
 * Mark a freshly built voice log as auto-saved. Two things change, both to tell the truth:
 *   - `autoSavedFromVoice: true` rides `create_daily_log`, so the server keeps it unconfirmed;
 *   - the PHONE's own copy starts as a draft too. `LogFactory` stamps an owner's log "approved" at creation,
 *     which would show this record as confirmed on his phone until the next pull says otherwise. Only an
 *     authorised confirmation may make it confirmed (spec I27: the primary owner's "save and confirm", or a
 *     review by him or a member holding his grant — never the speaker's own I13 tap).
 *
 * Lane L6b — `typed`: he typed it to Sathi in the "लिहून सांगा" sheet. Same capture rule (unconfirmed), and the
 * phone's copy is also marked `typedEntry`, so it says "लिहिलेलं" wherever it appears: there is no recording.
 * Its notes carry the typed source too (register G65 B4), never 'voice'.
 * (An options object: `logs.map(markAutoSavedFromVoice)` no longer type-checks, so an array index can never be a claim.)
 */
export function markAutoSavedFromVoice(log: DailyLog, how: { typed?: boolean } = {}): DailyLog {
    return {
        ...(how.typed === true ? asTypedNotes(log) : log),
        autoSavedFromVoice: true,
        ...(how.typed === true && { typedEntry: true }),
        verification: { status: LogVerificationStatus.DRAFT, required: true },
    };
}

/** The log of a recording that carries his words (one record holds the day's facts); else the first. */
export const primaryLogOf = (logs: readonly DailyLog[]): DailyLog | undefined => logs.find(l => !!l.fullTranscript) ?? logs[0];

/**
 * PLR-D10 I27 (founder D-31) — stamp the recording's server id on the ONE log that carries his words (the same
 * log the phone links its clip to). The other plots of the same recording get no link: a reviewer of those may
 * not hear the whole recording through them. No id = the logs unchanged.
 */
export function withVoiceClipOnPrimary(logs: DailyLog[], voiceClipId: string | undefined): DailyLog[] {
    if (!voiceClipId) return logs;
    const primary = primaryLogOf(logs);
    return logs.map(l => (l === primary ? { ...l, voiceClipId } : l));
}

/**
 * Is this HIS OWN voice log, saved by this phone with no review tap? `youIds` is who "you" are here: the
 * active operator and the signed-in user (the same pair the result screen uses).
 *
 * Founder decision 2026-09-02: the record counts even if he never confirms it. So it may not be held up as
 * work waiting on him (P5: his "पक्कं आहे" exists only on the result screen, and the review inbox shows only
 * other people's logs). Everywhere else it stays honest: unconfirmed on its card, no confirmation credit.
 *
 * Read off the phone's own marker: the server keeps its marker off the wire, and the pull keeps this one.
 */
export function isOwnAutoSavedVoiceLog(log: DailyLog, youIds: ReadonlySet<string>): boolean {
    const creator = log.meta?.createdByOperatorId;
    return log.autoSavedFromVoice === true && !!creator && youIds.has(creator);
}

/**
 * The logs a voice save writes, as `handleAutoSave` is asked to write them: marked auto-saved (and typed) when it is one,
 * the recording named on the log that carries his words, and — lane OF (founder D-60, rule TAP-1) — on the DAY he chose
 * (the logs' own `date`, the server's `logDate`; the time stays the moment he spoke).
 */
export function asAutoSaved(
    created: DailyLog[],
    options: { autoSavedFromVoice?: boolean; typedEntry?: boolean; voiceClipId?: string; dateKey?: string; addedFrom?: AddedFrom; savedByItself?: SavedByItself },
): DailyLog[] {
    const source = options.addedFrom;
    const bySelf = options.savedByItself;
    const stamped = options.autoSavedFromVoice ? created.map(l => markAutoSavedFromVoice(l, { typed: options.typedEntry === true })) : created;
    // founder 8 Dec 2026 — added later (a question, a missing part, "tell more"): every record of it says so.
    // R18 W3.2 (D-240 B) — saved by itself once the net came back: every record of that note says so, with when he spoke.
    const sourced = source ? stamped.map(l => ({ ...l, addedFrom: source })) : stamped;
    const marked = withVoiceClipOnPrimary(bySelf ? sourced.map(l => ({ ...l, savedByItself: { ...bySelf } })) : sourced, options.voiceClipId);
    const day = options.dateKey;
    return day ? marked.map(l => onDay(l, day)) : marked;
}

/**
 * Lane OF fix 2 (N1) — a capture found ALREADY saved (its once-key's logs are on the phone): nothing is written again, but
 * the step after the write still runs, so a recording whose link to its log was never made (the app was killed between
 * the write and the link) gets it now. That step failing never turns "already saved" into "not saved".
 */
export async function alreadySaved(logs: DailyLog[], onWritten: ((logs: DailyLog[]) => Promise<void> | void) | undefined): Promise<DailyLog[]> {
    try {
        await onWritten?.(logs);
    } catch (error) {
        console.warn('[voice save] already saved; the step after the write failed', String(error));
    }
    return logs;
}
