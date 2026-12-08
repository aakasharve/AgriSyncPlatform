/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D13) — a parse the server suggested be CHECKED before it is kept
 * (`manual_review`, `save_as_draft`, `review_flagged`) is not saved as a finished record. It must never be lost either: if he
 * closes the app on "तपासा आणि जतन करा", it is still on the phone when he opens it again.
 *
 * It is kept where every unsaved recording already lives: the voice queue (`db.pendingAiJobs`), as an UNDERSTOOD voice note
 * (status `completed`, the answer in `result.payload`, unreviewed). That is the row आवाज नोंदी lists as "understood", opens on
 * "तपासा आणि जतन करा" and saves with its own once-key (`waitingVoiceNotes.ts`, `voiceNoteDraft.ts`) — no second store, no new
 * screen. Written on this phone only (works offline); nothing is sent anywhere.
 */
import type { AddedFrom } from '../../domain/logs/addedFrom';
import { getDatabase, type PendingAiJobContext } from '../storage/DexieDatabase';
import { systemClock } from '../../core/domain/services/Clock';
import type { AgriLogResponse, LogScope } from '../../types';
import type { LogProvenance } from '../../domain/ai/LogProvenance';
import { noteVoiceNotesChanged, onceKeyOfVoiceNote } from './waitingVoiceNotes';

export interface HeldVoiceNoteInput {
    draft: AgriLogResponse;
    provenance?: LogProvenance;
    /** The recording it came from: its clip key (spoken), or typed (his words live only in this row). */
    recording: { recordedAtUtc: string; clipId?: string; typed?: true };
    farmId: string | null;
    /** Where he had chosen before speaking, when known (else he chooses it when he opens the note). */
    scope?: LogScope | null;
    /** The past day he chose before speaking, when he chose one. */
    dateKey?: string;
    /** The server's suggestion as sent, kept with the answer for whoever reads it later. */
    suggestedAction?: string;
    /** founder 8 Dec 2026 — added later, from what. */
    addedFrom?: AddedFrom;
}

/** The answer as the queue keeps a server answer: `parsedLog` plus the provenance fields `provenanceOf` reads (only those known). */
function payloadOf(input: HeldVoiceNoteInput): Record<string, unknown> {
    const p = input.provenance;
    const parsedLog = JSON.parse(JSON.stringify(input.draft)) as Record<string, unknown>;
    return {
        parsedLog,
        ...(p?.model && { modelUsed: p.model }),
        ...(p?.providerUsed && { providerUsed: p.providerUsed }),
        ...(p?.fallbackUsed !== undefined && { fallbackUsed: p.fallbackUsed }),
        ...(p?.promptVersion && { promptVersion: p.promptVersion }),
        ...(p?.promptContentHash && { promptContentHash: p.promptContentHash }),
        ...(p?.appVersion && { appVersion: p.appVersion }),
        ...(p?.sourceAiJobId && { sourceAiJobId: p.sourceAiJobId }),
        // P4: a confidence only when one was stated (never a default).
        ...(typeof p?.confidenceScore === 'number' && Number.isFinite(p.confidenceScore) && { confidence: p.confidenceScore }),
        ...(typeof p?.processingTimeMs === 'number' && { latencyMs: p.processingTimeMs }),
        ...(input.suggestedAction && { suggestedAction: input.suggestedAction }),
    };
}

/**
 * Keep this held parse on the phone as an understood voice note. Resolves its queue row id and once-key (the key a save of it
 * must use, from here or from आवाज नोंदी, so it becomes logs only once). A spoken recording that already has an unsaved
 * understood note (same clip key) gets THAT note back, never a second row. Throws when the phone could not write it.
 */
export async function keepHeldVoiceNote(input: HeldVoiceNoteInput): Promise<{ jobId: number; onceKey: string }> {
    const now = systemClock.nowISO();
    const typed = input.recording.typed === true;
    // Review fix m1 — the same RECORDING handed over again (a restart, a remount) reuses its note: one row, one once-key.
    const clipKey = typed ? undefined : input.recording.clipId;
    if (clipKey) {
        const same = await getDatabase().pendingAiJobs.where('status').equals('completed')
            .filter(j => j.operationType === 'voice_parse' && j.context.idempotencyKey === clipKey && !!j.result && j.result.reviewedAtUtc === undefined)
            .first();
        if (same?.id !== undefined) return { jobId: same.id, onceKey: onceKeyOfVoiceNote({ id: same.id, createdAt: same.createdAt }) };
    }
    const words = input.draft.fullTranscript?.trim();
    const context: PendingAiJobContext = {
        ...(input.farmId && { farmId: input.farmId }),
        operation: typed ? 'text' : 'voice',
        // Typed: his words exist only here. Spoken: the clip's own key names the recording (`clipKeyOf`).
        ...(typed && words && { textTranscript: words }),
        ...(!typed && input.recording.clipId && { idempotencyKey: input.recording.clipId }),
        recordedAtUtc: input.recording.recordedAtUtc,
        ...(input.scope && { scopeCropIds: [...input.scope.selectedCropIds], scopePlotIds: [...input.scope.selectedPlotIds] }),
        ...(input.dateKey && { dateKey: input.dateKey }),
        ...(input.addedFrom && { addedFrom: input.addedFrom }),
    };
    const id = await getDatabase().pendingAiJobs.add({
        operationType: 'voice_parse',
        context,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
        retryCount: 0,
        result: { operationType: 'voice_parse', receivedAtUtc: now, payload: payloadOf(input) },
    });
    noteVoiceNotesChanged();
    const jobId = Number(id);
    return { jobId, onceKey: onceKeyOfVoiceNote({ id: jobId, createdAt: now }) };
}
