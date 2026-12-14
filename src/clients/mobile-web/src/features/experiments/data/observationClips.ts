// spec: R14 B11b (merge-gate ruling 2, 14 Dec 2026) - the recording of an experiment observation whose words were heard.
//   - Kept on this phone ONLY while voice keeping is on (the server's `fullHistoryJournal`, read through the one playback switch). Off or
//     unknown: nothing is kept, so no ▶ is ever drawn with nothing behind it. Core consent is checked as for every voice clip.
//   - Where: a MARKED row of the day-log clip table (`voiceClips`, `experimentObservationId`), never a new table and never a Dexie version
//     bump. Same plain copy on the phone as a day-log clip; the archive seals and uploads it under the same consent, as it does them.
//   - Never deleted.
// A spoken observation that could NOT be heard is not here: its clip waits on its `fisPendingAi` row (register S2), as before.
import type { AgriLogDatabase, VoiceClipCacheRecord } from '../../../infrastructure/storage/DexieDatabase';
import { computeProcessingVoiceClipExpiry } from '../../../infrastructure/voice/VoiceClipRetention';
import { hasAudio } from '../../../infrastructure/voice/clipLogLink';
import { logger } from '../../../infrastructure/observability/Logger';
import { assertCoreConsentForVoiceStorage } from '../../consent/separation/coreConsentGate';
import { peekPlaybackSwitch, refreshPlaybackSwitch } from '../../logs/components/voiceResult/playbackSwitch';
import type { AudioData } from '../../../types';
import { mintFisId } from './experimentCommands';

/** Voice keeping as the server says it now: true only when known ON (a failed read keeps the last known answer; unknown is not ON). */
export async function voiceKeepingIsOn(): Promise<boolean> {
    await refreshPlaybackSwitch();
    return peekPlaybackSwitch() === true;
}

/**
 * Keeps the heard recording of one observation as a marked clip row, when voice keeping is on. Returns the row, or null when nothing was
 * kept (voice keeping off or unknown, no core consent, or the write failed). Never throws: his observation is saved either way.
 */
export async function keepObservationClip(
    db: AgriLogDatabase,
    input: { observationId: string; farmId: string; audio: AudioData },
): Promise<VoiceClipCacheRecord | null> {
    try {
        if (!(await voiceKeepingIsOn())) return null;
        await assertCoreConsentForVoiceStorage('an experiment observation recording');
        const now = new Date().toISOString();
        const recordedAtUtc = input.audio.recordedAtUtc ?? now;
        const row: VoiceClipCacheRecord = {
            id: mintFisId(),
            farmId: input.farmId,
            recordedAtUtc,
            durationMs: input.audio.durationMs,
            mimeType: input.audio.mimeType,
            sizeBytes: input.audio.blob.size,
            localBlob: input.audio.blob,
            // what the phone can say of it: recorded. Its words became an observation, never a log ("processed" is for those).
            status: 'recorded',
            retentionPolicy: 'processing_30d',
            expiresAtUtc: computeProcessingVoiceClipExpiry(recordedAtUtc),
            createdAt: now,
            updatedAt: now,
            experimentObservationId: input.observationId,
        };
        await db.voiceClips.put(row);
        return row;
    } catch (error) {
        logger.warn('experiment observation: its recording was not kept', { error: String(error) });
        return null;
    }
}

/** A clip of these observations can have been recorded this long before the earliest of them was saved. */
const CLIP_BEFORE_OBSERVATION_MS = 24 * 60 * 60 * 1000;

/**
 * The kept recordings of these observations on this phone (with audio), keyed by observation id. The mark is not indexed, so the rows are
 * walked - only those recorded since a day before the earliest of these observations, through the `recordedAtUtc` index.
 */
export async function clipsForObservations(
    db: AgriLogDatabase,
    observations: ReadonlyArray<{ id: string; recordedAtUtc: string }>,
): Promise<Map<string, VoiceClipCacheRecord>> {
    const out = new Map<string, VoiceClipCacheRecord>();
    if (observations.length === 0) return out;
    const wanted = new Set(observations.map(o => o.id));
    const earliest = Math.min(...observations.map(o => Date.parse(o.recordedAtUtc)));
    const scope = Number.isFinite(earliest)
        ? db.voiceClips.where('recordedAtUtc').aboveOrEqual(new Date(earliest - CLIP_BEFORE_OBSERVATION_MS).toISOString())
        : db.voiceClips.toCollection();
    const rows = await scope.filter(c => !!c.experimentObservationId && wanted.has(c.experimentObservationId)).toArray();
    for (const row of rows) {
        if (row.experimentObservationId && hasAudio(row)) out.set(row.experimentObservationId, row);
    }
    return out;
}
