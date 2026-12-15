// Voice clip record types of the Dexie store. Types only: no version or store lives here. Re-exported from
// `DexieDatabase.types.ts` (and so from `DexieDatabase.ts`), which every importer keeps using.

// =============================================================================
// VOICE CLIPS (the phone's voice journal; kept for good - founder D9 switched the 30-day sweep off)
// =============================================================================

export type VoiceClipRetentionPolicy = 'processing_30d';
export type VoiceClipStatus = 'recorded' | 'queued' | 'parsing' | 'parsed' | 'failed';

export interface VoiceClipCacheRecord {
    id: string;
    farmId: string;
    plotId?: string; plotIds?: string[]; // plr-d10 D-205: every picked plot when more than one (`plotId` the first); multi-entry index (v35)
    cropCycleId?: string;
    pendingAiJobId?: number;
    recordedAtUtc: string;
    durationMs?: number;
    mimeType: string;
    sizeBytes: number;
    /**
     * The clip's audio bytes, IN PLAINTEXT. **This is what every live clip
     * carries today**, not a pre-v18 remnant.
     *
     * ⚠️ THIS COMMENT USED TO SAY the opposite — *"rows written before v18 carry
     * this; rows written after v18 carry the sealed triple"*. That stopped being
     * true and was never corrected, and a reader who trusted it concluded that
     * an unsealed row must be a rare legacy leftover. It is not. Verified in
     * source: `BackendAiClient.persistProcessingVoiceClip` is the only live
     * writer and it writes `localBlob` and never the sealed triple, and
     * `VoiceClipRetention.persistVoiceClip` — the only function that seals — has
     * ZERO callers in `src/clients`.
     *
     * The sealed triple below is therefore ASPIRATIONAL on the write path: real,
     * tested, and unreached. `VoiceClipRetention.ts` header and founder ruling
     * D9 both record that wiring it is the next item in this area.
     *
     * Do not restore the old wording without first checking the writer.
     *
     * spec: data-principle-spine-2026-05-05/05.3; founder ruling D9 (2026-08-14)
     */
    localBlob?: Blob;
    /**
     * AES-GCM ciphertext (includes the 16-byte auth tag). Written by
     * `sealVoiceClip` in `infrastructure/security/voiceEnvelope.ts`.
     *
     * spec: data-principle-spine-2026-05-05/05.3
     */
    ciphertext?: Uint8Array;
    /**
     * 96-bit random IV used for the AES-GCM seal. Reuse with the same
     * DEK is catastrophic; `sealVoiceClip` generates a fresh IV per call.
     *
     * spec: data-principle-spine-2026-05-05/05.3
     */
    iv?: Uint8Array;
    /**
     * Opaque DEK identifier issued by the backend. Used on read to
     * resolve back to plaintext key bytes via the resolve endpoint
     * (see `tenantDekClient.resolveDek`).
     *
     * spec: data-principle-spine-2026-05-05/05.3
     */
    wrappedDekId?: string;
    /**
     * Migration marker — v18 upgrade tags legacy plaintext rows with
     * this flag so the read/write path knows to re-seal them on next
     * access. See `infrastructure/storage/dexie/versions/v18.ts`.
     *
     * spec: data-principle-spine-2026-05-05/05.3
     */
    needsResealOnNextAccess?: boolean;
    /**
     * HS256 `kid` claim from the consent token that was active when
     * this clip was sealed. Lets the audit / export path pin clips
     * to a specific consent state + signing key generation. Optional
     * (undefined on pre-v19 rows + on rows sealed before a consent
     * token is available).
     *
     * spec: data-principle-spine-2026-05-05/06.5
     */
    consentTokenKid?: string;
    /** Cross-ref into retained S3 tier after archiveToRetainedTierIfConsented. Local 30d sweep still deletes the row; S3 holds the canonical copy. spec: voice-diary-e2e-2026-05-17 (D.17) */
    s3RetainedKey?: string;
    /**
     * Why the retained-tier archive did not happen, prefixed with the machine
     * reason (`persist_failed: …`). Cleared the moment an archive succeeds.
     *
     * Founder ruling D9 promises a consenting farmer he can hear any day
     * forever, and this archive is what buys that. When it failed, NOTHING
     * recorded it — the caller discarded the result and the only trace was a
     * `console.warn` in a WebView. Telemetry now tells a human today; this field
     * is what lets anyone act tomorrow, and it is the query a future re-attempt
     * sweep would run.
     *
     * NON-INDEXED, like `result` on `PendingAiJobRecord` — no Dexie version
     * bump, so no one-way upgrade for APK users. Absent on old rows, which
     * reads as "never attempted or never failed" and is exactly true.
     */
    retainedArchiveError?: string;
    /** POST attempts made on the last archive call. Bounded at 2. */
    retainedArchiveAttempts?: number;
    /** When the last archive attempt ran, successful or not. */
    retainedArchiveLastAttemptAtUtc?: string;
    /**
     * Where this clip is in the cloud-save state machine, ONLY while an upload
     * is in flight or has failed. `uploading` is written before the POST and
     * `failed` after a POST that was not acknowledged. Absence means "not
     * started" (queued if the farmer keeps his voice, else local-only).
     * Acknowledged is NEVER stored here: it is `s3RetainedKey`, the id the
     * SERVER echoed back. See `voiceArchiveState.ts`.
     * NON-INDEXED - no Dexie version bump.
     */
    archiveState?: 'uploading' | 'failed';
    /** Consecutive unacknowledged uploads; drives retry backoff. Reset on ack. */
    archiveFailCount?: number;
    /** Earliest time the next upload may run after a failure. */
    archiveNextAttemptAtUtc?: string;
    /** When the server acknowledged the upload (same moment `s3RetainedKey` was set). */
    archiveAckedAtUtc?: string;
    /**
     * PLR-D10 I13 — the log this recording became, stamped by the voice auto-save on THIS phone
     * (`infrastructure/voice/clipLogLink.ts`). It is what lets the result screen and the day's feed play
     * a log's own recording. Absent = not linked (older clips, a parse kept for the review form, a clip
     * from before this field): the log simply shows no ▶, never a guessed clip.
     * NON-INDEXED on purpose - no Dexie version bump (a bump is one-way for APK users), and the clips
     * table is small enough to scan for a day's handful of logs.
     */
    dailyLogId?: string;
    /**
     * R14 B11b (merge-gate ruling 2, 14 Dec 2026) - THE MARK of an experiment observation's recording: the id of the observation whose
     * heard words this is the voice of (`features/experiments/data/observationClips.ts`). Written only while voice keeping is on; the
     * row is otherwise a day-log clip in every way (same table, same plain copy on the phone, the same archive seal and upload under
     * the same consent). A marked row is never a log's recording: `findClipForRecording` and `latestUnlinkedClipSince` skip it.
     * Never deleted. NON-INDEXED on purpose, like `dailyLogId` - no Dexie version bump.
     */
    experimentObservationId?: string;
    status: VoiceClipStatus;
    retentionPolicy: VoiceClipRetentionPolicy;
    expiresAtUtc: string;
    createdAt: string;
    updatedAt: string;
    lastError?: string;
}
