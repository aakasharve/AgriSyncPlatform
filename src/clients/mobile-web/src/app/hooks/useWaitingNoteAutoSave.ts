/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.2, founder D-240 = B) — "an offline note saves by itself once the net is back". A voice note he
 * spoke with no internet is kept on the phone (आवाज नोंदी); once the queue has it UNDERSTOOD, this saves it by itself through the SAME
 * checked save as his "जतन करा" there (`saveChecked` → outbox → `/sync/push`, P1), with the note's own once-key, on the place and the day
 * he chose before speaking, marked `savedByItself` with when he spoke. Then he (and the owner) are told, and he looks once and confirms.
 *
 * Never by itself — the note stays in आवाज नोंदी for his tap — when any of these holds:
 *   - no single known place (`voiceNoteDraft` has no scope), or not this farm's note, or its day is after today;
 *   - nothing understood in it, or Sathi wants it on a plot he did not pick (`movesThePlot`);
 *   - it would be the farm's first record on this phone (`isFirstRecord`: saved only on his "बरोबर");
 *   - the server asked for it to be checked first (`holdsForCheck`);
 *   - it was not kept by the offline queue (a note held on the check screen is his to save);
 *   - the phone already tried it by itself once (`voiceNotes.autoSaveTried`): a refused note is never tried again in a loop.
 * Refusals are answered, never retried: only closed kinds (or `WorkKindsClosedError`), a plot with no boundary (`BoundaryPendingError`:
 * the waiting note is bound to the draft, so no second note is kept and no stop sheet pops up) or a farm no longer open to him. The note
 * stays waiting; the outcome carries the reason for his notice. A partial close saves the rest (today's rule). No quantity is changed.
 *
 * One run at a time: a trigger (mount, `online`, `VOICE_NOTES_CHANGED`) that arrives during a run asks for ONE more run after it. With
 * `saveChecked`'s own per-once-key guard, two reconnects, or a reconnect and his tap, write one record.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { AgriLogResponse, CropProfile, DailyLog, LogScope } from '../../types';
import type { LogProvenance } from '../../domain/ai/LogProvenance';
import type { VoiceRecordingRef } from '../../features/voice/useVoiceRecorder.types';
import type { CheckedSave } from './useVoiceAutoSave';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';
import { logger } from '../../infrastructure/observability/Logger';
import { listWaitingVoiceNotes, onceKeyOfVoiceNote, VOICE_NOTES_CHANGED, type WaitingVoiceNote } from '../../infrastructure/sync/waitingVoiceNotes';
import type { UnreviewedAiResult } from '../../infrastructure/sync/PendingAiResultsReader';
import { FarmOutOfScopeError } from '../../infrastructure/storage/accessScopeStore';
import { voiceNoteDraft } from '../../features/voiceDiary/waiting/voiceNoteDraft';
import { isAutoSavableVoiceDraft, movesThePlot } from '../helpers/autoSavedVoiceLog';
import { holdsForCheck } from '../helpers/suggestedActionGate';
import { bindDraftHeld } from '../../features/voice/draftFacts';
import { readAllowedWorkKinds, type WorkKind } from '../../core/session/workKinds';
import { WorkKindsClosedError, kindsNotSavedOf, onlyClosedKinds } from '../../features/workKinds/closedKinds';
import { BoundaryPendingError, type PendingPlotRef } from '../../features/plots/boundaryPending';
import { savedByItselfAt } from '../../domain/logs/savedByItself';
import { getDateKey } from '../../core/domain/services/DateKeyService';

/** What happened to one waiting note the phone tried to save by itself. `scope` is where he chose before speaking. */
export type AutoSaveOutcome =
    | { kind: 'saved'; jobId: number; logIds: string[]; spokenAtUtc: string; scope: LogScope; dateKey: string; kindsNotSaved?: WorkKind[] }
    | { kind: 'refused'; jobId: number; spokenAtUtc: string; scope: LogScope; reason: 'kindsClosed'; kinds: WorkKind[] }
    | {
        kind: 'refused'; jobId: number; spokenAtUtc: string; scope: LogScope; reason: 'boundary'; plots: PendingPlotRef[];
        draft: AgriLogResponse; provenance?: LogProvenance; recording?: VoiceRecordingRef;
    }
    | { kind: 'refused'; jobId: number; spokenAtUtc: string; scope: LogScope; reason: 'farmClosed' };

export interface WaitingNoteAutoSaveDeps {
    /** The farm open now (no farm: nothing is saved). */
    farmId: string | null;
    /** This login has only that one farm (a note with no farm on it is then this farm's). */
    oneFarm: boolean;
    crops: CropProfile[];
    saveChecked: (draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave) => Promise<DailyLog[] | null>;
    /** The farm's first record on this phone waits for his "बरोबर" (absent: no such gate; a gate that cannot answer counts as "first"). */
    isFirstRecord?: (farmId: string | null) => Promise<boolean>;
    todayKey?: () => string;
    /** Told once per note, as it happens. */
    onOutcome: (outcome: AutoSaveOutcome) => void;
}

/** The notes the phone already tried by itself (once-keys, newest last). Device-only, never sent, never a record (P1). */
export const AUTO_SAVE_TRIED_META_KEY = 'voiceNotes.autoSaveTried';
const TRIED_KEEP = 200;

async function readTried(): Promise<string[]> {
    try {
        const row = await getDatabase().appMeta.get(AUTO_SAVE_TRIED_META_KEY);
        return Array.isArray(row?.value) ? (row.value as unknown[]).filter((k): k is string => typeof k === 'string') : [];
    } catch (error) {
        logger.warn('voice auto-save: the tried list could not be read', { error: String(error) });
        return [];
    }
}

/** Written BEFORE the save is tried: a note is tried by itself at most once, whatever happens after (a kill, a refusal, a failure). */
async function markTried(onceKey: string): Promise<boolean> {
    try {
        const kept = (await readTried()).filter(k => k !== onceKey);
        kept.push(onceKey);
        await getDatabase().appMeta.put({ key: AUTO_SAVE_TRIED_META_KEY, value: kept.slice(-TRIED_KEEP), updatedAt: new Date().toISOString() });
        return true;
    } catch (error) {
        logger.warn('voice auto-save: a note could not be marked tried; it is left for his tap', { error: String(error) });
        return false;
    }
}

/** Kept by the offline queue: the queue names who sent it and the request it sent. A note held on the check screen has neither. */
const keptByTheQueue = (note: WaitingVoiceNote): boolean => !!(note.job.context.requestPayloadHash || note.job.context.userId);

/** The server's suggestion for this answer, as it sent it (the live path binds the same word to the draft). */
const suggestionOf = (note: WaitingVoiceNote): unknown => {
    const payload = note.job.result?.payload;
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>).suggestedAction : undefined;
};

/** Try each understood note of the open farm once; tells `onOutcome` as each is done and returns them all. Never throws. */
export async function autoSaveUnderstoodNotes(deps: WaitingNoteAutoSaveDeps): Promise<AutoSaveOutcome[]> {
    const { farmId, oneFarm, crops } = deps;
    if (!farmId) return [];
    const out: AutoSaveOutcome[] = [];
    const tell = (outcome: AutoSaveOutcome) => {
        out.push(outcome);
        try { deps.onOutcome(outcome); } catch (error) { logger.warn('voice auto-save: a notice could not be kept', { error: String(error) }); }
    };
    let notes: WaitingVoiceNote[];
    try {
        notes = (await listWaitingVoiceNotes({ farmId, oneFarm })).filter(n => n.state === 'understood');
    } catch (error) {
        logger.warn('voice auto-save: the waiting notes could not be read', { error: String(error) });
        return [];
    }
    if (notes.length === 0) return [];
    const tried = new Set(await readTried());
    const today = (deps.todayKey ?? getDateKey)();
    // Oldest first: the day's notes are saved in the order he spoke them.
    for (const note of [...notes].reverse()) {
        const onceKey = onceKeyOfVoiceNote(note.job);
        if (tried.has(onceKey) || !keptByTheQueue(note)) continue;
        const d = voiceNoteDraft(note.job as UnreviewedAiResult, crops);
        if (!d || !d.scope || d.dayKey > today) continue;
        if (!isAutoSavableVoiceDraft(d.draft) || movesThePlot(d.draft) || holdsForCheck(suggestionOf(note), d.draft)) continue;
        const mark = savedByItselfAt(note.spokenAtUtc);
        if (!mark) continue; // when he spoke cannot be read: never a guessed time; his tap saves it
        if (deps.isFirstRecord && await deps.isFirstRecord(farmId).catch(() => true)) continue;
        if (!await markTried(onceKey)) continue;
        tried.add(onceKey);
        const base = { jobId: note.jobId, spokenAtUtc: mark.spokenAtUtc, scope: d.scope };

        const closedOnly = onlyClosedKinds(d.draft as unknown as Record<string, unknown>, await readAllowedWorkKinds(farmId));
        if (closedOnly) { tell({ ...base, kind: 'refused', reason: 'kindsClosed', kinds: closedOnly }); continue; }

        // The waiting note IS the held copy: the save uses its once-key and puts it down; a refusal keeps no second note.
        bindDraftHeld(d.draft, { jobId: note.jobId, onceKey });
        let refusedBecause: unknown;
        const written = await deps.saveChecked(d.draft, d.provenance, {
            scope: d.scope, dateKey: d.dayKey, recording: d.recording, stayOnScreen: true, onceKey, savedByItself: mark,
            onNotWritten: error => { refusedBecause = error; },
        }).catch((error: unknown) => { refusedBecause = error; return null; });

        if (written && written.length > 0 && !written.some(l => l.savedByItself)) {
            // Already on the phone from his own tap (the note was saved, then could not be put down): put down now, nothing is "by itself".
            logger.info('voice auto-save: the note was already saved by a tap; only put down', { jobId: note.jobId });
        } else if (written && written.length > 0) {
            const leftOut = kindsNotSavedOf(written);
            tell({ ...base, kind: 'saved', logIds: written.map(l => l.id), dateKey: d.dayKey, ...(leftOut.length > 0 && { kindsNotSaved: leftOut }) });
        } else if (refusedBecause instanceof BoundaryPendingError) {
            tell({ ...base, kind: 'refused', reason: 'boundary', plots: refusedBecause.plots, draft: d.draft, provenance: d.provenance, recording: d.recording });
        } else if (refusedBecause instanceof WorkKindsClosedError) {
            tell({ ...base, kind: 'refused', reason: 'kindsClosed', kinds: [...refusedBecause.kinds] });
        } else if (refusedBecause instanceof FarmOutOfScopeError) {
            tell({ ...base, kind: 'refused', reason: 'farmClosed' });
        } else {
            // Not written for another reason (a full phone, a throw): nothing is said to be saved; the note stays for his tap.
            logger.warn('voice auto-save: a note was not written; it stays in आवाज नोंदी', { error: String(refusedBecause) });
        }
    }
    return out;
}

/** Mount once (the composition root). Runs on mount, when the net comes back and when a note changes — one run at a time. */
export function useWaitingNoteAutoSave(deps: WaitingNoteAutoSaveDeps): void {
    const latest = useRef(deps);
    latest.current = deps;
    const running = useRef(false);
    const again = useRef(false);

    const run = useCallback(async () => {
        if (running.current) { again.current = true; return; }
        running.current = true;
        try {
            do {
                again.current = false;
                await autoSaveUnderstoodNotes(latest.current);
            } while (again.current);
        } catch (error) {
            logger.warn('voice auto-save: a run failed', { error: String(error) });
        } finally {
            running.current = false;
        }
    }, []);

    // A plot the phone learns about later (the crops arrive after the first read) can make a note's place known: read again then.
    const placesKnown = deps.crops.map(c => `${c.id}:${(c.plots ?? []).map(p => p.id).join(',')}`).join('|');
    useEffect(() => { void run(); }, [run, deps.farmId, deps.oneFarm, placesKnown]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const trigger = () => { void run(); };
        window.addEventListener('online', trigger);
        window.addEventListener(VOICE_NOTES_CHANGED, trigger);
        return () => {
            window.removeEventListener('online', trigger);
            window.removeEventListener(VOICE_NOTES_CHANGED, trigger);
        };
    }, [run]);
}
