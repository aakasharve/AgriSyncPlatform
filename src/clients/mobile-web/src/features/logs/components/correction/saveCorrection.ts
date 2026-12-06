/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane E1) — "जतन करा" on the "बदला" screen: the ONE edit path the
 * old form's Save used (`LogCommandService.updateLog` → `UpdateLog`), so the change becomes a new content version
 * through lane F1's `revise_log_content` (the server keeps every version, P3), labour goes as labour corrections, and
 * the honest words after an edit are the same (`buildEditSavedMessage`: what reached a server, what did not).
 * Nothing is written before this call, and a failure writes nothing (the record stays as it was; he can press again).
 */
import type { DailyLog, FarmerProfile } from '../../../../types';
import type { UpdateLogResponse } from '../../../../application/usecases/UpdateLog';
import { buildEditSavedMessage } from '../../../../app/helpers/saveToastMessages';
import type { Language } from '../../../../i18n/translations';
import { mirrorSpokenReminders } from '../../../plannedWork/data/spokenMirror';
import { readActiveUserId } from '../../../../infrastructure/storage/activeUserId';

/** Recorded with the new version (server history, the phone's audit row) — never shown to the farmer. */
export const SPOKEN_CORRECTION_REASON = 'Spoken correction';

export interface SaveCorrectionDeps {
    updateLog: (logId: string, updates: Partial<DailyLog>, profile: FarmerProfile, reason: string) => Promise<UpdateLogResponse>;
    setHistory: (update: (prev: DailyLog[]) => DailyLog[]) => void;
    profile: FarmerProfile;
    language: Language;
    /** The app's toast (success / partial) — the same words the old form's edit said. */
    toast?: (message: string, type: 'success' | 'partial') => void;
    /**
     * In-app test 30 Nov (item 2): the saved entry's reminders on this phone follow the correction - a planned item's reminder takes its
     * new day in place (never a second row), a new item gets its own. Default: the real store. Never throws.
     */
    followReminders?: (saved: DailyLog) => void;
}

const followRemindersInStore = (saved: DailyLog): void => {
    void mirrorSpokenReminders([saved], readActiveUserId(), undefined, { redate: true });
};

/** What the save did: saved, or not — and when not, whether the labour numbers were part of it (they need the internet). */
export type SaveOutcome = { ok: true } | { ok: false; reason: 'labour' | 'other' };

/** `reason` - what the new version is recorded as (S5: a rate-list estimate confirmed); default: a spoken correction. */
export async function saveSpokenCorrection(
    deps: SaveCorrectionDeps, log: DailyLog, updates: Partial<DailyLog>, reason: string = SPOKEN_CORRECTION_REASON,
): Promise<SaveOutcome> {
    // The labour route posts first and needs the network; a throw anywhere means nothing was written on this phone.
    const failed: SaveOutcome = { ok: false, reason: updates.labour ? 'labour' : 'other' };
    const result = await deps.updateLog(log.id, updates, deps.profile, reason).catch(() => null);
    if (!result || !result.success || !result.log) return failed;
    const saved = result.log;
    deps.setHistory(prev => [saved, ...prev.filter(l => l.id !== log.id)]);
    if (updates.plannedTasks) (deps.followReminders ?? followRemindersInStore)(saved);
    const unsent = result.hasUnsentChanges ?? false;
    deps.toast?.(
        buildEditSavedMessage(result.persistedLabourCorrections ?? 0, deps.language, unsent, !(result.labourEngagementSetChanged ?? false)),
        unsent ? 'partial' : 'success',
    );
    return { ok: true };
}
