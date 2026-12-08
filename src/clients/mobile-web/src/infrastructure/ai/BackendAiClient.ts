import { VoiceInput, VoiceParseResult, VoiceParserPort } from '../../application/ports';
import { AgriLogResponse, CropProfile, FarmerProfile } from '../../types';
import { LogScope } from '../../domain/types/log.types';
import { agriSyncClient } from '../api/AgriSyncClient';
import { getAuthSession } from '../storage/AuthTokenStore';
import { getDatabase, type PendingAiJobContext, type VoiceClipCacheRecord, type VoiceClipStatus } from '../storage/DexieDatabase';
import { IdempotencyKeyFactory } from './IdempotencyKeyFactory';
import { annotateFieldConfidencesWithBuckets } from '../../domain/ai/contracts/FieldConfidence';
import { computeProcessingVoiceClipExpiry, purgeExpiredProcessingVoiceClips } from '../voice/VoiceClipRetention';
import { resolveApiBaseUrl } from '../api/transport';
import { OFFLINE_DAY_REFUSED_MESSAGE, OFFLINE_NOT_KEPT_MESSAGE, OFFLINE_SAVED_MESSAGE, offlineVoiceAddedFrom, offlineVoiceDay, offlineVoiceQueueAllowed } from './offlineVoiceQueue';
import { ONLINE_KEPT_MESSAGE, isRetryableParseFailure } from '../voice/keptForLater';
import { noteVoiceNotesChanged } from '../sync/waitingVoiceNotes';
import { noteVoiceJourney } from '../voice/voiceJourneySignal';
import { correctionParseContext } from './correctionParseContext';
import { isNothingHeardAnswer } from '../../core/domain/helpers/nothingHeardAnswer';
import { parseStreamConsumer } from './ParseStreamConsumer';
import type { ParseStreamEvent } from '../../domain/ai/contracts/ParseStreamEvent';
// spec: voice-diary-e2e-2026-05-17 (D.15) — internal pass-throughs to the
// dedicated voice-diary API client. Other call sites should import the
// `voiceDiaryApiClient` module directly; these methods exist so the
// AI-job-worker hook (D.16) can flow the archive call through the
// VoiceClipRetention extension without spreading a second API surface.
import {
    persistRetainedVoiceClip as persistRetainedVoiceClipApi,
    getVoiceDiaryByRange as getVoiceDiaryByRangeApi,
    getVoiceDiaryById as getVoiceDiaryByIdApi,
    type PersistVoiceClipRetainedRequest,
    type PersistVoiceClipRetainedResponse,
    type VoiceDiaryListItem,
    type VoiceDiaryByIdResult,
} from '../voiceDiary/voiceDiaryApiClient';
import {
    safeTrim,
    normalizeSuggestedAction,
    normalizeParsedLog,
    resolveFarmIdFromCache,
    base64ToBlob,
    resolveUserIdFromSession,
    estimateAudioDurationMs,
    buildVoiceSessionMetadataJson,
    onlyPlotId,
    noteKeptForLater,
    type VoiceUploadMaterial,
} from './BackendAiClient.helpers';

// Re-exported for the existing __tests__/safeTrim.test.ts import path.
export { safeTrim } from './BackendAiClient.helpers';

/** Lane AI-2 — `{ correctionOf }` while a correction is spoken, else nothing (the context is sent as before). */
const withCorrectionOf = (): { correctionOf?: Record<string, unknown> } => {
    const correctionOf = correctionParseContext();
    return correctionOf ? { correctionOf } : {};
};

export class BackendAiClient implements VoiceParserPort {
    async parseInput(
        input: VoiceInput,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string }
    ): Promise<VoiceParseResult> {
        try {
            if (input.type === 'audio' && (!input.data || input.data.length === 0)) {
                return {
                    success: false,
                    error: 'No audio data captured',
                };
            }

            const farmId = await resolveFarmIdFromCache();
            if (!farmId) {
                return {
                    success: false,
                    error: 'No farm context available for AI parsing.',
                };
            }

            const userId = resolveUserIdFromSession();
            const context = this.buildContext(scope, crops, profile, options);

            if (!navigator.onLine) {
                // Lane RF2 fix pass (review B004): words that are a correction of a saved entry are never kept as a
                // pending job (it would come back as a NEW log); the parse says nothing was kept. Both outcomes are
                // stable codes the screen shows in his language (`recorderWords.readableError`).
                if (!offlineVoiceQueueAllowed()) {
                    return { success: false, error: OFFLINE_NOT_KEPT_MESSAGE };
                }
                // Lane OF fix pass 1 (H1, L4): a chosen day that cannot be used keeps nothing, and says so.
                const chosen = offlineVoiceDay();
                if (!chosen.ok) {
                    return { success: false, error: OFFLINE_DAY_REFUSED_MESSAGE };
                }
                const kept = await this.enqueueOfflineVoiceJob(input, farmId, userId, context, scope, chosen.day);
                // 'kept' only here: his words or recording are now written on this phone (a failed write says nothing).
                noteKeptForLater(input.type, kept?.durationMs);
                return {
                    success: false,
                    error: OFFLINE_SAVED_MESSAGE,
                };
            }

            let apiResult: Awaited<ReturnType<typeof agriSyncClient.parseVoiceLog>>;
            try {
                apiResult = input.type === 'audio'
                    ? await this.submitVoiceAudioInput(input, farmId, userId, context, scope)
                    : await this.submitVoiceTextInput(input, farmId, userId, context, scope);
            } catch (error) {
                // spec voice-instant-phase-a-2026-11-23 (P4): a server/line failure keeps his words exactly as the
                // offline path does - same two gates, same day rule (a correction of a saved entry is never kept as
                // a new log; planVoice closes the gate for the plan mic).
                if (this.wouldKeepAfterFailure(error)) {
                    try {
                        const chosen = offlineVoiceDay();
                        if (chosen.ok) {
                            await this.enqueueOfflineVoiceJob(input, farmId, userId, context, scope, chosen.day);
                            // A recording said 'kept' when its clip row was written; typed words are written only now.
                            if (input.type === 'text') noteKeptForLater('text');
                            return { success: false, error: ONLINE_KEPT_MESSAGE };
                        }
                    } catch {
                        // Could not keep it either: the original error is shown as today; the clip must not stay 'parsing'.
                        if (input.type === 'audio') await this.markClipFailed(input, farmId, userId, scope, error);
                    }
                }
                throw error;
            }

            // spec: plr-d10-ai-s6 (D10, doctrine P4) — a confidence only when the server stated a real number. Absent (the
            // server no longer sends a 0.75 default) stays absent: never 0, never a default. Every reader takes undefined.
            const statedConfidence: unknown = apiResult.confidence;
            const confidenceNumber = typeof statedConfidence === 'number' ? statedConfidence
                : typeof statedConfidence === 'string' && statedConfidence.trim() !== '' ? Number(statedConfidence) : Number.NaN;
            const confidenceScore = Number.isFinite(confidenceNumber) ? confidenceNumber : undefined;
            const fieldConfidences = annotateFieldConfidencesWithBuckets(apiResult.fieldConfidences ?? {});
            const lowConfidenceFields = Object.entries(fieldConfidences)
                .filter(([, confidence]) => {
                    const level = confidence?.level;
                    return typeof level === 'string' && level.toLowerCase() === 'low';
                })
                .map(([field]) => field);
            const suggestedAction = normalizeSuggestedAction(apiResult.suggestedAction);

            // THE ONE READING of a raw `parsedLog` payload into the strict
            // `AgriLogResponse` shape the rest of the app consumes — extracted
            // to `BackendAiClient.helpers.ts` (`normalizeParsedLog`) so the
            // offline-drafts reviewing surface (`PendingAiResultsReader.ts`)
            // normalizes a drained job's stored payload through this SAME
            // function instead of a second, drift-prone copy of this logic.
            const parsedLog: AgriLogResponse = normalizeParsedLog(apiResult.parsedLog);
            const inferredTranscript = typeof parsedLog?.fullTranscript === 'string'
                ? parsedLog.fullTranscript
                : (input.type === 'text' ? input.content : undefined);

            return {
                success: true,
                data: parsedLog,
                confidenceAssessment: {
                    fieldConfidences,
                    suggestedAction,
                    ...(confidenceScore !== undefined && { averageScore: confidenceScore }),
                    hasLowConfidenceFields: lowConfidenceFields.length > 0,
                    lowConfidenceFields,
                },
                // spec: plr-d10-ai-s6 (D13) — the server's suggestion word AS SENT; the save gate reads it through
                // readVoiceSuggestedAction (absent or unknown = no opinion = saved at once, as before).
                ...(typeof apiResult.suggestedAction === 'string' && { serverSuggestedAction: apiResult.suggestedAction }),
                provenance: {
                    source: 'ai',
                    model: apiResult.modelUsed,
                    // DATA_PRINCIPLE_SPINE sub-phase 01.6 — spine-honest alias.
                    // Kept alongside `model` for back-compat with pre-spine readers.
                    modelVersion: apiResult.modelUsed,
                    promptVersion: apiResult.promptVersion,
                    promptContentHash: apiResult.promptContentHash ?? undefined,
                    appVersion: apiResult.appVersion ?? undefined,
                    sourceAiJobId: apiResult.sourceAiJobId ?? undefined,
                    rawInputRef: apiResult.rawInputRef ?? null,
                    providerUsed: apiResult.providerUsed,
                    fallbackUsed: apiResult.fallbackUsed,
                    timestamp: new Date().toISOString(),
                    processingTimeMs: apiResult.latencyMs,
                    ...(confidenceScore !== undefined && { confidenceScore }),
                    validation: {
                        stage: 'infrastructure_parser',
                        outcome: (apiResult.validationOutcome || '').toLowerCase().includes('fail') ? 'fail' : 'pass',
                    },
                    rawTranscript: inferredTranscript,
                },
                rawTranscript: inferredTranscript,
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error && error.message
                    ? error.message
                    : 'Failed to parse voice input.',
            };
        }
    }

    /**
     * VOICE_LATENCY_PIPELINE_V2 Phase 3 — streaming parse path.
     *
     * Calls `POST /shramsafal/ai/parse-voice-stream` and yields typed
     * events as they arrive. Honors the silent-fallback contract
     * (handoff §100-110, plan §7 acceptance criterion 7): on any error
     * before the first event arrives — offline, non-2xx, missing farm,
     * non-text/event-stream response, network throw — transparently
     * delegates to the non-streaming `parseInput` path and synthesizes
     * a single terminal `complete` (or `error`) event so the consumer
     * sees a unified contract regardless of which path executed.
     *
     * Audio inputs always silent-fallback today: the streaming endpoint
     * accepts only `transcript`. STT-then-stream is a future phase.
     */
    parseInputStream(
        input: VoiceInput,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string; scenarioId?: string },
    ): AsyncIterable<ParseStreamEvent> {
        return this.streamOrFallback(input, scope, crops, profile, options);
    }

    private async *streamOrFallback(
        input: VoiceInput,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string; scenarioId?: string },
    ): AsyncIterable<ParseStreamEvent> {
        const fallback = (): AsyncIterable<ParseStreamEvent> =>
            this.fallbackToBatch(input, scope, crops, profile, options);

        if (input.type !== 'text' || !navigator.onLine) {
            yield* fallback();
            return;
        }

        const transcript = safeTrim(input.content, 'input.content');
        if (!transcript) {
            yield* fallback();
            return;
        }

        // voice-live-captions-banner-2026-06-10 — prod backend SHA 016374f1
        // made /shramsafal/ai/parse-voice-stream establish a tenant scope from
        // a `farmId` field on the request body (matching the batch
        // /ai/voice-parse contract). Resolve it the same way the batch path
        // does (SessionStore → me-context → pull cache → dayLedgers). Without a
        // resolvable farm there's no tenant to scope to, so degrade to the
        // batch path (which surfaces the same "No farm context" error rather
        // than a confusing 500 from the stream).
        const farmId = await resolveFarmIdFromCache();
        if (!farmId) {
            yield* fallback();
            return;
        }

        let response: Response;
        try {
            // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
            // text inputs typically have no MediaRecorder moment, but
            // useVoiceRecorder.processInput may forward a transcript
            // produced by an upstream STT step where the original
            // audio's recordedAtUtc IS known. We tunnel it through
            // VoiceInput via a runtime cast so the streaming POST can
            // include it on the JSON body without breaking the
            // VoiceInput compile-time union (text variant has no
            // recordedAtUtc declared today; adding one would force a
            // shape diff across every text-only callsite).
            const recordedAtUtc = (input as { recordedAtUtc?: string }).recordedAtUtc;
            response = await this.fetchParseVoiceStream(transcript, scope, crops, profile, {
                ...options,
                recordedAtUtc,
                farmId,
            });
        } catch {
            yield* fallback();
            return;
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!response.ok || !contentType.toLowerCase().includes('text/event-stream') || !response.body) {
            // Drain and discard so the connection releases promptly.
            await response.body?.cancel().catch(() => undefined);
            yield* fallback();
            return;
        }

        // voice-sarvam-live-captions-2026-06-11 — bulletproof fallback.
        // The streaming parse-voice-stream call is only a "success" when it
        // delivers a terminal `complete` event carrying a payload. ANY other
        // terminus — a terminal `error` event, a stream that breaks mid-flight,
        // or a stream that simply ends without ever emitting `complete` (no
        // terminal event) — means NO log would be created on this path. In
        // every such case we MUST fall back to the proven batch /voice-parse
        // path so a log is always created. We buffer the streamed events and
        // only flush them to the consumer once we have seen the terminal
        // `complete`; if the stream terminates any other way, we discard the
        // partial events and yield the batch fallback instead. This keeps the
        // founder rule "voice can NEVER break" — a streaming failure can never
        // leave the user with no log.
        const buffered: ParseStreamEvent[] = [];
        let sawComplete = false;
        try {
            for await (const event of parseStreamConsumer(response)) {
                buffered.push(event);
                if (event.type === 'complete') {
                    sawComplete = true;
                }
            }
        } catch {
            // Stream broke mid-flight (network drop, malformed framing, etc).
            // Treat exactly like "no terminal complete" → batch fallback below.
        }

        if (sawComplete) {
            // Happy path: flush the streamed events (text chunks +
            // field_complete arrivals + the terminal complete) to the
            // consumer so the wizard still sees live field arrivals.
            // spec: plr-d10 (lane L6b fix) — the terminal payload is read through the SAME
            // `normalizeParsedLog` as the batch path, so a drifted field name is read one way.
            yield* buffered.map(event => (event.type === 'complete' && event.payload
                ? { ...event, payload: normalizeParsedLog(event.payload) }
                : event));
            return;
        }

        // No terminal `complete` — terminal error, mid-flight break, or a
        // stream that ended without completing. Discard the partial events
        // (a half-arrived stream is unusable for committing a draft) and run
        // the guaranteed batch fallback so a log is always created.
        yield* fallback();
    }

    private async fetchParseVoiceStream(
        transcript: string,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string; scenarioId?: string; recordedAtUtc?: string; farmId?: string },
    ): Promise<Response> {
        const baseUrl = resolveApiBaseUrl();
        const session = getAuthSession();
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
        };
        if (session?.accessToken) {
            headers.Authorization = `Bearer ${session.accessToken}`;
        }

        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix — JSON
        // body field `recordedAt` aligns with the backend
        // ParseVoiceStreamRequest.RecordedAt property. When omitted
        // the structurer prompt falls back to "unknown" per contract.
        // voice-live-captions-banner-2026-06-10 — `farmId` lets the endpoint
        // establish the caller's tenant scope (prod SHA 016374f1) so the
        // stream no longer 500s on the DB read.
        const body = JSON.stringify({
            transcript,
            farmId: options?.farmId,
            context: this.buildContext(scope, crops, profile, options),
            scenarioId: options?.scenarioId,
            recordedAt: options?.recordedAtUtc,
        });

        return fetch(`${baseUrl}/shramsafal/ai/parse-voice-stream`, {
            method: 'POST',
            headers,
            body,
        });
    }

    private async *fallbackToBatch(
        input: VoiceInput,
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string },
    ): AsyncIterable<ParseStreamEvent> {
        const result = await this.parseInput(input, scope, crops, profile, options);
        if (result.success && result.data) {
            yield {
                type: 'complete',
                payload: result.data,
                promptVersion: result.provenance?.promptVersion,
                modelMs: result.provenance?.processingTimeMs,
            };
            return;
        }
        yield {
            type: 'error',
            error: result.error ?? 'Voice parse failed.',
        };
    }

    private async submitVoiceAudioInput(
        input: Extract<VoiceInput, { type: 'audio' }>,
        farmId: string,
        userId: string,
        parseContext: object,
        scope: LogScope,
    ) {
        const material = await this.resolveVoiceUploadMaterial(input, farmId, userId);
        await this.persistProcessingVoiceClip(material, farmId, scope, 'parsing');
        // spec voice-flow-v2-2026-11-23 — the v2 step list's "आवाज जतन केला": the clip row is now on this phone. Display only.
        try { noteVoiceJourney({ kind: 'kept', input: 'audio', durationMs: material.inputRawDurationMs ?? material.inputSpeechDurationMs }); } catch { /* display only */ }

        try {
            const result = await agriSyncClient.parseVoiceLog(
                material.audioBlob,
                material.mimeType,
                parseContext,
                farmId,
                {
                    plotId: onlyPlotId(scope),
                    cropCycleId: undefined,
                    idempotencyKey: material.idempotencyKey,
                    requestPayloadHash: material.requestPayloadHash,
                    inputSpeechDurationMs: material.inputSpeechDurationMs,
                    inputRawDurationMs: material.inputRawDurationMs,
                    segmentMetadataJson: material.segmentMetadataJson,
                    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder
                    // fix (Option B): forward to the multipart
                    // `recorded_at` form field so the structurer prompt
                    // anchors temporal cues to the recording moment.
                    recordedAtUtc: material.recordedAtUtc,
                },
            );
            // spec plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — "nothing could be heard" comes as a
            // successful answer. Its clip is never written "parsed": the app may be killed before the screen reacts.
            await this.persistProcessingVoiceClip(material, farmId, scope, isNothingHeardAnswer(result.parsedLog) ? 'recorded' : 'parsed');
            return result;
        } catch (error) {
            // The note is about to be kept as a pending job (`parseInput`): no 'failed' window without a job.
            if (this.wouldKeepAfterFailure(error)) throw error;
            await this.persistProcessingVoiceClip(
                material,
                farmId,
                scope,
                'failed',
                undefined,
                error instanceof Error ? error.message : 'Voice parse failed.',
            );
            throw error;
        }
    }

    /** Retryable server/line failure AND both offline-keep gates open (same rule as the offline path). */
    private wouldKeepAfterFailure(error: unknown): boolean {
        try {
            return isRetryableParseFailure(error) && offlineVoiceQueueAllowed() && offlineVoiceDay().ok;
        } catch {
            return false;
        }
    }

    private async markClipFailed(
        input: Extract<VoiceInput, { type: 'audio' }>,
        farmId: string,
        userId: string,
        scope: LogScope,
        error: unknown,
    ): Promise<void> {
        try {
            const material = await this.resolveVoiceUploadMaterial(input, farmId, userId);
            await this.persistProcessingVoiceClip(material, farmId, scope, 'failed', undefined,
                error instanceof Error ? error.message : 'Voice parse failed.');
        } catch { /* nothing more can be written */ }
    }

    private async submitVoiceTextInput(
        input: Extract<VoiceInput, { type: 'text' }>,
        farmId: string,
        userId: string,
        parseContext: object,
        scope: LogScope,
    ) {
        const transcript = safeTrim(input.content, 'input.content');
        // No 'kept' here: typed words are not written anywhere on this phone before they are sent.
        // Lane AI-2 — the same words typed as a change to two different entries are two different requests: the
        // server returns a stored answer for a repeated key, so the entry being corrected is part of the hash.
        const correctionOf = (parseContext as { correctionOf?: unknown }).correctionOf;
        const requestPayloadHash = input.requestPayloadHash
            ?? await IdempotencyKeyFactory.hashString(correctionOf ? `${transcript}\u0000correctionOf:${JSON.stringify(correctionOf)}` : transcript);

        const keyMaterial = input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey, deterministicSeed: '' }
            : await IdempotencyKeyFactory.buildOperationKey({
                userId,
                farmId,
                operation: 'text',
                contentHash: requestPayloadHash,
            });

        return agriSyncClient.parseTextLog(
            transcript,
            parseContext,
            farmId,
            {
                plotId: onlyPlotId(scope),
                cropCycleId: undefined,
                idempotencyKey: keyMaterial.idempotencyKey,
                requestPayloadHash,
                // G34 — a spoken note re-sent as text keeps its recording's length; typed words carry none.
                inputRawDurationMs: input.inputRawDurationMs,
            },
        );
    }

    private async resolveVoiceUploadMaterial(
        input: Extract<VoiceInput, { type: 'audio' }>,
        farmId: string,
        userId: string,
    ): Promise<VoiceUploadMaterial> {
        const audioBlob = base64ToBlob(input.data, input.mimeType);
        const payloadHash = input.requestPayloadHash
            ?? input.contentHash
            ?? await IdempotencyKeyFactory.hashBlob(audioBlob);

        const sessionId = safeTrim(input.sessionId, 'sessionId') || payloadHash.slice(0, 24);
        const segmentIndex = Number.isFinite(input.segmentIndex) ? (input.segmentIndex as number) : 0;
        const keyMaterial = input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey, deterministicSeed: '' }
            : await IdempotencyKeyFactory.buildVoiceKey({
                userId,
                farmId,
                sessionId,
                segmentIndex,
                contentHash: payloadHash,
            });

        // Decode only when the recorder gave NO duration (every recording now arrives with both).
        const durationKnown = input.inputRawDurationMs !== undefined || input.inputSpeechDurationMs !== undefined;
        const inferredDurationMs = durationKnown ? undefined : await estimateAudioDurationMs(audioBlob);
        const inputSpeechDurationMs = input.inputSpeechDurationMs ?? input.inputRawDurationMs ?? inferredDurationMs;
        const inputRawDurationMs = input.inputRawDurationMs ?? inputSpeechDurationMs;
        const segmentMetadataJson = input.segmentMetadataJson
            ?? buildVoiceSessionMetadataJson({
                sessionId,
                farmId,
                inputSpeechDurationMs,
                inputRawDurationMs,
            });

        return {
            audioBlob,
            mimeType: input.mimeType,
            idempotencyKey: keyMaterial.idempotencyKey,
            requestPayloadHash: payloadHash,
            inputSpeechDurationMs,
            inputRawDurationMs,
            segmentMetadataJson,
            // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix —
            // forward the recorder-supplied recordedAtUtc straight
            // through. Missing (legacy/orphan clip / pre-fix recorder)
            // → omitted by parseVoiceLog and server falls back to null.
            recordedAtUtc: input.recordedAtUtc,
        };
    }

    private async enqueueOfflineVoiceJob(
        input: VoiceInput,
        farmId: string,
        userId: string,
        parseContext: object,
        scope: LogScope,
        day?: string,
    ): Promise<{ durationMs?: number }> {
        const db = getDatabase();
        const nowIso = new Date().toISOString();
        const addedFrom = offlineVoiceAddedFrom();
        const baseContext: PendingAiJobContext = {
            farmId,
            userId,
            plotId: onlyPlotId(scope),
            cropCycleId: undefined,
            parseContext,
            // Lane OF (D-59 / D-60) — where and when he meant it, for the save once it is understood.
            scopeCropIds: [...scope.selectedCropIds],
            scopePlotIds: [...scope.selectedPlotIds],
            ...(day && { dateKey: day }),
            ...(addedFrom && { addedFrom }),
        };

        if (input.type === 'audio') {
            const material = await this.resolveVoiceUploadMaterial(input, farmId, userId);
            const pendingJobId = await db.pendingAiJobs.add({
                operationType: 'voice_parse',
                inputBlob: material.audioBlob,
                inputMimeType: material.mimeType,
                context: {
                    ...baseContext,
                    operation: 'voice',
                    idempotencyKey: material.idempotencyKey,
                    requestPayloadHash: material.requestPayloadHash,
                    inputSpeechDurationMs: material.inputSpeechDurationMs,
                    inputRawDurationMs: material.inputRawDurationMs,
                    segmentMetadataJson: material.segmentMetadataJson,
                    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder
                    // fix — persist the recordedAtUtc onto the offline
                    // queue context so when the worker drains the
                    // queue (possibly hours later when connectivity
                    // returns) the original recording instant flows to
                    // the server, not the queue-drain wall clock.
                    recordedAtUtc: material.recordedAtUtc,
                },
                status: 'pending',
                createdAt: nowIso,
                updatedAt: nowIso,
                retryCount: 0,
            });
            await this.persistProcessingVoiceClip(material, farmId, scope, 'queued', pendingJobId);
            noteVoiceNotesChanged(); // lane OF (D-59): the gear's number goes up at once
            return { durationMs: material.inputRawDurationMs ?? material.inputSpeechDurationMs };
        }

        const transcript = safeTrim(input.content, 'input.content');
        const requestPayloadHash = input.requestPayloadHash
            ?? await IdempotencyKeyFactory.hashString(transcript);
        const keyMaterial = input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey, deterministicSeed: '' }
            : await IdempotencyKeyFactory.buildOperationKey({
                userId,
                farmId,
                operation: 'text',
                contentHash: requestPayloadHash,
            });

        await db.pendingAiJobs.add({
            operationType: 'voice_parse',
            context: {
                ...baseContext,
                operation: 'text',
                textTranscript: transcript,
                idempotencyKey: keyMaterial.idempotencyKey,
                requestPayloadHash,
                ...(input.inputRawDurationMs !== undefined && { inputRawDurationMs: input.inputRawDurationMs }),
            },
            status: 'pending',
            createdAt: nowIso,
            updatedAt: nowIso,
            retryCount: 0,
        });
        noteVoiceNotesChanged(); // lane OF (D-59)
        return {};
    }

    private async persistProcessingVoiceClip(
        material: VoiceUploadMaterial,
        farmId: string,
        scope: LogScope,
        status: VoiceClipStatus,
        pendingAiJobId?: number,
        lastError?: string,
    ): Promise<void> {
        const db = getDatabase();
        const nowIso = new Date().toISOString();
        const existing = await db.voiceClips.get(material.idempotencyKey);
        // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix — prefer
        // the material.recordedAtUtc (from MediaRecorder.onstop) over
        // nowIso so the Dexie row's recordedAtUtc and the wire's
        // multipart `recorded_at` field stay in lockstep. Existing rows
        // win to keep idempotent re-persists stable.
        const recordedAtUtc = existing?.recordedAtUtc ?? material.recordedAtUtc ?? nowIso;

        const row: VoiceClipCacheRecord & { plotIds?: string[] } = {
            ...existing,
            id: material.idempotencyKey,
            farmId,
            // D-205: `plotIds` names every picked plot; `plotId` is the first of them. A plot page finds a clip by
            // either index (`usePlotClips`; Dexie v35 added the `plotIds` one).
            plotId: scope.selectedPlotIds[0],
            plotIds: scope.selectedPlotIds.length > 1 ? [...scope.selectedPlotIds] : undefined,
            cropCycleId: undefined,
            pendingAiJobId: pendingAiJobId ?? existing?.pendingAiJobId,
            recordedAtUtc,
            durationMs: material.inputSpeechDurationMs ?? material.inputRawDurationMs ?? existing?.durationMs,
            mimeType: material.mimeType,
            sizeBytes: material.audioBlob.size,
            localBlob: material.audioBlob,
            status,
            retentionPolicy: 'processing_30d',
            expiresAtUtc: existing?.expiresAtUtc ?? computeProcessingVoiceClipExpiry(recordedAtUtc),
            createdAt: existing?.createdAt ?? nowIso,
            updatedAt: nowIso,
            lastError,
        };
        await db.voiceClips.put(row);

        await purgeExpiredProcessingVoiceClips();
    }

    // -------------------------------------------------------------------
    // VOICE DIARY E2E — retained-tier surface (D.15)
    //
    // Thin pass-throughs to `voiceDiaryApiClient.ts`. The dedicated
    // client module is the public surface for VoiceDiaryPage + the
    // archive worker in `VoiceClipRetention.ts`; these methods exist
    // so AI-pipeline callers (sync, observability, future re-seal
    // cascades) can re-use the same client without reaching across
    // module boundaries. They DO NOT introduce new business rules;
    // the consent gate lives 100% on the backend in
    // PersistVoiceClipRetainedHandler.
    // -------------------------------------------------------------------

    async persistRetainedVoiceClip(
        request: PersistVoiceClipRetainedRequest,
    ): Promise<PersistVoiceClipRetainedResponse> {
        return persistRetainedVoiceClipApi(request);
    }

    async getVoiceDiaryByRange(fromDate: string, toDate: string): Promise<VoiceDiaryListItem[]> {
        return getVoiceDiaryByRangeApi(fromDate, toDate);
    }

    async getVoiceDiaryById(clipId: string): Promise<VoiceDiaryByIdResult | null> {
        return getVoiceDiaryByIdApi(clipId);
    }

    private buildContext(
        scope: LogScope,
        crops: CropProfile[],
        profile: FarmerProfile,
        options?: { focusCategory?: string },
    ) {
        const selectedCropIds = new Set(scope.selectedCropIds);
        const selectedPlotIds = new Set(scope.selectedPlotIds);

        const availableCrops = crops.map(crop => ({
            id: crop.id,
            name: crop.name,
            plots: crop.plots.map(plot => ({
                id: plot.id,
                name: plot.name,
                infrastructure: {
                    irrigationMethod: plot.infrastructure?.irrigationMethod ?? null,
                    linkedMotorId: plot.infrastructure?.linkedMotorId ?? null,
                    dripDetails: {
                        flowRatePerHour: plot.infrastructure?.dripDetails?.flowRatePerHour ?? null,
                    },
                },
                irrigationPlan: {
                    durationMinutes: plot.irrigationPlan?.durationMinutes ?? null,
                },
            })),
        }));

        const selection = crops
            .filter(crop => selectedCropIds.has(crop.id))
            .map(crop => ({
                cropId: crop.id,
                cropName: crop.name,
                selectedPlotIds: crop.plots.filter(plot => selectedPlotIds.has(plot.id)).map(plot => plot.id),
                selectedPlotNames: crop.plots.filter(plot => selectedPlotIds.has(plot.id)).map(plot => plot.name),
            }));

        return {
            availableCrops,
            profile: {
                motors: profile.motors.map(motor => ({
                    id: motor.id,
                    name: motor.name,
                    hp: motor.hp,
                    linkedWaterSourceId: motor.linkedWaterSourceId,
                })),
                waterResources: profile.waterResources.map(resource => ({
                    id: resource.id,
                    name: resource.name,
                })),
                machineries: (profile.machineries || []).map(machine => ({
                    name: machine.name,
                    type: machine.type,
                    capacity: machine.capacity ? `${machine.capacity}` : null,
                })),
                ledgerDefaults: null,
            },
            farmContext: { selection },
            focusCategory: options?.focusCategory ?? null,
            vocabDb: null,
            // Lane AI-2 — only while a "बदला" correction is spoken: the entry it changes (absent otherwise).
            ...withCorrectionOf(),
        };
    }
}
