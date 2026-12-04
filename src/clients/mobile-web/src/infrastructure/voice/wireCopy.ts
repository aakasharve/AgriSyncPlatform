/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * S7 (4 Dec 2026): a recording with long dead stretches travels to be understood as a shorter WIRE COPY without them,
 * because speech-to-text given long silence can invent words. The farmer's recording itself is never touched: the clip
 * on the phone, the offline queue's copy and the retained archive all hold the original bytes. Only the request body
 * built by `AiResource.parseVoiceLog` is swapped, and it says so: how long the original was, how much is sent, and the
 * SHA-256 of the original it was cut from (the request keeps that hash as its payload hash).
 *
 * A copy is held in memory only, for the last few recordings. A recording sent after the app was restarted (an old
 * offline job) goes as the original.
 */
export interface WireCopy {
    audio: Blob;
    /** How much of the recording is in the copy. */
    soundMs: number;
}

const HELD = 4;
const copies = new Map<string, WireCopy>();

export function offerWireCopy(originalSha256: string, copy: WireCopy): void {
    copies.delete(originalSha256);
    copies.set(originalSha256, copy);
    while (copies.size > HELD) copies.delete(copies.keys().next().value as string);
}

interface WireOptions {
    requestPayloadHash?: string;
    inputSpeechDurationMs?: number;
    inputRawDurationMs?: number;
    segmentMetadataJson?: string;
}

function metadataOf(json: string | undefined): Record<string, unknown> {
    try {
        const parsed: unknown = json ? JSON.parse(json) : {};
        return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

/** What actually goes in the request: the recording as given, or its wire copy with a request that says what it is. */
export function forTheWire<T extends WireOptions>(audio: Blob, mimeType: string, options: T | undefined): { audio: Blob; mimeType: string; options: T | undefined } {
    const original = options?.requestPayloadHash;
    const copy = original ? copies.get(original) : undefined;
    if (!options || !copy) return { audio, mimeType, options };
    const rawMs = options.inputRawDurationMs ?? options.inputSpeechDurationMs ?? copy.soundMs;
    const soundMs = Math.min(copy.soundMs, rawMs);
    return {
        audio: copy.audio,
        mimeType: copy.audio.type,
        options: {
            ...options,
            inputSpeechDurationMs: soundMs,
            inputRawDurationMs: rawMs,
            segmentMetadataJson: JSON.stringify({
                totalSegments: 1,
                ...metadataOf(options.segmentMetadataJson),
                totalSpeechDurationMs: soundMs,
                totalRawDurationMs: rawMs,
                totalSilenceRemovedMs: rawMs - soundMs,
                wireCopy: 'long-silence-shortened',
                originalContentSha256: original,
            }),
        },
    };
}

export function resetWireCopiesForTests(): void {
    copies.clear();
}
