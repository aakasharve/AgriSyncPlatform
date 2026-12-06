// API shapes of the AI routes: voice parse, re-verification, jobs, health, provider settings, dashboard and document
// extraction sessions. Transport types only. Re-exported from `dtos.ts`, which every importer keeps using.

import type { VisibleBucketId } from '../../domain/ai/BucketId';

export interface AiParseResponse {
    success?: boolean;
    parsedLog: Record<string, unknown>;
    /** spec: plr-d10-ai-s6 (D10) — omitted when the model gave none (the server no longer sends a 0.75 default). */
    confidence?: number;
    fieldConfidences?: Record<string, { score: number; level: string; reason?: string; bucketId?: VisibleBucketId }>;
    suggestedAction?: string;
    modelUsed?: string;
    promptVersion?: string;
    providerUsed?: string;
    fallbackUsed?: boolean;
    latencyMs?: number;
    validationOutcome?: string;
    jobId?: string;
    // DATA_PRINCIPLE_SPINE sub-phase 01.5 — provenance fields surfaced in the
    // voice-parse response envelope. Mirror the backend Provenance VO.
    sourceAiJobId?: string;
    promptContentHash?: string;
    appVersion?: string;
    rawInputRef?: string | null;
}

// spec: data-principle-spine-2026-05-05/05.1
//
// Request and response shapes for POST /shramsafal/ai/cove-reverify. The
// backend gates the call behind the same PaidFeature.AiParse entitlement
// /ai/voice-parse uses, so failures arrive as the standard {error, message}
// shape with code "entitlement.*" or "ShramSafal.*" — the AgriSyncClient
// 401-refresh interceptor already handles those.
export interface CoVeReverifyRequest {
    farmId: string;
    transcript: string;
    // The structured parse we want verified. Posted as an object so the
    // client doesn't have to JSON.stringify; backend keeps the raw text
    // via JsonElement.GetRawText() and forwards to the handler verbatim.
    parsed: Record<string, unknown>;
    // Optional — when present, the backend stamps it on the AuditEvent's
    // SourceAiJobId so the verification row joins back to the source parse.
    sourceAiJobId?: string;
}

export interface CoVeReverifyResponse {
    verificationScore: number; // 0..1
    lowConfidence: boolean;
    demotionReason?: string | null;
}

export interface AiJobStatusResponse {
    id: string;
    status: string;
    operationType: string;
    createdAtUtc: string;
    completedAtUtc?: string;
    inputSpeechDurationMs?: number;
    inputRawDurationMs?: number;
    inputSessionMetadata?: unknown;
    attempts: Array<{
        attemptNumber: number;
        provider: string;
        isSuccess: boolean;
        failureClass: string;
        errorMessage?: string;
        latencyMs: number;
        confidenceScore?: number;
        estimatedCostUnits?: number;
        requestPayloadHash?: string;
        rawProviderResponse?: string;
        attemptedAtUtc: string;
    }>;
    result?: unknown;
}

export interface AiHealthResponse {
    module: string;
    statuses: Array<{
        provider: string;
        isHealthy: boolean;
    }>;
}

export interface AiProviderConfigResponse {
    id: string;
    defaultProvider: string;
    fallbackEnabled: boolean;
    isAiProcessingDisabled: boolean;
    maxRetries: number;
    circuitBreakerThreshold: number;
    circuitBreakerResetSeconds: number;
    voiceConfidenceThreshold: number;
    receiptConfidenceThreshold: number;
    voiceProvider?: string;
    receiptProvider?: string;
    pattiProvider?: string;
    resolvedVoiceProvider?: string;
    resolvedReceiptProvider?: string;
    resolvedPattiProvider?: string;
    geminiModelId?: string;
    geminiStructurerModelId?: string;
    geminiOcrModelId?: string;
    geminiVoiceFallbackModelId?: string;
    modifiedAtUtc: string;
    modifiedByUserId: string;
}

export interface AiDashboardResponse {
    config: AiProviderConfigResponse;
    sinceUtc: string;
    providerStats?: Record<string, { successCount: number; failureCount: number }>;
    successes: Record<string, number>;
    failures: Record<string, number>;
    recentJobs: Array<{
        id: string;
        operationType: string;
        status: string;
        createdAtUtc: string;
        completedAtUtc?: string;
        providers: string[];
    }>;
}

// --- Document Extraction Session ---

export interface ExtractionSessionDraftResponse {
    normalizedJson: unknown;
    overallConfidence: number;
    jobId?: string;
    providerUsed?: string;
    fallbackUsed?: boolean;
    warnings?: string[];
}

/** Response from POST /ai/document-sessions/receipt|patti */
export interface CreateExtractionSessionResponse {
    success: boolean;
    sessionId: string;
    status: string;
    draft: ExtractionSessionDraftResponse;
}

/** Response from GET /ai/document-sessions/{sessionId} */
export interface GetExtractionSessionResponse {
    sessionId: string;
    documentType: string;
    status: string;
    draftResult: unknown | null;
    draftConfidence: number;
    draftProvider: string | null;
    draftJobId: string | null;
    verifiedResult: unknown | null;
    verifiedConfidence: number | null;
    verificationProvider: string | null;
    verificationJobId: string | null;
    createdAtUtc: string;
    modifiedAtUtc: string;
}

export interface UpdateAiProviderConfigRequest {
    defaultProvider?: 'Sarvam' | 'Gemini';
    fallbackEnabled?: boolean;
    isAiProcessingDisabled?: boolean;
    maxRetries?: number;
    circuitBreakerThreshold?: number;
    circuitBreakerResetSeconds?: number;
    voiceConfidenceThreshold?: number;
    receiptConfidenceThreshold?: number;
    voiceProvider?: 'Sarvam' | 'Gemini' | null;
    receiptProvider?: 'Sarvam' | 'Gemini' | null;
    pattiProvider?: 'Sarvam' | 'Gemini' | null;
}
