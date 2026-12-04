// Sub-plan 04 Task 9: AgriSyncClient decomposition — AI surface.
// Voice/text parse, receipt/patti extraction, document sessions, jobs,
// health, and provider-config CRUD. Behavior identical to original.

import type {
    AiDashboardResponse,
    AiHealthResponse,
    AiJobStatusResponse,
    AiParseResponse,
    AiProviderConfigResponse,
    CoVeReverifyRequest,
    CoVeReverifyResponse,
    CreateExtractionSessionResponse,
    GetExtractionSessionResponse,
    UpdateAiProviderConfigRequest,
} from '../dtos';
import type { HttpTransport } from '../transport';
import { endVoiceTiming, finishVoiceTiming, markVoice, noteUploadProgress, takePreviousTimingForUpload } from '../../voice/voiceTiming';
import { withProcessingDeadline } from '../../voice/processingDeadline';
import { forTheWire } from '../../voice/wireCopy';

export async function parseVoice(
    t: HttpTransport,
    textTranscript: string,
    options: {
        farmId: string;
        plotId?: string;
        cropCycleId?: string;
        audioBase64?: string;
        audioMimeType?: string;
        idempotencyKey?: string;
        contextJson?: string;
        inputSpeechDurationMs?: number;
        inputRawDurationMs?: number;
        segmentMetadataJson?: string;
        requestPayloadHash?: string;
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
        // mirror of AgriSyncClient.parseVoice; sent as JSON `recordedAt`.
        recordedAtUtc?: string;
    },
): Promise<AiParseResponse> {
    const payload = {
        farmId: options.farmId,
        plotId: options.plotId,
        cropCycleId: options.cropCycleId,
        textTranscript,
        audioBase64: options.audioBase64,
        audioMimeType: options.audioMimeType,
        idempotencyKey: options.idempotencyKey,
        contextJson: options.contextJson,
        inputSpeechDurationMs: options.inputSpeechDurationMs,
        inputRawDurationMs: options.inputRawDurationMs,
        segmentMetadataJson: options.segmentMetadataJson,
        requestPayloadHash: options.requestPayloadHash,
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
        // JSON payload field aligns with ParseVoiceInputRequest.RecordedAt
        // on the backend (System.Text.Json camelCase → PascalCase
        // binding). Server normalizes to UTC before threading into
        // VoiceParseContext.CapturedAtUtc.
        recordedAt: options.recordedAtUtc,
    };

    // Voice repair round 2 (4 Dec): a parse that stalls ends in an honest "kept for later" (`processingDeadline`).
    const response = await withProcessingDeadline(deadline => t.http.post<AiParseResponse>('/shramsafal/ai/voice-parse', payload, deadline));
    return response.data;
}

export async function parseVoiceLog(
    t: HttpTransport,
    audio: Blob,
    mimeType: string,
    context: object,
    farmId: string,
    options?: {
        plotId?: string;
        cropCycleId?: string;
        idempotencyKey?: string;
        inputSpeechDurationMs?: number;
        inputRawDurationMs?: number;
        segmentMetadataJson?: string;
        requestPayloadHash?: string;
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix (Option
        // B): ISO-8601 UTC recording instant. Posted as the multipart
        // `recorded_at` form field. Omitted when undefined; server
        // tolerates absence and substitutes "unknown" in the prompt.
        recordedAtUtc?: string;
    },
): Promise<AiParseResponse> {
    // S7: a recording with long dead stretches goes as a shorter wire copy; the clip kept on the phone stays the original.
    ({ audio, mimeType, options } = forTheWire(audio, mimeType, options));
    const payload = mimeType && audio.type !== mimeType
        ? new Blob([audio], { type: mimeType })
        : audio;

    const formData = new FormData();
    formData.append('audio', payload, 'voice-input.webm');
    formData.append('farmId', farmId);
    formData.append('context', JSON.stringify(context));

    if (options?.plotId) formData.append('plotId', options.plotId);
    if (options?.cropCycleId) formData.append('cropCycleId', options.cropCycleId);
    if (options?.idempotencyKey) formData.append('idempotencyKey', options.idempotencyKey);
    if (options?.inputSpeechDurationMs !== undefined) formData.append('inputSpeechDurationMs', `${options.inputSpeechDurationMs}`);
    if (options?.inputRawDurationMs !== undefined) formData.append('inputRawDurationMs', `${options.inputRawDurationMs}`);
    if (options?.segmentMetadataJson) formData.append('segmentMetadata', options.segmentMetadataJson);
    if (options?.requestPayloadHash) formData.append('requestPayloadHash', options.requestPayloadHash);
    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix — the
    // critical wire field. Snake-case `recorded_at` matches the
    // backend's `form["recorded_at"]` lookup in AiEndpoints.cs and
    // AiTranscribeStreamEndpoints.cs.
    if (options?.recordedAtUtc) formData.append('recorded_at', options.recordedAtUtc);
    // The phone's own numbers for the PREVIOUS recording, for the server's log (a form field: an older server ignores it).
    const previousTiming = takePreviousTimingForUpload();
    if (previousTiming) formData.append('client_timing_prev', previousTiming);

    // spec: voice-instant-phase-a-2026-11-23 (Task 0) — measure this request (stop → upload → server → result). Reads the
    // server's `Server-Timing` header when it sends one; never changes what is sent or what comes back.
    markVoice('upload-start');
    try {
        const response = await withProcessingDeadline(deadline => t.http.post<AiParseResponse>('/shramsafal/ai/voice-parse', formData, {
            signal: deadline.signal,
            onUploadProgress: progress => { deadline.onUploadProgress(progress); noteUploadProgress(progress); },
        }));
        finishVoiceTiming(response.headers, { recordingMs: options?.inputRawDurationMs });
        return response.data;
    } finally {
        endVoiceTiming();
    }
}

export async function parseTextLog(
    t: HttpTransport,
    text: string,
    context: object,
    farmId: string,
    options?: {
        plotId?: string;
        cropCycleId?: string;
        idempotencyKey?: string;
        inputSpeechDurationMs?: number;
        inputRawDurationMs?: number;
        segmentMetadataJson?: string;
        requestPayloadHash?: string;
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
        // text-only callers don't truly have a recordedAt but the
        // contract is kept uniform so a future caller that types in
        // an answer to a clarification can still anchor downstream
        // temporal cues to the original voice moment.
        recordedAtUtc?: string;
    },
): Promise<AiParseResponse> {
    const response = await withProcessingDeadline(deadline => t.http.post<AiParseResponse>('/shramsafal/ai/voice-parse', {
        farmId,
        plotId: options?.plotId,
        cropCycleId: options?.cropCycleId,
        textTranscript: text,
        idempotencyKey: options?.idempotencyKey,
        contextJson: JSON.stringify(context),
        inputSpeechDurationMs: options?.inputSpeechDurationMs,
        inputRawDurationMs: options?.inputRawDurationMs,
        segmentMetadataJson: options?.segmentMetadataJson,
        requestPayloadHash: options?.requestPayloadHash,
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
        // JSON body field aligns with backend ParseVoiceInputRequest.RecordedAt.
        recordedAt: options?.recordedAtUtc,
    }, deadline));
    return response.data;
}

export async function extractReceipt(
    t: HttpTransport,
    image: Blob,
    mimeType: string,
    farmId: string,
    idempotencyKey?: string,
): Promise<Record<string, unknown>> {
    const payload = mimeType && image.type !== mimeType
        ? new Blob([image], { type: mimeType })
        : image;

    const formData = new FormData();
    formData.append('image', payload, 'receipt-image.jpg');
    formData.append('farmId', farmId);
    if (idempotencyKey) formData.append('idempotencyKey', idempotencyKey);

    const response = await t.http.post<Record<string, unknown>>('/shramsafal/ai/receipt-extract', formData);
    return response.data;
}

export async function extractPatti(
    t: HttpTransport,
    image: Blob,
    mimeType: string,
    cropName: string,
    farmId: string,
    idempotencyKey?: string,
): Promise<Record<string, unknown>> {
    const payload = mimeType && image.type !== mimeType
        ? new Blob([image], { type: mimeType })
        : image;

    const formData = new FormData();
    formData.append('image', payload, 'patti-image.jpg');
    formData.append('farmId', farmId);
    formData.append('cropName', cropName);
    if (idempotencyKey) formData.append('idempotencyKey', idempotencyKey);

    const response = await t.http.post<Record<string, unknown>>('/shramsafal/ai/patti-extract', formData);
    return response.data;
}

export async function createReceiptSession(
    t: HttpTransport,
    farmId: string,
    image: Blob,
    mimeType: string,
    idempotencyKey?: string,
): Promise<CreateExtractionSessionResponse> {
    const payload = mimeType && image.type !== mimeType
        ? new Blob([image], { type: mimeType })
        : image;
    const formData = new FormData();
    formData.append('image', payload, 'receipt-image.jpg');
    formData.append('farmId', farmId);
    if (idempotencyKey) formData.append('idempotencyKey', idempotencyKey);

    const response = await t.http.post<CreateExtractionSessionResponse>(
        '/shramsafal/ai/document-sessions/receipt',
        formData,
    );
    return response.data;
}

export async function createPattiSession(
    t: HttpTransport,
    farmId: string,
    cropName: string,
    image: Blob,
    mimeType: string,
    idempotencyKey?: string,
): Promise<CreateExtractionSessionResponse> {
    const payload = mimeType && image.type !== mimeType
        ? new Blob([image], { type: mimeType })
        : image;
    const formData = new FormData();
    formData.append('image', payload, 'patti-image.jpg');
    formData.append('farmId', farmId);
    formData.append('cropName', cropName);
    if (idempotencyKey) formData.append('idempotencyKey', idempotencyKey);

    const response = await t.http.post<CreateExtractionSessionResponse>(
        '/shramsafal/ai/document-sessions/patti',
        formData,
    );
    return response.data;
}

export async function getExtractionSession(
    t: HttpTransport,
    sessionId: string,
): Promise<GetExtractionSessionResponse> {
    const response = await t.http.get<GetExtractionSessionResponse>(
        `/shramsafal/ai/document-sessions/${encodeURIComponent(sessionId)}`,
    );
    return response.data;
}

export async function getAiJobStatus(t: HttpTransport, jobId: string): Promise<AiJobStatusResponse> {
    const response = await t.http.get<AiJobStatusResponse>(`/shramsafal/ai/jobs/${encodeURIComponent(jobId)}`);
    return response.data;
}

export async function getAiHealth(t: HttpTransport): Promise<AiHealthResponse> {
    const response = await t.http.get<AiHealthResponse>('/shramsafal/ai/health');
    return response.data;
}

export async function getAiProviderConfig(t: HttpTransport): Promise<AiProviderConfigResponse> {
    const response = await t.http.get<AiProviderConfigResponse>('/shramsafal/ai/config');
    return response.data;
}

export async function updateAiProviderConfig(
    t: HttpTransport,
    request: UpdateAiProviderConfigRequest,
): Promise<AiProviderConfigResponse> {
    const response = await t.http.put<AiProviderConfigResponse>('/shramsafal/ai/config', request);
    return response.data;
}

export async function getAiDashboard(t: HttpTransport): Promise<AiDashboardResponse> {
    const response = await t.http.get<AiDashboardResponse>('/shramsafal/ai/dashboard');
    return response.data;
}

// spec: data-principle-spine-2026-05-05/05.1
//
// Server-side Chain-of-Verification re-query. The browser used to call
// Gemini directly with a client-visible Gemini key; that path is now build-time
// blocked by vite.config.ts. This shim posts to the backend handler
// which holds the key server-side and runs the same scoring logic.
export async function coveReverify(
    t: HttpTransport,
    request: CoVeReverifyRequest,
): Promise<CoVeReverifyResponse> {
    const response = await t.http.post<CoVeReverifyResponse>(
        '/shramsafal/ai/cove-reverify',
        request,
    );
    return response.data;
}
