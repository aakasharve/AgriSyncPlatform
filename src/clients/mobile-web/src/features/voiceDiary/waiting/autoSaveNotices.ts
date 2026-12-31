/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.3, founder D-240 = B) — the speaker's notices after the phone tried a waiting note by itself:
 * saved (green, G2) or refused (amber, G3). Kept in `appMeta` (`voiceNotes.autoSaveNotices`, newest first, at most 20): device-only
 * state, never a record and never sent (P1). One notice per note and outcome; a second outcome for the same note replaces it.
 *
 * A refused notice stands while its note is still waiting in आवाज नोंदी (the host checks); a saved one until he closes it or looks.
 * The whole-farm way out of a boundary refusal saves THAT note (read back from the phone) through the same checked save, with its own
 * once-key, so it becomes a record once.
 */
import { useEffect, useState } from 'react';
import type { AgriLogResponse, CropProfile, DailyLog, LogScope } from '../../../types';
import type { LogProvenance } from '../../../domain/ai/LogProvenance';
import type { CheckedSave } from '../../../app/hooks/useVoiceAutoSave';
import type { AutoSaveOutcome } from '../../../app/hooks/useWaitingNoteAutoSave';
import type { WorkKind } from '../../../core/session/workKinds';
import type { PendingPlotRef } from '../../plots/boundaryPending';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { logger } from '../../../infrastructure/observability/Logger';
import { onceKeyOfVoiceNote } from '../../../infrastructure/sync/waitingVoiceNotes';
import type { UnreviewedAiResult } from '../../../infrastructure/sync/PendingAiResultsReader';
import { bindDraftHeld } from '../../voice/draftFacts';
import { voiceNoteDraft } from './voiceNoteDraft';

export const AUTO_SAVE_NOTICES_META_KEY = 'voiceNotes.autoSaveNotices';
export const AUTO_SAVE_NOTICES_CHANGED = 'agrisync:auto-save-notices-changed';
const KEEP = 20;

export interface AutoSaveNotice {
    /** `${kind}:${jobId}` — one notice per note and outcome. */
    id: string;
    farmId: string;
    kind: 'saved' | 'refused';
    jobId: number;
    /** When he spoke (UTC, Z). */
    spokenAtUtc: string;
    /** Where he chose before speaking. */
    scope: LogScope;
    /** When this phone told him (for "आत्ताच"). */
    noticedAtUtc: string;
    logIds?: string[];
    dateKey?: string;
    kindsNotSaved?: WorkKind[];
    reason?: 'kindsClosed' | 'boundary' | 'farmClosed';
    kinds?: WorkKind[];
    plots?: PendingPlotRef[];
}

const changed = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTO_SAVE_NOTICES_CHANGED)); };

async function readAll(): Promise<AutoSaveNotice[]> {
    const row = await getDatabase().appMeta.get(AUTO_SAVE_NOTICES_META_KEY);
    return Array.isArray(row?.value) ? (row.value as AutoSaveNotice[]).filter(n => !!n && typeof n.id === 'string') : [];
}

async function writeAll(notices: AutoSaveNotice[]): Promise<void> {
    await getDatabase().appMeta.put({ key: AUTO_SAVE_NOTICES_META_KEY, value: notices.slice(0, KEEP), updatedAt: new Date().toISOString() });
    changed();
}

/** This farm's notices, newest first. A phone that cannot read them shows none (and says so in the log). */
export async function readAutoSaveNotices(farmId: string | null): Promise<AutoSaveNotice[]> {
    if (!farmId) return [];
    try {
        return (await readAll()).filter(n => n.farmId === farmId);
    } catch (error) {
        logger.warn('auto-save notices could not be read', { error: String(error) });
        return [];
    }
}

/** The notice for one outcome (only what can be kept: no draft, no recording). */
export function noticeOf(o: AutoSaveOutcome, farmId: string, now: string = new Date().toISOString()): AutoSaveNotice {
    const base = { id: `${o.kind}:${o.jobId}`, farmId, kind: o.kind, jobId: o.jobId, spokenAtUtc: o.spokenAtUtc, scope: o.scope, noticedAtUtc: now };
    if (o.kind === 'saved') return { ...base, logIds: [...o.logIds], dateKey: o.dateKey, ...(o.kindsNotSaved && { kindsNotSaved: [...o.kindsNotSaved] }) };
    if (o.reason === 'kindsClosed') return { ...base, reason: 'kindsClosed', kinds: [...o.kinds] };
    if (o.reason === 'boundary') return { ...base, reason: 'boundary', plots: o.plots.map(p => ({ ...p })) };
    return { ...base, reason: 'farmClosed' };
}

/** Keep the notice for this outcome (newest first, at most 20). A failed write is logged; the note itself is never touched. */
export async function addAutoSaveNotice(o: AutoSaveOutcome, farmId: string | null): Promise<void> {
    if (!farmId) return;
    try {
        const next = noticeOf(o, farmId);
        const rest = (await readAll()).filter(n => n.id !== next.id && !(n.jobId === next.jobId && n.farmId === farmId));
        await writeAll([next, ...rest]);
    } catch (error) {
        logger.warn('an auto-save notice could not be kept', { error: String(error) });
    }
}

export async function dismissAutoSaveNotice(id: string): Promise<void> {
    try {
        const all = await readAll();
        if (!all.some(n => n.id === id)) return;
        await writeAll(all.filter(n => n.id !== id));
    } catch (error) {
        logger.warn('an auto-save notice could not be closed', { error: String(error) });
    }
}

/** This farm's notices, read again whenever one is added or closed. */
export function useAutoSaveNotices(farmId: string | null): AutoSaveNotice[] {
    const [notices, setNotices] = useState<AutoSaveNotice[]>([]);
    useEffect(() => {
        let alive = true;
        const read = () => { void readAutoSaveNotices(farmId).then(next => { if (alive) setNotices(next); }); };
        read();
        window.addEventListener(AUTO_SAVE_NOTICES_CHANGED, read);
        return () => { alive = false; window.removeEventListener(AUTO_SAVE_NOTICES_CHANGED, read); };
    }, [farmId]);
    return notices;
}

const WHOLE_FARM: LogScope = { selectedCropIds: ['FARM_GLOBAL'], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };

/**
 * "आत्ता शेतात नाही · संपूर्ण शेतावर जतन करा" for a boundary refusal: THAT note, read back from the phone, saved under the whole farm
 * through the checked save with its own once-key (the note is put down by that save). True when it was written. Never throws.
 */
export async function saveNoteOnWholeFarm(
    jobId: number,
    crops: readonly CropProfile[],
    save: (draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave) => Promise<DailyLog[] | null>,
): Promise<boolean> {
    try {
        const job = await getDatabase().pendingAiJobs.get(jobId);
        if (!job || job.id === undefined || !job.result || job.result.reviewedAtUtc !== undefined) return false;
        const d = voiceNoteDraft(job as UnreviewedAiResult, crops);
        if (!d) return false;
        const onceKey = onceKeyOfVoiceNote({ id: job.id, createdAt: job.createdAt });
        bindDraftHeld(d.draft, { jobId: job.id, onceKey });
        const written = await save(d.draft, d.provenance, { scope: WHOLE_FARM, dateKey: d.dayKey, recording: d.recording, stayOnScreen: true, onceKey });
        return !!written && written.length > 0;
    } catch (error) {
        logger.warn('a refused note could not be saved on the whole farm', { error: String(error) });
        return false;
    }
}
