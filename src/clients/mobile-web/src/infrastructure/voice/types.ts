/**
 * Hybrid Voice Pipeline v1 — Type Definitions
 *
 * These types define the contract between the 4-layer voice preprocessing pipeline
 * and the backend AI orchestration layer.
 */

export interface VoiceSegment {
    segmentIndex: number;
    audioBlob: Blob;
    mimeType: string;
    durationMs: number;
    rawDurationMs: number;
    silenceRemovedMs: number;
    contentHash: string;
    startOffsetMs: number;
    isFinal: boolean;
    sessionId: string;
}

export interface VoiceSessionMetadata {
    sessionId: string;
    farmId: string;
    totalSegments: number;
    totalSpeechDurationMs: number;
    totalRawDurationMs: number;
    totalSilenceRemovedMs: number;
    compressionRatio: number;
    deviceTimestamp: string;
    clientTimezone: string;
}

export interface VoicePreprocessorConfig {
    silence: SilenceConfig;
    chunking: ChunkingConfig;
    compression: CompressionConfig;
    limits: LimitsConfig;
    streamingPcm: StreamingPcmConfig;
    /**
     * VOICE_LATENCY_PIPELINE_V2 Phase 3 (§7 Task 3.13) — SSE streaming parse path.
     * When true, useVoiceRecorder routes text input through
     * BackendAiClient.parseInputStream → wizard sees field-arrival events live;
     * draftLog still commits only on the terminal `complete` event.
     * Defaults to false in v0.1 (per plan acceptance criterion 6); founder
     * flips after staging validation against the existing batch path.
     * Note: this is a SEPARATE flag from streamingPcm.enabled (Phase 2 recording
     * pipeline) — they may be flipped independently.
     */
    useStreamingParse: boolean;
}

export interface StreamingPcmConfig {
    /**
     * VOICE_LATENCY_PIPELINE_V2 Phase 2 — concurrent recording pipeline.
     * When true, useVoiceRecorder uses an AudioWorklet-backed PCM streaming
     * recorder and runs silence-trim + hashing during recording instead of
     * after stop. Defaults to false in v0.1; founder enables for testing.
     */
    enabled: boolean;
    /** PCM samples per worklet frame. AudioWorkletProcessor.process always emits 128. */
    frameSize: number;
    /** Max accumulated samples in the main-thread ring buffer before backpressure (currently unused; reserved for v0.2). */
    workletBufferSize: number;
}

export interface SilenceConfig {
    rmsThreshold: number;
    minSilenceDurationMs: number;
    paddingBeforeMs: number;
    paddingAfterMs: number;
    leadingSilenceMaxMs: number;
    trailingSilenceMaxMs: number;
}

export interface ChunkingConfig {
    pauseGapMs: number;
    minChunkDurationMs: number;
    maxChunkDurationMs: number;
    forceSplitPauseMs: number;
}

export interface CompressionConfig {
    targetSampleRate: number;
    targetBitrate: number;
    codec: string;
    mimeType: string;
}

export interface LimitsConfig {
    softSegmentLimit: number;
    hardSegmentLimit: number;
    maxSpeechDurationMs: number;
    minAudioDurationMs: number;
    maxSegmentSizeBytes: number;
    maxSessionSizeBytes: number;
}

export const DEFAULT_VOICE_CONFIG: VoicePreprocessorConfig = {
    silence: {
        // Tuned 2026-05-06 (VOICE_LATENCY_PIPELINE_V2 Phase 1):
        // more aggressive trim + smaller padding + larger trailing-silence cap
        // to drop dead air at end of speech.
        rmsThreshold: 0.015,
        minSilenceDurationMs: 350,
        paddingBeforeMs: 100,
        paddingAfterMs: 100,
        leadingSilenceMaxMs: 100,
        trailingSilenceMaxMs: 500,
    },
    chunking: {
        pauseGapMs: 1500,
        minChunkDurationMs: 800,
        maxChunkDurationMs: 120_000,
        forceSplitPauseMs: 500,
    },
    compression: {
        targetSampleRate: 16000,
        // Tuned 2026-05-06: 32k -> 24k Opus is highly intelligible for speech
        // and shrinks upload ~25%.
        targetBitrate: 24000,
        codec: 'opus',
        mimeType: 'audio/webm;codecs=opus',
    },
    streamingPcm: {
        // VOICE_LATENCY_PIPELINE_V2 Phase 2 — default OFF; founder enables for testing
        // before promoting to default-on after parity validation against batch path.
        enabled: true,
        frameSize: 128,
        workletBufferSize: 16384,
    },
    // 2026-06-11 (spec: voice-sarvam-live-captions-2026-06-11) — RE-ENABLED.
    // Sarvam live captions are now the PRIMARY voice path: with `true`, voice
    // routes through /ai/transcribe-stream (Sarvam STT → streams the transcript =
    // the LIVE CAPTION the farmer sees) then /ai/parse-voice-stream (structures
    // that transcript → buckets).
    //
    // The historical 503 root cause is FIXED backend-side: the live
    // AiProviderConfig.TranscriberProvider is now Sarvam, so /ai/transcribe-stream
    // no longer returns "No transcriber provider registered". The earlier reversal
    // to `false` was driven by the SECOND, client-side failure: when streaming
    // failed the fallback did NOT reliably reach /ai/voice-parse, so NO log got
    // created and voice appeared broken.
    //
    // That client gap is now CLOSED. handleAudioReady wraps the entire streaming
    // attempt (transcribe Stage 1 + parse Stage 2) and, on ANY failure mode
    // (transcribe non-200/error/network/timeout/empty-transcript, OR
    // parse-voice-stream error/network/no-terminal-event), falls through to the
    // PROVEN batch audio path: /ai/voice-parse → Gemini multimodal → buckets. A
    // log is therefore ALWAYS created regardless of streaming health — the batch
    // path is the guaranteed safety net and its behavior is preserved exactly.
    // Note: SEPARATE flag from streamingPcm.enabled (Phase 2 recording).
    // TURNED OFF 2026-08-31 — the streaming path creates no AiJob, and that
    // silently zeroed DFES scoring for every farmer from June onwards.
    //
    // MEASURED IN PROD before the change: 145 daily_logs, 3 richness aggregates,
    // 91 ai_jobs (none after 13 June), and ZERO of 145 logs carrying a
    // source_ai_job_id. application_input_items / irrigation_entries /
    // observation_events all empty. The scorer on 2026-08-30 saw WHAT=0, COST=0,
    // OBS=0 and returned 0/10 — it could not even tell what work happened.
    //
    // WHY. AiOrchestrator.ParseVoiceWithFallbackAsync and ParseVoiceTwoStageAsync
    // both return (Result, Guid JobId, ...). ParseVoiceStreamAsync returns no job
    // id and writes no AiJob. With streaming on, useVoiceRecorder builds
    // provenance as source:'ai' with NO sourceAiJobId (:210-218), so
    // CreateDailyLogHandler skips the voice derivation branch (it requires
    // SourceAiJobId) AND the ManualDraft fallback is withheld too, because that
    // ships only on a positive source:'manual' assertion. Nothing derives, so
    // DfesLensExtractor scores an empty day.
    //
    // OFF restores the whole chain: canRunLiveCaption (useVoiceRecorder.ts:424)
    // goes false, the batch path runs, /ai/voice-parse returns
    // sourceAiJobId = job?.Id (AiEndpoints.cs:669), BackendAiClient.ts:121 stamps
    // it into provenance, and the typed ledger derives again.
    //
    // It also removes the live captions the founder asked to be gone — the same
    // flag gates the Sarvam transcribe-stream stage.
    //
    // DO NOT flip this back until ParseVoiceStreamAsync creates an AiJob and emits
    // its id on the terminal `complete` event. Guarded by
    // __tests__/streamingParseDisabled.test.ts.
    //
    // spec: r14-test-build-review-repair-plan-2026-12-14 (release gate) - a SECOND condition: the stream's final answer
    // (AiOrchestrator.WithServerTranscript) runs only PlanHeardGuard. None of the batch path's guards run on it (labour
    // parts, misheard farm job, one amount on one money line, unclear reasons, and the older ones), so a streamed note
    // would skip every R14 repair. The full AiResponseNormalizer guard chain must run on it before this flag turns on.
    useStreamingParse: false,
    limits: {
        softSegmentLimit: 20,
        hardSegmentLimit: 30,
        maxSpeechDurationMs: 600_000,
        minAudioDurationMs: 500,
        maxSegmentSizeBytes: 10 * 1024 * 1024,
        maxSessionSizeBytes: 50 * 1024 * 1024,
    },
};

export interface SilenceRegion {
    startMs: number;
    endMs: number;
    durationMs: number;
}

export interface SpeechRegion {
    startSample: number;
    endSample: number;
    startMs: number;
    endMs: number;
    durationMs: number;
}

export interface ChunkBoundary {
    startSample: number;
    endSample: number;
    startMs: number;
    endMs: number;
    speechDurationMs: number;
    rawDurationMs: number;
    silenceRemovedMs: number;
}

export type PreprocessorEvent =
    | { type: 'segment_ready'; segment: VoiceSegment }
    | { type: 'soft_limit_reached'; segmentCount: number }
    | { type: 'hard_limit_reached'; segmentCount: number }
    | { type: 'duration_limit_reached'; totalMs: number }
    | { type: 'processing_error'; error: string };
