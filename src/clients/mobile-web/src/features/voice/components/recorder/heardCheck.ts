/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (founder test, 4 Dec 2026): after a long silence the speech-to-text came back with a sentence the farmer never
 * said. The app must never present words he did not say. What the recorders do with that, after his Stop:
 *   - nothing heard at all (`nothingWasHeard`): the recording is NOT sent to be turned into words; it is kept on the
 *     phone (`keepUnheard`) and he decides (`NothingHeard`);
 *   - heard, with long dead stretches: it goes as a shorter wire copy (`offerShorterWireCopy`, `wireCopy`); what the
 *     phone keeps is the original.
 * Nothing here stops a recording, and nothing here changes or deletes his sound. Where the phone cannot judge, it says
 * nothing and sends as before.
 */
import type { AudioData } from '../../../../types';
import { logger } from '../../../../infrastructure/observability/Logger';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { ContentHasher } from '../../../../infrastructure/voice/ContentHasher';
import { VoiceIdempotency } from '../../../../infrastructure/voice/VoiceIdempotency';
import { computeProcessingVoiceClipExpiry } from '../../../../infrastructure/voice/VoiceClipRetention';
import { VoicePreprocessor } from '../../../../infrastructure/voice/VoicePreprocessor';
import { wasAnythingHeard, withoutLongSilences } from '../../../../infrastructure/voice/speechPresence';
import { offerWireCopy } from '../../../../infrastructure/voice/wireCopy';
import { assertCoreConsentForVoiceStorage } from '../../../consent/separation/coreConsentGate';
import { wav16Of } from '../../liveWords/wav16';
import { mulawWavOf } from './rawSoundUpload';
import type { CutKind } from './recordingEndings';

/** A recording's sound as samples, and how long the recording ran. */
export interface RecorderSound {
    pcm: Float32Array;
    sampleRate: number;
    durationMs: number;
}

/** The samples may fall this far short of the recording's time and still be taken as the whole of it. */
export const MISSING_SOUND_ALLOWED_MS = 1500;

/**
 * May the samples be believed about the recording that will travel? They are the whole of it, or there is no other
 * encoding and they ARE what travels. Samples that stopped arriving while the live encoder went on say nothing.
 */
function speaksForIt(sound: RecorderSound, hasEncodedCopy: boolean): boolean {
    if (sound.pcm.length === 0) return false;
    return !hasEncodedCopy || sound.durationMs - (sound.pcm.length / sound.sampleRate) * 1000 <= MISSING_SOUND_ALLOWED_MS;
}

export function nothingWasHeard(sound: RecorderSound, hasEncodedCopy: boolean): boolean {
    return speaksForIt(sound, hasEncodedCopy) && !wasAnythingHeard(sound.pcm, sound.sampleRate);
}

/** The samples of an encoded recording (the batch recorder has no others); null where this phone cannot read them. */
export async function soundOfBlob(blob: Blob): Promise<RecorderSound | null> {
    try {
        const { pcmData, sampleRate } = await new VoicePreprocessor().decodeBlobToMonoPcm(blob);
        return { pcm: pcmData, sampleRate, durationMs: (pcmData.length / sampleRate) * 1000 };
    } catch (error) {
        logger.warn('voice.heard_check.unreadable', { error: String(error) });
        return null;
    }
}

/**
 * Up to this length a copy goes as plain 16-bit sound (the form the server itself gives speech-to-text, and a clip that
 * short may be passed on as it is); longer ones as 8-bit mu-law, which the server decodes and cuts into pieces.
 */
const SIXTEEN_BIT_UP_TO_MS = 28_000;
/** A copy may always be this big; bigger only when the original is bigger still (a slow line must not pay for it). */
const COPY_ALWAYS_FINE_BYTES = 2_000_000;
/** Inside the server's 12 MB audio limit. */
const COPY_LIMIT_BYTES = 11_500_000;

/** Heard, with long dead stretches: offers the request a shorter copy of `original`. Never fails the send. */
export async function offerShorterWireCopy(sound: RecorderSound, original: Blob, hasEncodedCopy: boolean): Promise<void> {
    try {
        if (!speaksForIt(sound, hasEncodedCopy)) return;
        const shorter = withoutLongSilences(sound.pcm, sound.sampleRate);
        if (!shorter) return;
        const soundMs = Math.round((shorter.length / sound.sampleRate) * 1000);
        const audio = soundMs <= SIXTEEN_BIT_UP_TO_MS ? wav16Of(shorter, sound.sampleRate) : mulawWavOf(shorter, sound.sampleRate);
        if (audio.size > COPY_LIMIT_BYTES || audio.size > Math.max(original.size, COPY_ALWAYS_FINE_BYTES)) return;
        offerWireCopy(await ContentHasher.hashBlob(original), { audio, soundMs });
        logger.info('voice.long_silence.shortened_for_sending', { recordingMs: Math.round(sound.durationMs), sentMs: soundMs });
    } catch (error) {
        logger.warn('voice.long_silence.copy_failed', { error: String(error) });
    }
}

/** A recording in which nothing was heard, waiting for what he decides. */
export interface UnheardRecording {
    audio: AudioData;
    /** It is written on the phone (आवाज नोंदी). */
    kept: boolean;
    /** Sound was missing from it as well (the microphone was lost, or the app went to the background). */
    cut: CutKind | null;
}

/**
 * Writes the recording, exactly as recorded, to the phone's voice clips: no pending job, so nothing sends it later. If
 * he sends it anyway it travels under this clip's key (`AudioData.clipId`): one recording, one clip.
 */
export async function keepUnheard(audio: AudioData, farmId: string, cut: CutKind | null): Promise<UnheardRecording> {
    const nowIso = new Date().toISOString();
    const recordedAtUtc = audio.recordedAtUtc ?? nowIso;
    try {
        const contentHash = await ContentHasher.hashBlob(audio.blob);
        const { deterministicKey: clipId } = await VoiceIdempotency.buildSegmentMaterial({
            farmId, sessionId: VoiceIdempotency.createSessionId(), segmentIndex: 0, contentHash,
        });
        await assertCoreConsentForVoiceStorage('a voice capture');
        await getDatabase().voiceClips.put({
            id: clipId,
            farmId,
            recordedAtUtc,
            durationMs: audio.durationMs,
            mimeType: audio.mimeType,
            sizeBytes: audio.blob.size,
            localBlob: audio.blob,
            status: 'recorded',
            retentionPolicy: 'processing_30d',
            expiresAtUtc: computeProcessingVoiceClipExpiry(recordedAtUtc),
            createdAt: nowIso,
            updatedAt: nowIso,
        });
        logger.info('voice.nothing_heard', { recordingMs: audio.durationMs, kept: true });
        return { audio: { ...audio, recordedAtUtc, clipId }, kept: true, cut };
    } catch (error) {
        logger.warn('voice.nothing_heard.not_kept', { recordingMs: audio.durationMs, error: String(error) });
        return { audio: { ...audio, recordedAtUtc }, kept: false, cut };
    }
}
