/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13; inventory LP-08, LP-12)
 *
 * The voice auto-save (founder decision 2026-09-02, PLR-D1 round 1): after a successful parse of a
 * RECORDING the log is saved at once — no review form, no Save tap — through the ONE real save path
 * (`handleAutoSave` → createFromVoice → confirmAndSave → sync queue), stamped `autoSavedFromVoice` so the
 * server keeps it unconfirmed until an authorised confirmation (spec I27), and naming the recording's server id
 * (`voiceClipId`) so a reviewer allowed to check THIS record can hear it.
 *
 * What it guarantees:
 *   - ONCE per recording. The same recording handed over twice (a re-render, a re-entry) never writes a
 *     second log; only a save that wrote NOTHING may be tried again (by the review form).
 *   - The result screen appears only AFTER the durable phone write (`onWritten` runs between the write and
 *     the 'success' status), so "लक्षात ठेवलं" is never said early.
 *   - The clip of this recording is linked to the log on this phone in that same window.
 *   - Not taken, so today's review form gets the parse: the हजेरी door (labour has its own result screen),
 *     a parse with nothing understood in it, a parse that would MOVE the save to a plot the AI suggested
 *     (`suggestedContext` — he must choose that himself, never silently), and a save that wrote nothing.
 *     Nothing is ever lost. Repair R1-g 1d (founder Q-A, 27 Nov: "Save after बरोबर"): also the farm's FIRST record on this
 *     phone (`isFirstRecord`, given by the composition root only), saved on his "बरोबर" through `saveChecked`.
 *     spec plr-d10-ai-s6 (D13): also a parse the server suggested be checked first (`suggestedActionGate.ts`): kept on the
 *     phone as an understood note in आवाज नोंदी (`heldVoiceNote.ts`) and saved on his "जतन करा" through `saveChecked`.
 *   - The day-closure analytics event (`closure.submitted`, method 'voice') is sent once the save is on the
 *     phone, as the review form's Save tap sent it before (DWC v2 §2.8): the admin MIS counts closed days,
 *     action time and repeat use from it, and voice is now the main way a day is closed.
 *
 * Lane L6b (founder design `PostVoiceResultPreview.sendTyped` / `TypedLog.tsx`): what he TYPES to Sathi in the
 * "लिहून सांगा" sheet takes the same path — same waiting screen, same save, same result screen — with the
 * honest differences of having no recording: no clip is looked for or linked, no recording id rides the create,
 * and the log is marked typed (`typedEntry`) so every screen says "लिहिलेलं". It is a capture, not a deliberate
 * confirmation (founder D-44 / D-46), so it rides the create UNCONFIRMED exactly like a spoken auto-save: the
 * server's `autoSavedFromVoice` means "saved straight from Sathi's parse with no review tap — keep it Draft, no
 * self-attestation" (DailyLog.AutoSavedFromVoiceReason), and what he typed went through that same parse. The
 * closure event keeps method 'voice', the method the review form's Save tap sent for a typed Sathi draft before.
 */
import { useCallback, useRef, useState } from 'react';
import type { AgriLogResponse, DailyLog, LogScope } from '../../types';
import type { LogProvenance } from '../../domain/ai/LogProvenance';
import type { VoiceDraftSink, VoiceRecordingRef } from '../../features/voice/useVoiceRecorder.types';
import { archiveIdForRecording, linkClipToLog } from '../../infrastructure/voice/clipLogLink';
import { logger } from '../../infrastructure/observability/Logger';
import { noteVoiceJourney, type VoiceJourneyEvent } from '../../infrastructure/voice/voiceJourneySignal';
import { emitClosureSubmitted } from '../../core/telemetry/eventEmitters';
import { isAutoSavableVoiceDraft, movesThePlot, primaryLogOf } from '../helpers/autoSavedVoiceLog';
import type { SavedByItself } from '../../domain/logs/savedByItself';
import { bindDraftAddedFrom, bindDraftDecline, bindDraftHeld, draftAddedFrom, draftDay, draftDecline, draftHeld, draftSuggestion, type HeldVoiceNote } from '../../features/voice/draftFacts';
import { holdsForCheck } from '../helpers/suggestedActionGate';
import { takeHeldToReplace } from '../../features/voice/heldNoteReplace';
import { speakAddedFromNow, speakState } from '../../core/speak/speakStore';
import { keepHeldVoiceNote } from '../../infrastructure/sync/heldVoiceNote';
import { putDownSavedVoiceNote } from '../../infrastructure/sync/waitingVoiceNotes';
import type { UseLogCommandsResult } from './useLogCommands.types';
import type { LogIntent } from './useAppNavigation';
import { readAllowedWorkKinds } from '../../core/session/workKinds';
import { WorkKindsClosedError, onlyClosedKinds } from '../../features/workKinds/closedKinds';
import { taskBeingDone } from '../../features/plannedWork/doneFlow/taskBeingDone';
import { onlyClosedTaskWork, taskWaitsForARecord } from '../../features/plannedWork/doneFlow/taskRecord';
import { getDateKey } from '../../core/domain/services/DateKeyService';
import { placeAnsweredDraft } from '../../domain/logs/openPlace';
import { BoundaryPendingError, type PendingPlotRef } from '../../features/plots/boundaryPending';
import { announceBoundaryStop, clearBoundaryStop } from '../../features/plots/boundaryStop';
import { FARM_GLOBAL, scopeForPlace } from '../../core/speak/speakFlow';
import { operationSuggestionsFrom, type OperationSuggestion } from '../../features/logs/components/voiceResult/operationSuggestion';

/** What the result screen needs about the recording he just made. */
export interface VoiceResultState {
    /** The logs this recording wrote (one per plot when he named several plots). */
    logIds: string[];
    /** The clip on this phone that holds the recording, or null when none was found. */
    clipId: string | null;
    /** One per recording: the understanding ring replays only for a new one. */
    key: string;
    /** Phrases the parse marked unclear, shown as he said them (never placed in a part by guess). */
    unclear: string[];
    /**
     * spec: r14-test-build-review-repair-plan-2026-12-14 (B9) — the farm jobs Sathi could not place, read off the PARSE and asked only
     * while this result is on screen. The record keeps each as a plain unclear part; the near job and the removed row never reach it.
     * Absent = none.
     */
    suggestions?: OperationSuggestion[];
    /** Lane L6b — he typed it to Sathi: there is no recording behind it. */
    typed?: boolean;
    /**
     * The logs exactly as this phone wrote them. Since lane F1 the screen reads the saved RECORD (the server keeps
     * what Sathi understood and a pull hands it back whole); these stand in only until that record reaches the
     * history, never over it.
     */
    written?: DailyLog[];
}

/** Lane OF — how a parse he checked on "तपासा आणि जतन करा" is saved. */
export interface CheckedSave {
    /** Where he chose (the canonical crop → plot steps), or the plots it was spoken for. */
    scope: LogScope;
    /** The day he chose (`yyyy-MM-dd`); absent = today. */
    dateKey?: string;
    /** The recording it came from (named on the create and linked to the log), when there was one. */
    recording?: VoiceRecordingRef;
    /** Saved from आवाज नोंदी: the log tab is left as it was. */
    stayOnScreen?: boolean;
    /** Lane OF fix 1 (M1): this capture becomes logs only ONCE (an offline job's own key) — see `AutoSaveOptions.onceKey`. */
    onceKey?: string;
    /**
     * R18 W3.2 (D-240 B) — the phone saves this waiting note BY ITSELF (the net came back; nobody tapped): every log it writes carries
     * the mark, and nothing pops up for it. A plot with no boundary announces no stop sheet and keeps no second note (the waiting
     * note is bound to the draft, `bindDraftHeld`): the refusal goes to `onNotWritten` and the caller tells him in its notice.
     */
    savedByItself?: SavedByItself;
    /** Why nothing was written (what was thrown), for a caller that answers the refusal itself. Not called for a save that wrote. */
    onNotWritten?: (error: unknown) => void;
}

export interface UseVoiceAutoSaveProps {
    handleAutoSave: UseLogCommandsResult['handleAutoSave'];
    logIntent: LogIntent;
    setStatus: (status: 'success') => void;
    /** Injected for tests; the real link writes `dailyLogId` on the clip row. */
    linkClip?: (recording: VoiceRecordingRef, dailyLogId: string) => Promise<string | null>;
    /** PLR-D10 I27 — injected for tests; the real one names the recording's server id (undefined = none here). */
    archiveIdOf?: (recording: VoiceRecordingRef) => Promise<string | undefined>;
    /** The farm the save is for (the closure event names it; no farm, no event — as the review form did). */
    farmId?: string | null;
    /** Injected for tests; the real one validates and queues the analytics event. */
    emitClosure?: typeof emitClosureSubmitted;
    /**
     * Repair R1-g 1d (founder Q-A, 27 Nov: "Save after बरोबर") — is this the farm's FIRST record on this phone? Then it is
     * handed back to "तपासा आणि जतन करा" and saved only on "बरोबर" (`saveChecked`). Absent = every record auto-saves, as
     * before (only the app's composition root gives it); a gate that cannot answer counts as "no".
     */
    isFirstRecord?: (farmId: string | null) => Promise<boolean>;
    /** plr-d10-ai-s6 (D13) — where he had chosen before speaking: kept with a held parse (absent = he chooses when he opens it). */
    logScope?: LogScope;
    /** D13 — injected for tests; the real one keeps a held parse in the voice queue as an understood note (`heldVoiceNote.ts`). */
    keepHeld?: typeof keepHeldVoiceNote;
    /** D13 — injected for tests; the real one puts that note down once the parse is saved (it leaves आवाज नोंदी). */
    putDownHeld?: (jobId: number) => Promise<void>;
}

/** How many of the eight parts the parse filled (the review form's `fields_used`, counted the same way). */
const partsFilled = (d: AgriLogResponse): number => [
    d.cropActivities, d.irrigation, d.labour, d.inputs, d.machinery, d.activityExpenses, d.observations, d.plannedTasks,
].filter(bucket => (bucket?.length ?? 0) > 0).length;

/** spec voice-flow-v2-2026-11-23 — tells the v2 step list a real moment. Display only: it can never reach the save. */
const say = (event: VoiceJourneyEvent): void => {
    try { noteVoiceJourney(event); } catch { /* display only */ }
};

export const recordingKey = (r: VoiceRecordingRef): string => `${r.clipId ?? '-'}|${r.recordedAtUtc}`;

// The log of a recording that carries his words — moved to the helper (PLR-D10 I27 stamps the recording on it too).
export { primaryLogOf };

export function useVoiceAutoSave({
    handleAutoSave, logIntent, setStatus, linkClip = linkClipToLog, archiveIdOf = archiveIdForRecording, farmId = null,
    emitClosure = emitClosureSubmitted, isFirstRecord, logScope, keepHeld = keepHeldVoiceNote, putDownHeld = putDownSavedVoiceNote,
}: UseVoiceAutoSaveProps) {
    const [voiceResult, setVoiceResult] = useState<VoiceResultState | null>(null);
    // 'saving' while a save is in flight, 'saved' once it wrote. Absent = never handled (or wrote nothing).
    const handled = useRef(new Map<string, 'saving' | 'saved'>());
    // D13 — a recording held for his check is kept on the phone ONCE (handed over again, the same note is used).
    const heldByRecording = useRef(new Map<string, HeldVoiceNote>());

    /**
     * plr-d10-ai-s6 (D13) — keep a held parse on the phone (an understood note in आवाज नोंदी) and bind where it is to the
     * draft, so "जतन करा" here saves it with the note's own once-key and puts the note down. A failed write is logged and the
     * parse stays on the check screen with his words (it can still be saved); the hold itself never turns into a save.
     */
    const keepForCheck = useCallback(async (draft: AgriLogResponse, provenance: LogProvenance | undefined, recording: VoiceRecordingRef, key: string) => {
        let held = heldByRecording.current.get(key);
        if (!held) {
            try {
                held = await keepHeld({
                    draft, provenance, recording, farmId, scope: logScope ?? null, dateKey: draftDay(draft), suggestedAction: draftSuggestion(draft),
                    addedFrom: draftAddedFrom(draft),
                });
                heldByRecording.current.set(key, held);
            } catch (error) {
                logger.warn('voice: a record held for checking could not be kept on the phone', { error: String(error) });
            }
        }
        if (!held) return;
        bindDraftHeld(draft, held);
        // Review fix M1 — these words were said again for an older held note: the new note replaces it (one note, never two).
        const replaced = takeHeldToReplace(speakState().request?.id);
        if (replaced !== null && replaced !== held.jobId) {
            await putDownHeld(replaced).catch((error: unknown) => logger.warn('voice: the held note said again could not be put down', { error: String(error) }));
        }
    }, [keepHeld, putDownHeld, farmId, logScope]);

    // spec: plr-d10 pilot APK day (lane B2, founder 9 Dec; P9) - the save of a recording that names a plot with no measured boundary is refused
    // (`BoundaryPendingError`). Nothing is written; the stop screen offers (a) draw the boundary, (b) save it under the whole farm in one tap.
    // `saveChecked` is defined below, so (b) reaches it through this ref.
    const saveCheckedRef = useRef<((draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave) => Promise<DailyLog[] | null>) | null>(null);
    const stopForBoundary = useCallback((draft: AgriLogResponse, provenance: LogProvenance | undefined, recording: VoiceRecordingRef | undefined, plots: PendingPlotRef[]) => {
        announceBoundaryStop({
            plots,
            saveOnWholeFarm: async () => {
                try {
                    const saved = await saveCheckedRef.current?.(draft, provenance, { scope: scopeForPlace({ cropId: FARM_GLOBAL }), ...(recording && { recording }) });
                    const written = !!saved && saved.length > 0;
                    if (written) clearBoundaryStop();
                    return written;
                } catch (error) {
                    logger.error('Boundary stop: the whole-farm save failed', error);
                    return false;
                }
            },
        });
    }, []);

    const sink: VoiceDraftSink = useCallback(async (draft: AgriLogResponse, provenance: LogProvenance | undefined, recording: VoiceRecordingRef) => {
        if (logIntent === 'labour') return false;
        say({ kind: 'understood', draft });
        // founder 8 Dec 2026 — read NOW (the request ends on landing) and kept with the parse, whichever way it is saved.
        bindDraftAddedFrom(draft, speakAddedFromNow());
        // Lane OF (D-58) — handed back, the screen that shows it says why (his words and what was understood stay).
        if (!isAutoSavableVoiceDraft(draft)) { say({ kind: 'placeChecked', result: 'unclear' }); bindDraftDecline(draft, 'unclear', recording); return false; }
        if (movesThePlot(draft)) { say({ kind: 'placeChecked', result: 'otherPlot' }); bindDraftDecline(draft, 'otherPlot', recording); return false; }
        say({ kind: 'placeChecked', result: 'same' });
        const startedAt = Date.now();
        const key = recordingKey(recording);
        const seen = handled.current.get(key);
        if (seen) {
            // Already written (or being written) for this recording: never a second copy.
            if (seen === 'saved') setStatus('success');
            return true;
        }
        // R1-g 1d — the farm's FIRST record waits for his "बरोबर" on "तपासा आणि जतन करा" (nothing written, nothing queued).
        if (isFirstRecord && await isFirstRecord(farmId).catch(() => false)) { bindDraftDecline(draft, 'firstRecord', recording); return false; }
        handled.current.set(key, 'saving');
        // Pilot lane PERM (CTO ruling Q3 A) — a recording of ONLY kinds he may not record on this farm writes no empty record: handed back with
        // the kinds (the check screen says which, with no save), his clip left unlinked (आवाज नोंदी). A part he may record is saved as today and
        // the save path takes the closed part out (`takeOutClosedKinds`). Not known = every kind (the server decides). Read AFTER the recording
        // is marked as being saved, so a second hand-over of the same recording never starts a second save meanwhile.
        // register S9 / G65 — one exception: a recording made for a task handed to him, holding nothing but that kind of work (every part
        // closed to him, no money), goes on to the save, which decides. If that save writes nothing it is answered the same way.
        const allowed = await readAllowedWorkKinds(farmId);
        const closedOnly = onlyClosedKinds(draft as unknown as Record<string, unknown>, allowed);
        const forTheTask = closedOnly !== null && onlyClosedTaskWork(draft as unknown as Record<string, unknown>, allowed)
            && await taskWaitsForARecord(taskBeingDone(), farmId, draftDay(draft) ?? getDateKey()).catch(() => false);
        if (closedOnly && !forTheTask) { handled.current.delete(key); bindDraftDecline(draft, 'kindsClosed', recording, closedOnly); return false; }
        // plr-d10-ai-s6 (D13) — the server suggested this be checked first (`manual_review`, `save_as_draft`, on done work):
        // not saved as a finished record; kept on the phone and handed to "तपासा आणि जतन करा", saved on his "जतन करा".
        // `review_flagged`, `auto_confirm`, no suggestion, an unknown word or a no-work day: on to the save below, as before.
        if (holdsForCheck(draftSuggestion(draft), draft)) {
            handled.current.delete(key);
            await keepForCheck(draft, provenance, recording, key);
            bindDraftDecline(draft, 'doubtful', recording);
            return false;
        }
        // L6b — typed to Sathi: no recording exists, so none is named, looked for or linked.
        const typed = recording.typed === true;
        // Why nothing was written, when the save says (fix round 2): only the closed-kinds refusal is answered "kinds closed".
        let notWrittenBecause: unknown;
        try {
            // PLR-D10 I27 — name the recording on the create, so a reviewer allowed to check THIS record can hear it.
            const voiceClipId = typed ? undefined : await archiveIdOf(recording).catch(() => undefined);
            const dateKey = draftDay(draft);
            const addedFrom = draftAddedFrom(draft);
            const saved = await handleAutoSave(draft, provenance, {
                autoSavedFromVoice: true,
                ...(addedFrom && { addedFrom }),
                onNotWritten: (error) => { notWrittenBecause = error; },
                ...(typed && { typedEntry: true }),
                ...(voiceClipId && { voiceClipId }),
                ...(dateKey && { dateKey }),
                onWritten: async (logs) => {
                    const primary = primaryLogOf(logs);
                    const clipId = primary && !typed ? await linkClip(recording, primary.id).catch(() => null) : null;
                    const unclear = (draft.unclearSegments ?? []).map(s => s.rawText?.trim() ?? '').filter(t => t.length > 0);
                    const suggestions = operationSuggestionsFrom(draft.unclearSegments); // R14 B9
                    setVoiceResult({ logIds: logs.map(l => l.id), clipId, key, unclear, ...(suggestions.length > 0 && { suggestions }), written: logs, ...(typed && { typed: true }) });
                    say({ kind: 'written', logIds: logs.map(l => l.id) });
                },
            });
            if (saved) {
                handled.current.set(key, 'saved');
                const primary = primaryLogOf(saved);
                if (farmId && primary) {
                    // From the moment he started speaking (else from the hand-over) to the phone's write.
                    const spokeAt = Date.parse(recording.recordedAtUtc);
                    try {
                        emitClosure({
                            farmId, logId: primary.id, method: 'voice',
                            durationMs: Math.max(0, Date.now() - (Number.isFinite(spokeAt) ? spokeAt : startedAt)),
                            fields_used: partsFilled(draft),
                        });
                    } catch (error) {
                        logger.warn('closure.submitted not sent for a voice save', { error: String(error) });
                    }
                }
                return true;
            }
        } catch (error) {
            notWrittenBecause = error;
            logger.error('Voice auto-save hand-off failed', error);
        }
        handled.current.delete(key);
        // spec: plr-d10 pilot APK day (lane B2; P9) - a plot with no measured boundary: his parse is kept on the phone FIRST (an understood note in
        // आवाज नोंदी that names the clip; a failed write is logged and the draft still goes back to the check screen with his words), and only
        // then is the stop announced. Nothing was written, so the check screen says so ("notWritten") under the stop screen.
        if (notWrittenBecause instanceof BoundaryPendingError) {
            await keepForCheck(draft, provenance, recording, key);
            bindDraftDecline(draft, 'notWritten', recording);
            stopForBoundary(draft, provenance, recording, notWrittenBecause.plots);
            return false;
        }
        // register S9 / G65 (fix round 2) — a draft let through for a task is "kinds closed" ONLY when the save really refused the closed kinds;
        // any other failure (a full disk, a throw) keeps the base answer, so he is never told a permission is missing when it is not.
        if (closedOnly && notWrittenBecause instanceof WorkKindsClosedError) bindDraftDecline(draft, 'kindsClosed', recording, closedOnly);
        else bindDraftDecline(draft, 'notWritten', recording);
        return false;
    }, [handleAutoSave, logIntent, setStatus, linkClip, archiveIdOf, farmId, emitClosure, isFirstRecord, keepForCheck, stopForBoundary]);

    /**
     * Lane OF (D-58 / D-59) — "जतन करा" on the "तपासा आणि जतन करा" screen: the parse he looked at, saved through the
     * SAME save (same unconfirmed capture, same clip link, same result screen), on the place and the day he chose there.
     * It is still a capture, not his confirmation (founder D-44 / D-46): only the primary owner confirms, on the result
     * screen. Resolves the logs once they are on the phone, or null when nothing was written (he can press again).
     */
    const saveCheckedOnce = useCallback(async (draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave): Promise<DailyLog[] | null> => {
        const recording = how.recording;
        const typed = recording?.typed === true;
        try {
            // Lane OF fix 1 (L4): a recording that cannot be named or linked leaves a trace; the save still happens.
            const voiceClipId = recording && !typed ? await archiveIdOf(recording).catch((error: unknown) => { logger.warn('checked save: the archive id of the recording could not be read', { error: String(error) }); return undefined; }) : undefined;
            // A plot Sathi only suggested is never where it lands: the place he chose is (CTX-1).
            const { suggestedContext: _suggested, ...kept } = draft;
            // D-204 — when the whole note was about another plot he had to choose the place on that screen: it answers
            // every line of it. Otherwise a line said elsewhere stays "place not decided" on the saved record.
            const chosen = movesThePlot(draft) ? placeAnsweredDraft(kept as AgriLogResponse) : kept;
            // R1-g 1d — a first record saved here on "बरोबर" is owned by its result screen from now on: the same recording
            // handed over again (a re-entry) is never written a second time (the gate no longer holds it back).
            const heldAsFirst = recording && draftDecline(draft)?.reason === 'firstRecord' ? recordingKey(recording) : null;
            // plr-d10-ai-s6 (D13) — a parse held for his check is also kept as a note in आवाज नोंदी: saved here with THAT note's
            // once-key (a save of it from there, too, writes nothing again), and the note is put down below.
            const heldNote = draftHeld(draft);
            const onceKey = how.onceKey ?? heldNote?.onceKey;
            const addedFrom = draftAddedFrom(draft);
            let refusedBecause: unknown;
            const saved = await handleAutoSave(chosen as AgriLogResponse, provenance, {
                autoSavedFromVoice: true,
                ...(addedFrom && { addedFrom }),
                ...(how.savedByItself && { savedByItself: how.savedByItself }),
                ...(typed && { typedEntry: true }),
                ...(voiceClipId && { voiceClipId }),
                onNotWritten: (error) => { refusedBecause = error; how.onNotWritten?.(error); },
                scope: how.scope,
                ...(how.dateKey && { dateKey: how.dateKey }),
                ...(how.stayOnScreen && { stayOnScreen: true }),
                ...(onceKey && { onceKey }),
                onWritten: async (logs) => {
                    const primary = primaryLogOf(logs);
                    const clipId = primary && recording && !typed ? await linkClip(recording, primary.id).catch((error: unknown) => { logger.warn('checked save: the recording could not be linked to its log', { error: String(error) }); return null; }) : null;
                    if (how.stayOnScreen) return;
                    const unclear = (draft.unclearSegments ?? []).map(s => s.rawText?.trim() ?? '').filter(t => t.length > 0);
                    const suggestions = operationSuggestionsFrom(draft.unclearSegments); // R14 B9
                    setVoiceResult({ logIds: logs.map(l => l.id), clipId, key: recording ? recordingKey(recording) : `checked|${Date.now()}`, unclear, ...(suggestions.length > 0 && { suggestions }), written: logs, ...(typed && { typed: true }) });
                },
            });
            if (saved && heldAsFirst) handled.current.set(heldAsFirst, 'saved');
            if (saved && heldNote) {
                if (recording) { handled.current.set(recordingKey(recording), 'saved'); heldByRecording.current.delete(recordingKey(recording)); }
                // The logs ARE written: a note that could not be put down only stays in the list (saving it there writes nothing).
                await putDownHeld(heldNote.jobId).catch((error: unknown) => logger.warn('checked save: saved, but its held note could not be put down', { error: String(error) }));
            }
            // spec: plr-d10 pilot APK day (lane B2; P9) - "जतन करा" for a plot that still has no boundary stops again, with the same two ways on
            // (his parse is already a note on the phone; one is kept here only when it somehow is not). R18 W3.2: never for a note the phone
            // saves by itself — nobody is looking; its caller keeps the note waiting and says why in a notice.
            if (!saved && refusedBecause instanceof BoundaryPendingError && !how.savedByItself) {
                if (recording && !heldNote) await keepForCheck(draft, provenance, recording, recordingKey(recording));
                stopForBoundary(draft, provenance, recording, refusedBecause.plots);
            }
            return saved;
        } catch (error) {
            logger.error('Checked voice save failed', error);
            return null;
        }
    }, [handleAutoSave, linkClip, archiveIdOf, putDownHeld, keepForCheck, stopForBoundary]);

    // R18 W3.2 — the once-key's own check is check-then-write (`handleAutoSave`: build, look, then write). Two saves of the SAME note at
    // once (the net back while he taps "जतन करा" in आवाज नोंदी, or two triggers) would both look before either wrote. So a save of a note
    // whose save is already running waits for that one and gets its answer: one record, never two.
    const inFlight = useRef(new Map<string, Promise<DailyLog[] | null>>());
    const saveChecked = useCallback((draft: AgriLogResponse, provenance: LogProvenance | undefined, how: CheckedSave): Promise<DailyLog[] | null> => {
        const onceKey = how.onceKey ?? draftHeld(draft)?.onceKey;
        if (!onceKey) return saveCheckedOnce(draft, provenance, how);
        const running = inFlight.current.get(onceKey);
        if (running) return running;
        const save = saveCheckedOnce(draft, provenance, how).finally(() => { inFlight.current.delete(onceKey); });
        inFlight.current.set(onceKey, save);
        return save;
    }, [saveCheckedOnce]);
    saveCheckedRef.current = saveChecked;

    const clearVoiceResult = useCallback(() => setVoiceResult(null), []);

    return { sink, voiceResult, clearVoiceResult, saveChecked };
}
