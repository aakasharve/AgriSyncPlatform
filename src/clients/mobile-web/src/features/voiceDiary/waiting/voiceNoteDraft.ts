/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane OF, founder D-59 = 3A) — an understood offline recording as
 * "तपासा आणि जतन करा" needs it: what Sathi understood, its provenance, the DAY it belongs to (the past day he chose before
 * speaking, else the day he spoke — never the day the internet came back), WHERE he chose before speaking (every crop and
 * plot; a recording kept before lane OF knows only its first plot), and the recording itself (so the save names and links
 * it). Pure.
 */
import { addedFromOf } from '../../../domain/logs/addedFrom';
import { bindDraftAddedFrom } from '../../voice/draftFacts';
import type { AgriLogResponse, CropProfile, LogScope } from '../../../types';
import type { LogProvenance } from '../../../domain/ai/LogProvenance';
import type { VoiceRecordingRef } from '../../voice/useVoiceRecorder.types';
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import {
    nothingHeardInJob, parsedLogOf, provenanceOf, resolveRecordedInstant, type UnreviewedAiResult,
} from '../../../infrastructure/sync/PendingAiResultsReader';
import { clipKeyOf, isTypedNote } from '../../../infrastructure/sync/waitingVoiceNotes';

const FARM_GLOBAL = 'FARM_GLOBAL';
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export interface VoiceNoteDraft {
    draft: AgriLogResponse;
    provenance: LogProvenance;
    dayKey: string;
    /** Where he chose before speaking; null when it is no longer on the farm (he chooses it in the canonical steps). */
    scope: LogScope | null;
    recording: VoiceRecordingRef;
    typed: boolean;
}

/** The place kept with the recording, if it is still on the farm. */
export function scopeOfJob(job: UnreviewedAiResult, crops: readonly CropProfile[]): LogScope | null {
    const c = job.context;
    const cropIds = (c.scopeCropIds ?? []).filter(Boolean);
    const plotIds = (c.scopePlotIds ?? (c.plotId ? [c.plotId] : [])).filter(Boolean);
    if (cropIds.includes(FARM_GLOBAL) && plotIds.length === 0) {
        return { selectedCropIds: [FARM_GLOBAL], selectedPlotIds: [], mode: 'single', applyPolicy: 'broadcast' };
    }
    const known = plotIds.filter(id => crops.some(crop => crop.plots.some(p => p.id === id)));
    if (known.length === 0) return null;
    const ofCrops = crops.filter(crop => crop.plots.some(p => known.includes(p.id))).map(crop => crop.id);
    return { selectedCropIds: ofCrops, selectedPlotIds: known, mode: known.length > 1 ? 'multi' : 'single', applyPolicy: 'broadcast' };
}

/**
 * The recording as the save names it: its clip key on this phone (audio), or a typed note's own moment. A spoken note sent
 * again as words is not typed, and has no sound under its words request's key: none is named (never a guessed clip).
 */
export function recordingOfJob(job: UnreviewedAiResult): VoiceRecordingRef {
    const recordedAtUtc = job.context.recordedAtUtc ?? job.createdAt;
    if (isTypedNote(job)) return { recordedAtUtc, typed: true };
    const clipId = clipKeyOf(job);
    return { recordedAtUtc, ...(clipId && { clipId }) };
}

/** The understood recording, ready to check and save; null when the job holds nothing to read (never fabricated). */
export function voiceNoteDraft(job: UnreviewedAiResult, crops: readonly CropProfile[]): VoiceNoteDraft | null {
    const draft = nothingHeardInJob(job) ? null : parsedLogOf(job); // S7: nothing heard is nothing to save
    if (!draft) return null;
    const chosenDay = job.context.dateKey;
    bindDraftAddedFrom(draft, addedFromOf(job.context.addedFrom)); // founder 8 Dec 2026: the checked save reads it off the parse
    return {
        draft,
        provenance: provenanceOf(job, draft),
        dayKey: chosenDay && DAY_KEY.test(chosenDay) ? chosenDay : getDateKey(resolveRecordedInstant(job)),
        scope: scopeOfJob(job, crops),
        recording: recordingOfJob(job),
        typed: isTypedNote(job),
    };
}
