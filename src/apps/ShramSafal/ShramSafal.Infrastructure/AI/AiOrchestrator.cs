using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Storage;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Storage;

namespace ShramSafal.Infrastructure.AI;

internal sealed class AiOrchestrator(
    IEnumerable<IAiProvider> providers,
    IEnumerable<ITranscriberProvider> transcribers,
    IAiJobRepository aiJobRepository,
    AiCircuitBreakerRegistry breakerRegistry,
    AiFailureClassifier failureClassifier,
    AiAttemptCostEstimator attemptCostEstimator,
    IAiPromptBuilder promptBuilder,
    IRawBlobStore blobStore,
    IShramSafalRepository shramSafalRepository,
    ILogger<AiOrchestrator> logger,
    // 28 Nov 2026 (founder's sorting-model decision) — who sorts the transcript and who sorts it if that one fails
    // (Ai:Structurer). Optional and last, so a caller that does not name it (every test written before this) keeps the
    // old behaviour: the database row decides and there is no text-only backup.
    IOptions<VoiceStructurerOptions>? structurerOptions = null,
    // spec: plr-d10 (register G31 / G67) — whether "text" may be WRITTEN (Provenance:WriteTypedTextSource). Absent or off: not.
    IOptions<ProvenanceWriteOptions>? provenanceWrites = null,
    // 7 Dec 2026 (founder: OpenAI in the pilot) — who reads a photo (Ai:Documents), and whether this person accepted a
    // notice that names OpenAI. Absent: photos are read as before and nothing is ever sent to OpenAI.
    IOptions<DocumentReaderOptions>? documentOptions = null,
    IOpenAiNoticeGate? openAiNotice = null) : IAiOrchestrator
{
    private const int MinProviderAttempts = 1;
    private const int MaxProviderAttempts = 5;
    private const int RetryBaseDelayMs = 200;
    private const int RetryMaxDelayMs = 2000;

    // voice-rawblob-resilient-2026-06-10 — diagnostic-only bucket label for the
    // non-fatal raw-blob-store ERROR log. Mirrors RawBlobStoreOptions.BucketName's
    // default and the configured prod bucket; used solely so the swallowed PUT
    // failure is alertable by bucket. Kept as a const (not an injected option) so
    // the non-fatal hotfix does NOT change the orchestrator's constructor surface
    // (positional primary ctor — adding a param would break direct test
    // instantiation, owned by test-writer).
    private const string ColdTierBucketLabel = "agrisync-raw-ap-south-1";

    private readonly Dictionary<AiProviderType, IAiProvider> _providers = providers
        .GroupBy(x => x.ProviderType)
        .ToDictionary(x => x.Key, x => x.First());

    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.4 — single-role
    // transcriber port lookup. Registered alongside the legacy multi-role
    // IAiProvider so SarvamStreamingSttClient (currently the only impl)
    // is resolvable by provider type for the 2-stage pipeline.
    private readonly Dictionary<AiProviderType, ITranscriberProvider> _transcribers = transcribers
        .GroupBy(x => x.ProviderType)
        .ToDictionary(x => x.Key, x => x.First());

    public Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ParseVoiceWithFallbackAsync(
        Guid userId,
        Guid farmId,
        Stream audioStream,
        string mimeType,
        string systemPrompt,
        string idempotencyKey,
        string languageHint = "mr-IN",
        int? inputSpeechDurationMs = null,
        int? inputRawDurationMs = null,
        string? segmentMetadataJson = null,
        string? requestPayloadHash = null,
        string clientAppVersion = "unknown",
        CancellationToken ct = default) =>
        RunVoiceParseAsync(
            userId,
            farmId,
            audioStream,
            mimeType,
            systemPrompt,
            idempotencyKey,
            languageHint,
            inputSpeechDurationMs,
            inputRawDurationMs,
            segmentMetadataJson,
            requestPayloadHash,
            clientAppVersion,
            fallbackProviderOnly: false,
            ct);

    /// <param name="fallbackProviderOnly">
    /// PLR lane V-1 fix pass (B005) — the two-stage path already ran the primary provider's speech-to-text on this
    /// recording (every piece billed); handing over to the full legacy path would run it AGAIN. With this set, only
    /// the fallback provider is tried.
    /// </param>
    private async Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> RunVoiceParseAsync(
        Guid userId,
        Guid farmId,
        Stream audioStream,
        string mimeType,
        string systemPrompt,
        string idempotencyKey,
        string languageHint,
        int? inputSpeechDurationMs,
        int? inputRawDurationMs,
        string? segmentMetadataJson,
        string? requestPayloadHash,
        string clientAppVersion,
        bool fallbackProviderOnly,
        CancellationToken ct,
        // The sorting prompt with no farm details, for OpenAI. Null (a caller that only has a finished prompt) = OpenAI is
        // not used.
        string? wordsOnlyPrompt = null)
    {
        var key = string.IsNullOrWhiteSpace(idempotencyKey) ? Guid.NewGuid().ToString("N") : idempotencyKey.Trim();
        var existing = await aiJobRepository.GetByIdempotencyKeyAsync(key, ct);

        // DATA_PRINCIPLE_SPINE sub-phase 01.4 — surface the assembled prompt's
        // content hash on every canonical result so handlers can stamp
        // downstream Provenance on the manual-log / cost-entry created from
        // this parse without a second prompt-builder call. Lower-case 64-hex
        // per the registry's contract.
        var promptContentHash = promptBuilder.CurrentVoicePromptContentHash;

        if (TryReturnCachedVoiceResult(existing, out var cached, promptContentHash))
        {
            return cached;
        }

        var config = await aiJobRepository.GetProviderConfigAsync(ct);
        var payload = await ReadPayloadAsync(audioStream, ct);

        // R17 review item 8: no AI service hears or reads anything of a person with no privacy notice on record, and his
        // recording is not stored either (see AllowsAnyAiAsync). R18 S3.1: except a Play 1.0.17 phone (AllowsAnyAiForWordsAsync).
        var mayUseAi = await AllowsAnyAiForWordsAsync(userId, clientAppVersion, ct);

        // DATA_PRINCIPLE_SPINE 02-patch (cold-storage wiring) — persist raw
        // voice bytes to the cold tier BEFORE creating the AiJob so the
        // AiJob's RawInputRef is the real content-addressed SHA-256 (and not
        // null, which was the BLOCKER #1 surfaced by Codex cross-verification
        // on 2026-05-15). The ref-count entry in ssf.raw_blob_index is
        // upserted in the same logical step so a later sweep can see how
        // many AiJobs (and downstream DailyLogs / CostEntries) reference this
        // payload. The S3 PutAsync is idempotent on content, so a retry that
        // re-enters this method for the same audio bytes is a HEAD short-
        // circuit, not a double-write. The DB upsert is also idempotent:
        // first sighting inserts RefCount=1, repeat sighting increments.
        //
        // voice-rawblob-resilient-2026-06-10 — NON-FATAL: a cold-tier storage
        // failure no longer fails the farmer's voice log. On failure blobRef is
        // null → rawInputRef is null (a valid Phase-01 state) and we continue.
        var blobRef = mayUseAi ? await TryPersistRawBlobAsync(payload, mimeType, userId, ct) : null;

        // DATA_PRINCIPLE_SPINE sub-phase 01.4 — stamp the AiJob with real voice
        // provenance instead of the Manual("unknown") default.
        // PromptVersion carries the stable semver label "v1"; the 64-char
        // content hash lives in PromptContentHash for forensic identity
        // (Y.md §7 Option C). ModelVersion is stamped as "unknown" here and
        // replaced post-attempt via AiJob.UpdateProvenance (F3).
        //
        // W1.P2 T3 — ExtractorCodeSha: the git SHA of the extractor code is
        // not yet wired via SourceRevisionId (see TODO spec-1.7-step4).
        // Use the prompt content hash as the stable extractor identifier
        // for now — it changes whenever the prompt modules change and is
        // already the primary forensic identifier per DATA_PRINCIPLE_SPINE
        // Phase 01.  The AiPromptTemplateRegistry.CurrentVoicePromptContentHash
        // value is available here as promptContentHash.
        //
        // spec: plr-d10 (test app register G31 / G67; doctrine P8) — a parse of words he TYPED says so on the job itself (and
        // on its attempts, which copy it): it came as text and no recording's length came with it. A spoken note the phone
        // sends again as text carries its length and stays voice. Written only where Provenance:WriteTypedTextSource is on
        // (a server one version back cannot read it); off, exactly as before. Only speech or words reach this path.
        var typedWordsOnly = provenanceWrites?.Value.WriteTypedTextSource == true
            && mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase)
            && !(inputSpeechDurationMs > 0 || inputRawDurationMs > 0);
        var voiceProvenance = new Provenance(
            source: typedWordsOnly ? Source.Text : Source.Voice,
            modelVersion: "unknown",
            promptVersion: "v1", // Y.md §7 Option C — stable label; hash lives in PromptContentHash.
            promptContentHash: promptContentHash,
            appVersion: string.IsNullOrWhiteSpace(clientAppVersion) ? "unknown" : clientAppVersion,
            extractorCodeSha: promptContentHash);

        var job = existing ?? AiJob.Create(
            Guid.NewGuid(),
            key,
            AiOperationType.VoiceToStructuredLog,
            userId,
            farmId,
            inputContentHash: requestPayloadHash,
            rawInputRef: blobRef?.Sha256,
            inputSessionMetadataJson: segmentMetadataJson,
            provenance: voiceProvenance);

        job.SetInputDurations(inputSpeechDurationMs, inputRawDurationMs);
        job.SetInputSessionMetadataJson(segmentMetadataJson);
        if (mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
        {
            // spec: plr-d10 (pilot KPI sheet §4) — noted while it is certain, so a record made from this parse can later
            // be counted as typed and not as voice.
            job.RecordTypedInput();
        }

        if (existing is null)
        {
            await aiJobRepository.AddAsync(job, ct);
        }

        if (config.IsAiProcessingDisabled)
        {
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);

            return (
                new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "AI processing is currently disabled.",
                    PromptContentHash = promptContentHash
                },
                job.Id,
                config.GetProviderForOperation(AiOperationType.VoiceToStructuredLog),
                false);
        }

        if (!mayUseAi)
        {
            return await RefuseWithoutNoticeAsync(
                job, promptContentHash, config.GetProviderForOperation(AiOperationType.VoiceToStructuredLog), ct);
        }

        // 28 Nov 2026 — a TRANSCRIPT (typed text; nothing to hear) is sorted by the configured sorter and its text-only
        // backups, exactly like the second stage of the two-stage path. A RECORDING never goes through this choice: it
        // resolves through CanHandle, which Gemini and OpenAI answer false for voice, so audio cannot reach them from here.
        var isTranscriptInput = mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase);
        List<(IAiProvider? Provider, string Prompt)> order = [];
        if (isTranscriptInput)
        {
            var sorters = await SortingOrderAsync(userId, ResolveStructurerSelection(config), systemPrompt, wordsOnlyPrompt, ct);
            order.AddRange(sorters.Select(sorter => ((IAiProvider?)sorter.Provider, sorter.Prompt)));
        }
        else
        {
            var voicePrimary = ResolveProvider(config.GetProviderForOperation(AiOperationType.VoiceToStructuredLog), AiOperationType.VoiceToStructuredLog);
            order.Add((voicePrimary, systemPrompt));
            if (ResolveFallbackProvider(voicePrimary?.ProviderType, AiOperationType.VoiceToStructuredLog) is { } voiceFallback)
            {
                order.Add((voiceFallback, systemPrompt));
            }
        }

        if (order.Count == 0)
        {
            order.Add((null, systemPrompt)); // fails below as "No AI provider is configured."
        }

        if (fallbackProviderOnly && (!config.FallbackEnabled || order.Count < 2))
        {
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);
            return (
                new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "No fallback provider is available for this recording.",
                    PromptContentHash = promptContentHash
                },
                job.Id,
                order[0].Provider?.ProviderType ?? AiProviderType.Gemini,
                false);
        }

        var (execution, attemptsMade) = await TryInOrderAsync(
            job,
            order.Skip(fallbackProviderOnly ? 1 : 0).ToList(),
            payload,
            mimeType,
            languageHint,
            config,
            requestPayloadHash,
            requestWasWords: isTranscriptInput,
            isSorting: isTranscriptInput,
            ct);
        var fallbackUsed = fallbackProviderOnly || attemptsMade > 1;

        if (execution.IsSuccess)
        {
            // DATA_PRINCIPLE_SPINE sub-phase 01.4 — stamp the prompt content
            // hash on the canonical result returned to handlers.
            var resultWithHash = execution.Result with { PromptContentHash = promptContentHash };
            job.UpdateProvenance(execution.Result.ModelUsed ?? "unknown");
            if (fallbackUsed)
            {
                job.MarkFallbackSucceeded(resultWithHash.NormalizedJson ?? "{}", execution.Attempt!);
            }
            else
            {
                job.MarkSucceeded(resultWithHash.NormalizedJson ?? "{}", execution.Attempt!);
            }

            await aiJobRepository.SaveChangesAsync(ct);
            return (resultWithHash, job.Id, execution.ProviderUsed, fallbackUsed);
        }

        job.MarkFailed();
        await aiJobRepository.SaveChangesAsync(ct);
        return (execution.Result with { PromptContentHash = promptContentHash }, job.Id, execution.ProviderUsed, fallbackUsed);
    }

    /// <summary>
    /// Asks each in turn until one answers. The next is asked only when fallbacks are on and the failure is one another
    /// provider could do better with. <paramref name="order"/> must not be empty.
    /// </summary>
    private async Task<(VoiceAttemptExecution Execution, int AttemptsMade)> TryInOrderAsync(
        AiJob job,
        IReadOnlyList<(IAiProvider? Provider, string Prompt)> order,
        byte[] payload,
        string mimeType,
        string languageHint,
        AiProviderConfig config,
        string? requestPayloadHash,
        bool requestWasWords,
        bool isSorting,
        CancellationToken ct)
    {
        VoiceAttemptExecution? execution = null;
        var made = 0;
        foreach (var (provider, prompt) in order)
        {
            if (execution is not null)
            {
                // PLR lane V-1 fix pass (B005): a long recording's failure is not handed to a fallback that cannot
                // answer it either (AiErrorMarkers.NoFallback).
                if (!config.FallbackEnabled ||
                    provider is null ||
                    !failureClassifier.IsFallbackEligible(execution.FailureClass) ||
                    AiErrorMarkers.Has(execution.Result.Error, AiErrorMarkers.NoFallback))
                {
                    break;
                }

                // Round 12 (the 1,549-log test: 1,700 of 2,267 calls fell to the backup with no warning) - when the
                // SORTER falls back, ONE warning line with both providers and the reason, and a count for /ai/health.
                if (isSorting)
                {
                    var reason = SortingFallbackMonitor.Record(
                        execution.ProviderUsed.ToString(), provider.ProviderType.ToString(), execution.Result.Error);
                    logger.LogWarning(
                        "[sorting-fallback] {Primary} -> {Backup} for job {JobId} (failureClass={FailureClass}): {Reason}",
                        execution.ProviderUsed,
                        provider.ProviderType,
                        job.Id,
                        execution.FailureClass,
                        reason);
                }
            }

            execution = await ExecuteVoiceAttemptWithRetriesAsync(
                job,
                provider,
                payload,
                mimeType,
                languageHint,
                prompt,
                config,
                requestPayloadHash,
                requestWasWords,
                ct);
            made++;
            if (execution.IsSuccess)
            {
                break;
            }
        }

        return (execution!, made);
    }

    // ── SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.4 ─────────────────
    // 2-stage voice pipeline (transcribe → structure). Resolves the
    // (transcriber, structurer) tuple from AiProviderConfig; falls back to
    // the legacy single-call multimodal path when (a) the tuple collapses
    // to one provider, (b) no transcriber is registered, or (c) the
    // transcriber step fails in a fallback-eligible way.
    //
    // Idempotency, AiJob persistence, blob upload, and Provenance stamping
    // mirror ParseVoiceWithFallbackAsync — this method exists ALONGSIDE the
    // legacy path, NOT as a replacement, per the Slice B brief.
    //
    // spec: voice-instant-phase-a-2026-11-23 (Task 0) — every result this method returns carries the time each server
    // stage took (VoiceParseCanonicalResult.StageTimings): the raw-audio write, speech-to-text, sorting and the whole
    // call. The stopwatches live in a VoiceStageClock the core method fills in as it goes.
    public async Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ParseVoiceTwoStageAsync(
        Guid userId,
        Guid farmId,
        Stream audioStream,
        string mimeType,
        VoiceParseContext promptContext,
        string idempotencyKey,
        string languageHint = "mr-IN",
        DateTime? capturedAtUtc = null,
        int? inputSpeechDurationMs = null,
        int? inputRawDurationMs = null,
        string? segmentMetadataJson = null,
        string? requestPayloadHash = null,
        string clientAppVersion = "unknown",
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(promptContext);

        var clock = new VoiceStageClock();
        var (result, jobId, providerUsed, fallbackUsed) = await ParseVoiceTwoStageCoreAsync(
            userId,
            farmId,
            audioStream,
            mimeType,
            promptContext,
            idempotencyKey,
            languageHint,
            capturedAtUtc,
            inputSpeechDurationMs,
            inputRawDurationMs,
            segmentMetadataJson,
            requestPayloadHash,
            clientAppVersion,
            clock,
            ct);

        return (result with { StageTimings = clock.Snapshot() }, jobId, providerUsed, fallbackUsed);
    }

    private async Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ParseVoiceTwoStageCoreAsync(
        Guid userId,
        Guid farmId,
        Stream audioStream,
        string mimeType,
        VoiceParseContext promptContext,
        string idempotencyKey,
        string languageHint,
        DateTime? capturedAtUtc,
        int? inputSpeechDurationMs,
        int? inputRawDurationMs,
        string? segmentMetadataJson,
        string? requestPayloadHash,
        string clientAppVersion,
        VoiceStageClock clock,
        CancellationToken ct)
    {
        var promptContextWithCapture = promptContext with { CapturedAtUtc = capturedAtUtc };
        var systemPrompt = promptBuilder.BuildVoiceParsingPrompt(promptContextWithCapture);
        var wordsOnlyPrompt = WordsOnlyPrompt(promptContextWithCapture);

        // Resolve provider tuple. If no ITranscriberProvider is registered for the requested transcriber, fall back
        // to the legacy single-call path so the AiJob still lands on the same idempotency row.
        //
        // spec: voice-instant-phase-a-2026-11-23 (S6) — the tuple does NOT collapse merely because the transcriber
        // and the structurer name the same provider. Sarvam / Sarvam is the pair every environment now runs, and it runs
        // the two-stage path (Saaras pieces, then ChunkedStructuring with the Sarvam provider on text/plain). Before,
        // equal values collapsed the call to the one-call path, so an environment whose row said Gemini / Gemini ran
        // different code from one that said Sarvam / Gemini. Typed text (no audio) also goes straight to the one-call
        // path: there is nothing to transcribe, and sending text to speech-to-text only made it fail first.
        var config = await aiJobRepository.GetProviderConfigAsync(ct);
        var transcriberType = ParseProviderTypeOrDefault(config.TranscriberProvider, AiProviderType.Gemini);
        // 28 Nov 2026 — Ai:Structurer:Provider wins over the database row; the row decides when the setting is empty.
        var selection = ResolveStructurerSelection(config);
        var structurerType = selection.Provider;

        if (!_transcribers.TryGetValue(transcriberType, out var transcriber) ||
            mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
        {
            // No transcriber port is wired (or the input is already text) — delegate to the one-call path.
            return await RunVoiceParseAsync(
                userId,
                farmId,
                audioStream,
                mimeType,
                systemPrompt,
                idempotencyKey,
                languageHint,
                inputSpeechDurationMs,
                inputRawDurationMs,
                segmentMetadataJson,
                requestPayloadHash,
                clientAppVersion,
                fallbackProviderOnly: false,
                ct,
                wordsOnlyPrompt);
        }

        clock.Path = VoiceStageTimings.TwoStagePath;

        // spec: voice-instant-phase-a-2026-11-23 (S6) — a failed two-stage call is handed to the one-call path only when
        // that path can give the recording to ANOTHER provider that takes voice. Where none can (today none can: Gemini
        // answers CanHandle(voice) = false), the one-call path would only run the same Sarvam call again, billed again,
        // and fail the same way. Then the job is marked failed with the recording and any transcript already stored on it,
        // and the failure is flagged Retryable so the endpoint answers 503 and the phone sends it again later.
        var voicePrimary = ResolveProvider(
            config.GetProviderForOperation(AiOperationType.VoiceToStructuredLog),
            AiOperationType.VoiceToStructuredLog);
        var anotherProviderCanTakeVoice = ResolveFallbackProvider(
            voicePrimary?.ProviderType,
            AiOperationType.VoiceToStructuredLog) is not null;

        var key = string.IsNullOrWhiteSpace(idempotencyKey) ? Guid.NewGuid().ToString("N") : idempotencyKey.Trim();
        var existing = await aiJobRepository.GetByIdempotencyKeyAsync(key, ct);
        var promptContentHash = promptBuilder.CurrentVoicePromptContentHash;

        if (TryReturnCachedVoiceResult(existing, out var cached, promptContentHash))
        {
            clock.Path = VoiceStageTimings.CachedPath;
            return cached;
        }

        var payload = await ReadPayloadAsync(audioStream, ct);

        // Mirror ParseVoiceWithFallbackAsync's cold-tier wiring (sub-phase
        // 02-patch) so the AiJob's RawInputRef is a real content-addressed
        // SHA-256 and ref counts on raw_blob_index stay consistent.
        //
        // voice-rawblob-resilient-2026-06-10 — NON-FATAL (see helper): a
        // cold-tier storage failure leaves blobRef null → rawInputRef null,
        // and the two-stage parse still proceeds.
        //
        // spec: voice-instant-phase-a-2026-11-23 (Task 4 / S4) — the raw-audio PUT and speech-to-text no longer wait for
        // each other: both start now and both are awaited together, so the farmer waits for the slower of the two, not
        // for their sum. What stays exactly as it was:
        //   - a failed PUT is non-fatal and leaves RawInputRef null (the phone still holds the audio); the PUT's own
        //     error log, its failure class and its bucket label are the same lines as before;
        //   - the token cancels BOTH calls, and a speech-to-text failure does not cancel the PUT (the point of this
        //     lane is that the audio is never lost);
        //   - the AiJob row is created only after BOTH finished, as before it was created after the PUT.
        // The PUT's database bookkeeping (UpsertRawBlobIndexAsync) is NOT in the parallel part: speech-to-text reads and
        // writes its transcript cache through the request's one DbContext, and two operations on a DbContext at the
        // same moment throw. So the bookkeeping runs on its own, right after both calls are done.
        // A switched-off AI processing starts no speech-to-text at all (nothing to pay for), only the PUT, as before.
        // R17 review item 8: a person with no privacy notice on record - Sarvam does not hear the recording and it is not
        // stored (see AllowsAnyAiAsync). R18 S3.1: except a Play 1.0.17 phone (AllowsAnyAiForWordsAsync).
        var mayUseAi = await AllowsAnyAiForWordsAsync(userId, clientAppVersion, ct);
        var transcribeMode = string.IsNullOrWhiteSpace(config.TranscriberMode) ? "codemix" : config.TranscriberMode!;
        var putTask = mayUseAi ? TimedPutRawBlobAsync(payload, mimeType, clock, ct) : Task.FromResult<RawBlobRef?>(null);
        var sttTask = config.IsAiProcessingDisabled || !mayUseAi
            ? null
            : TimedTranscribeAsync(transcriber, payload, mimeType, languageHint, transcribeMode, clock, ct);
        Task[] running = sttTask is null ? [putTask] : [putTask, sttTask];
        await Task.WhenAll(running);

        var blobRef = await putTask;
        if (blobRef is not null)
        {
            blobRef = await TryIndexRawBlobAsync(blobRef, userId, ct);
        }

        // W1.P2 T3 — ExtractorCodeSha stamped with promptContentHash (same
        // rationale as the one-stage path above: SourceRevisionId not yet wired).
        var voiceProvenance = new Provenance(
            source: Source.Voice,
            modelVersion: "unknown",
            promptVersion: "v1",
            promptContentHash: promptContentHash,
            appVersion: string.IsNullOrWhiteSpace(clientAppVersion) ? "unknown" : clientAppVersion,
            extractorCodeSha: promptContentHash);

        var job = existing ?? AiJob.Create(
            Guid.NewGuid(),
            key,
            AiOperationType.VoiceToStructuredLog,
            userId,
            farmId,
            inputContentHash: requestPayloadHash,
            rawInputRef: blobRef?.Sha256,
            inputSessionMetadataJson: segmentMetadataJson,
            provenance: voiceProvenance);

        job.SetInputDurations(inputSpeechDurationMs, inputRawDurationMs);
        job.SetInputSessionMetadataJson(segmentMetadataJson);

        if (existing is null)
        {
            await aiJobRepository.AddAsync(job, ct);
        }

        if (config.IsAiProcessingDisabled)
        {
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);
            return (
                new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "AI processing is currently disabled.",
                    PromptContentHash = promptContentHash
                },
                job.Id,
                transcriberType,
                false);
        }

        if (!mayUseAi)
        {
            return await RefuseWithoutNoticeAsync(job, promptContentHash, transcriberType, ct);
        }

        // ─── Stage 1: transcribe via ITranscriberProvider ───────────────
        // (started above, beside the raw-audio PUT; its outcome is read here, after the job row exists)
        var sttOutcome = await sttTask!;
        if (sttOutcome.Error is { } transcribeError)
        {
            if (!anotherProviderCanTakeVoice)
            {
                logger.LogWarning(
                    transcribeError,
                    "[parse-voice-two-stage] transcribe failed for job {JobId} (provider={Transcriber}); no other provider takes voice, so the recording stays stored on the job and the phone is told to try again.",
                    job.Id,
                    transcriberType);
                return await FailVoiceJobAsync(
                    job,
                    $"Speech-to-text failed: {transcribeError.Message}",
                    transcriberType,
                    retryable: true,
                    promptContentHash,
                    transcript: null,
                    ct);
            }

            logger.LogWarning(
                transcribeError,
                "[parse-voice-two-stage] transcribe failed for job {JobId} (provider={Transcriber}). Falling back to legacy multimodal path.",
                job.Id,
                transcriberType);

            // Transcriber failure → fall back to the legacy single-call
            // multimodal path. The AiJob has already been persisted with
            // the cold-tier blob ref; the legacy path will resolve the
            // same idempotency key and append a new attempt to this row
            // rather than creating a duplicate.
            clock.Path = VoiceStageTimings.OneCallPath;
            return await ParseVoiceWithFallbackAsync(
                userId,
                farmId,
                new MemoryStream(payload, writable: false),
                mimeType,
                systemPrompt,
                key,
                languageHint,
                inputSpeechDurationMs,
                inputRawDurationMs,
                segmentMetadataJson,
                requestPayloadHash,
                clientAppVersion,
                ct);
        }

        var transcribeResult = sttOutcome.Result!;

        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — nothing audible: nothing was sent to
        // speech-to-text. That is an answer, not a fault: the same silence can only come back the same, or, sent, with
        // words nobody said. The recording stays stored on the job; no transcript is claimed and nothing is sorted.
        // Audio that WAS sent and came back without words is not this: it takes the ordinary failure path below.
        if (!transcribeResult.Success && transcribeResult.FailureCode == TranscribeFailureCodes.NothingAudible)
        {
            logger.LogInformation(
                "[parse-voice-two-stage] nothing audible in the recording of job {JobId} (provider={Transcriber}); answered empty, the recording stays stored.",
                job.Id,
                transcriberType);
            job.CompleteWithNothingHeard(NothingHeardAnswer.Json);
            await aiJobRepository.SaveChangesAsync(ct);
            return (
                new VoiceParseCanonicalResult
                {
                    Success = true,
                    NothingHeard = true,
                    NormalizedJson = NothingHeardAnswer.Json,
                    OverallConfidence = 0m,
                    PromptContentHash = promptContentHash,
                },
                job.Id,
                transcriberType,
                false);
        }

        if (!transcribeResult.Success || string.IsNullOrWhiteSpace(transcribeResult.Transcript))
        {
            var transcriptCandidate = transcribeResult.Transcript;
            var failureClass = failureClassifier.ClassifySarvamFailure(
                httpStatusCode: null,
                exception: null,
                transcript: transcriptCandidate,
                firstTokenTimedOut: false);

            logger.LogWarning(
                "[parse-voice-two-stage] transcribe returned no transcript for job {JobId} (provider={Transcriber}, failureClass={FailureClass}, failureCode={FailureCode}, pieces={Pieces}).",
                job.Id,
                transcriberType,
                failureClass,
                transcribeResult.FailureCode ?? "none",
                transcribeResult.Pieces);

            // PLR lane V-1 fix pass (B005) — a DETERMINISTIC transcription failure is never transcribed again: the
            // legacy path would run the primary provider's speech-to-text over the whole recording once more (every
            // piece billed again). A refused recording ends here; a failed piece of a SHORT split recording may go to
            // the fallback provider only; a long one ends here (the multimodal fallback cannot answer it).
            if (transcribeResult.FailureCode is not null)
            {
                if (transcribeResult.FailureCode == TranscribeFailureCodes.PartFailed &&
                    transcribeResult.Pieces <= AiErrorMarkers.FallbackMaxPieces &&
                    config.FallbackEnabled &&
                    anotherProviderCanTakeVoice)
                {
                    clock.Path = VoiceStageTimings.OneCallPath;
                    return await RunVoiceParseAsync(
                        userId,
                        farmId,
                        new MemoryStream(payload, writable: false),
                        mimeType,
                        systemPrompt,
                        key,
                        languageHint,
                        inputSpeechDurationMs,
                        inputRawDurationMs,
                        segmentMetadataJson,
                        requestPayloadHash,
                        clientAppVersion,
                        fallbackProviderOnly: true,
                        ct);
                }

                // A recording that is too long is refused for good; a piece that failed after its own retry is a provider
                // fault the phone may simply send again later (the pieces that succeeded are cached by content hash).
                return await FailVoiceJobAsync(
                    job,
                    transcribeResult.Error ?? "Transcription failed.",
                    transcriberType,
                    retryable: transcribeResult.FailureCode == TranscribeFailureCodes.PartFailed,
                    promptContentHash,
                    transcript: null,
                    ct);
            }

            if (config.FallbackEnabled && failureClassifier.IsFallbackEligible(failureClass) && anotherProviderCanTakeVoice)
            {
                clock.Path = VoiceStageTimings.OneCallPath;
                return await ParseVoiceWithFallbackAsync(
                    userId,
                    farmId,
                    new MemoryStream(payload, writable: false),
                    mimeType,
                    systemPrompt,
                    key,
                    languageHint,
                    inputSpeechDurationMs,
                    inputRawDurationMs,
                    segmentMetadataJson,
                    requestPayloadHash,
                    clientAppVersion,
                    ct);
            }

            return await FailVoiceJobAsync(
                job,
                transcribeResult.Error ?? "Transcribe returned empty transcript.",
                transcriberType,
                retryable: failureClassifier.IsFallbackEligible(failureClass),
                promptContentHash,
                transcript: null,
                ct);
        }

        // Stamp the transcript on the AiJob (Task 1.1 mutator) BEFORE the
        // structurer call so a structurer failure still leaves the raw
        // transcript persisted for audit + replay.
        job.SetTranscriptResults(
            codemix: transcribeResult.Transcript,
            english: null,
            englishRedacted: null,
            verbatim: null,
            translit: null,
            translate: null,
            transcriptProvider: transcriberType.ToString(),
            transcriptModelVersion: string.IsNullOrWhiteSpace(transcribeResult.ProviderModelVersion)
                ? "unknown"
                : transcribeResult.ProviderModelVersion!);

        // ─── Stage 2: structure via legacy IAiProvider.ParseVoiceAsync ─
        // The structurer adapter (Gemini today) does not yet implement
        // IStructurerProvider — Phase 1 wired the port but Phase 2 adapter
        // migration is its own slice. We route the transcript through
        // IAiProvider.ParseVoiceAsync with mime=text/plain so the existing
        // Gemini text-completion path handles the structure step. Mirrors
        // the eval-only ParseVoiceWithOverrideAsync flow on lines 359-428.
        // CanStructureTranscript, not CanHandle: Gemini may sort text but is never given a recording (it answers
        // CanHandle(voice) = false). Nothing but text/plain is handed to a sorter below.
        var sorters = await SortingOrderAsync(userId, selection, systemPrompt, wordsOnlyPrompt, ct);
        if (sorters.Count == 0)
        {
            logger.LogWarning(
                "[parse-voice-two-stage] no structurer registered for type {Structurer}; falling back to legacy path for job {JobId}.",
                structurerType,
                job.Id);
            if (!anotherProviderCanTakeVoice)
            {
                return await FailVoiceJobAsync(
                    job,
                    $"No structurer is registered for type {structurerType}.",
                    structurerType,
                    retryable: true,
                    promptContentHash,
                    transcribeResult.Transcript,
                    ct);
            }

            clock.Path = VoiceStageTimings.OneCallPath;
            return await ParseVoiceWithFallbackAsync(
                userId,
                farmId,
                new MemoryStream(payload, writable: false),
                mimeType,
                systemPrompt,
                key,
                languageHint,
                inputSpeechDurationMs,
                inputRawDurationMs,
                segmentMetadataJson,
                requestPayloadHash,
                clientAppVersion,
                ct);
        }

        var transcriptBytes = Encoding.UTF8.GetBytes(transcribeResult.Transcript!);
        var structStartedAt = Stopwatch.GetTimestamp();

        // 28 Nov / 7 Dec 2026 — if a sorter times out, answers 5xx or still gives an unusable answer after its own retry,
        // the SAME transcript goes to the next one in the order, text only, so the farmer still gets a result. A kept
        // low-confidence answer is a success, not a failure. The admin switch for fallbacks (FallbackEnabled) switches
        // this off too.
        var (structurerExecution, sortersTried) = await TryInOrderAsync(
            job,
            sorters.Select(sorter => ((IAiProvider?)sorter.Provider, sorter.Prompt)).ToList(),
            transcriptBytes,
            mimeType: "text/plain",
            languageHint,
            config,
            requestPayloadHash,
            requestWasWords: false, // the words came out of this request's own recording
            isSorting: true,
            ct);
        var structurerFallbackUsed = sortersTried > 1;

        clock.Struct = Stopwatch.GetElapsedTime(structStartedAt);
        clock.StructProvider = structurerExecution.ProviderUsed.ToString();
        clock.StructModel = structurerExecution.Result.ModelUsed;
        clock.StructFallbackUsed = structurerFallbackUsed;
        logger.LogInformation(
            "[parse-voice-two-stage] sorted by {Provider} ({Model}) for job {JobId}: success={Success} fallbackSorter={FallbackSorter} structMs={StructMs}.",
            structurerExecution.ProviderUsed,
            structurerExecution.Result.ModelUsed ?? "unknown",
            job.Id,
            structurerExecution.IsSuccess,
            structurerFallbackUsed,
            ToLatencyMs(clock.Struct));

        if (structurerExecution.IsSuccess)
        {
            var resultWithHash = structurerExecution.Result with
            {
                PromptContentHash = promptContentHash,
                TranscriptCodemix = transcribeResult.Transcript,
                TranscriptProvider = transcriberType.ToString(),
                TranscriptModelVersion = transcribeResult.ProviderModelVersion,
            };

            // Map structurer-emitted referenced_date triple onto the
            // AiJob via the Task 1.1 mutator. Best-effort: malformed JSON
            // / missing fields leave ReferencedDate null without aborting
            // the success path.
            TryStampReferencedDate(job, structurerExecution.Result.NormalizedJson);

            job.UpdateProvenance(structurerExecution.Result.ModelUsed ?? "unknown");
            if (structurerFallbackUsed)
            {
                job.MarkFallbackSucceeded(resultWithHash.NormalizedJson ?? "{}", structurerExecution.Attempt!);
            }
            else
            {
                job.MarkSucceeded(resultWithHash.NormalizedJson ?? "{}", structurerExecution.Attempt!);
            }

            await aiJobRepository.SaveChangesAsync(ct);
            return (resultWithHash, job.Id, structurerExecution.ProviderUsed, structurerFallbackUsed);
        }

        // Structurer failed: fall back the STRUCTURER step only. We
        // route to the legacy multimodal path (single-call audio →
        // JSON) so the model can re-do both stages — this is the safest
        // backstop because we don't yet have a sibling structurer that
        // can take text-in and return AgriLog JSON-out with the same
        // confidence semantics.
        //
        // PLR lane V-1 fix pass (B005): a recording that was SPLIT for speech-to-text is not run through the full
        // legacy path (it would transcribe every piece again, billed again). A short split recording goes to the
        // fallback provider only; a long one fails here, visibly — the multimodal fallback's answer for a 10-minute
        // recording is cut off at its token limit (measured live 2026-10-31, 619 s).
        var split = transcribeResult.Pieces > 1;
        var fallbackCanAnswer = !split || transcribeResult.Pieces <= AiErrorMarkers.FallbackMaxPieces;
        if (config.FallbackEnabled &&
            fallbackCanAnswer &&
            anotherProviderCanTakeVoice &&
            failureClassifier.IsFallbackEligible(structurerExecution.FailureClass) &&
            !AiErrorMarkers.Has(structurerExecution.Result.Error, AiErrorMarkers.NoFallback))
        {
            logger.LogWarning(
                "[parse-voice-two-stage] structurer failed for job {JobId} (failureClass={FailureClass}); falling back ({Route}).",
                job.Id,
                structurerExecution.FailureClass,
                split ? "fallback provider only" : "legacy multimodal");
            clock.Path = VoiceStageTimings.OneCallPath;
            return await RunVoiceParseAsync(
                userId,
                farmId,
                new MemoryStream(payload, writable: false),
                mimeType,
                systemPrompt,
                key,
                languageHint,
                inputSpeechDurationMs,
                inputRawDurationMs,
                segmentMetadataJson,
                requestPayloadHash,
                clientAppVersion,
                fallbackProviderOnly: split,
                ct);
        }

        job.MarkFailed();
        await aiJobRepository.SaveChangesAsync(ct);

        // A real failure (not a kept low-confidence answer, which arrives here as Success = true) that the phone may send
        // again later: the sorting provider was unreachable or slow and no other provider can take voice. The recording
        // and the transcript are stored on the job above; the endpoint answers such a failure with a 503.
        var structurerFailureIsRetryable =
            !structurerExecution.Result.Success &&
            failureClassifier.IsFallbackEligible(structurerExecution.FailureClass);
        return (
            structurerExecution.Result with
            {
                PromptContentHash = promptContentHash,
                TranscriptCodemix = transcribeResult.Transcript,
                Retryable = structurerFailureIsRetryable,
            },
            job.Id,
            structurerExecution.ProviderUsed,
            structurerFallbackUsed);
    }

    /// <summary>
    /// spec: voice-instant-phase-a-2026-11-23 (S6) — ends a two-stage call that failed with the recording (and, when it
    /// exists, its transcript) already stored on the job: the job is marked failed and saved, and the failure says whether
    /// the phone may simply send the same recording again later.
    /// </summary>
    private async Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> FailVoiceJobAsync(
        AiJob job,
        string? error,
        AiProviderType providerUsed,
        bool retryable,
        string? promptContentHash,
        string? transcript,
        CancellationToken ct)
    {
        job.MarkFailed();
        await aiJobRepository.SaveChangesAsync(ct);
        return (
            new VoiceParseCanonicalResult
            {
                Success = false,
                Error = error,
                PromptContentHash = promptContentHash,
                TranscriptCodemix = transcript,
                Retryable = retryable,
            },
            job.Id,
            providerUsed,
            false);
    }

    /// <summary>
    /// PLR lane V-1 — the streaming parse's final answer carries the transcript the server sent, because the model
    /// no longer repeats it (the same rule <see cref="AiResponseNormalizer.NormalizeVoiceJson"/> applies on the
    /// batch path). A plan's place, person and headcount are checked against those words here too
    /// (<see cref="PlanHeardGuard"/>): the stream sends the same prompt. The batch path's other guards do not run on it.
    /// </summary>
    internal static object? WithServerTranscript(JsonElement? value, string? transcript)
    {
        if (!value.HasValue)
        {
            return null;
        }

        if (value.Value.ValueKind != JsonValueKind.Object ||
            System.Text.Json.Nodes.JsonNode.Parse(value.Value.GetRawText()) is not System.Text.Json.Nodes.JsonObject node)
        {
            return value.Value;
        }

        var heard = transcript?.Trim() ?? string.Empty;
        if (heard.Length > 0)
        {
            node["fullTranscript"] = heard;
        }

        PlanHeardGuard.Apply(node, heard);
        return JsonSerializer.SerializeToElement(node);
    }

    private static AiProviderType ParseProviderTypeOrDefault(string? raw, AiProviderType fallback)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        return Enum.TryParse<AiProviderType>(raw.Trim(), ignoreCase: true, out var parsed)
            ? parsed
            : fallback;
    }

    private static void TryStampReferencedDate(AiJob job, string? normalizedJson)
    {
        if (string.IsNullOrWhiteSpace(normalizedJson))
        {
            return;
        }

        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            var root = document.RootElement;

            DateOnly? referencedDate = null;
            if (root.TryGetProperty("referenced_date", out var referencedDateNode) &&
                referencedDateNode.ValueKind == JsonValueKind.String &&
                DateOnly.TryParse(referencedDateNode.GetString(), out var parsedDate))
            {
                referencedDate = parsedDate;
            }

            decimal? confidence = null;
            if (root.TryGetProperty("referenced_date_confidence", out var confidenceNode) &&
                confidenceNode.ValueKind == JsonValueKind.Number &&
                confidenceNode.TryGetDecimal(out var parsedConfidence))
            {
                confidence = parsedConfidence;
            }

            string? reason = null;
            if (root.TryGetProperty("referenced_date_reason", out var reasonNode) &&
                reasonNode.ValueKind == JsonValueKind.String)
            {
                reason = reasonNode.GetString();
            }

            // Only invoke the mutator if at least one signal was present;
            // a no-signal call would clobber any earlier inference.
            if (referencedDate is not null || confidence is not null || reason is not null)
            {
                job.SetReferencedDate(referencedDate, confidence, reason);
            }
        }
        catch (JsonException ex)
        {
            // Malformed normalized JSON is a structurer-side issue, not a
            // fatal orchestrator error — the success path already returned
            // the row; we just don't get a referenced-date stamp.
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "AiOrchestrator.TryStampReferencedDate.MalformedJson",
                tags: new System.Diagnostics.ActivityTagsCollection
                {
                    ["exception.type"] = ex.GetType().Name,
                    ["exception.message"] = ex.Message,
                }));
        }
    }

    // Phase 3 (VOICE_LATENCY_PIPELINE_V2 §7 Task 3.4) — streaming voice parse.
    // Mirrors the lean override path: no AiJob persistence, no idempotency,
    // no breaker bookkeeping. Pipes provider text chunks through
    // PartialJsonParser; relays text/field_complete/complete/error events to
    // the SSE endpoint.
    public async IAsyncEnumerable<ParseStreamEvent> ParseVoiceStreamAsync(
        string transcript,
        VoiceParseContext context,
        string? scenarioId,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        var prompt = promptBuilder.BuildVoiceParsingPrompt(context);
        var promptVersion = AiPromptLineage.ResolvePromptVersion(prompt);
        var config = await aiJobRepository.GetProviderConfigAsync(ct);

        if (config.IsAiProcessingDisabled)
        {
            yield return new ParseStreamEvent(
                Type: "error",
                Error: "AI processing is currently disabled.",
                PromptVersion: promptVersion);
            yield break;
        }

        var provider = ResolveVoiceStructurerProvider(config);

        if (provider is null)
        {
            yield return new ParseStreamEvent(
                Type: "error",
                Error: "No AI provider is configured for voice parsing.",
                PromptVersion: promptVersion);
            yield break;
        }

        var parser = new PartialJsonParser();
        var pendingEvents = new Queue<ParseStreamEvent>();
        parser.OnEvent += evt =>
        {
            switch (evt.Type)
            {
                case PartialJsonEventType.FieldComplete:
                    pendingEvents.Enqueue(new ParseStreamEvent(
                        Type: "field_complete",
                        FieldPath: evt.FieldPath,
                        PromptVersion: promptVersion));
                    break;
                case PartialJsonEventType.Complete:
                    pendingEvents.Enqueue(new ParseStreamEvent(
                        Type: "complete",
                        Payload: WithServerTranscript(evt.Value, transcript),
                        PromptVersion: promptVersion));
                    break;
            }
        };

        var sw = Stopwatch.StartNew();
        IAsyncEnumerator<string>? enumerator = null;
        ParseStreamEvent? initError = null;
        try
        {
            enumerator = provider.ParseVoiceStreamAsync(transcript ?? string.Empty, prompt, ct).GetAsyncEnumerator(ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            sw.Stop();
            logger.LogWarning(
                ex,
                "[parse-voice-stream] provider initialization failed scenario={ScenarioId} provider={Provider}",
                scenarioId ?? "<none>",
                provider.ProviderType);
            initError = new ParseStreamEvent(
                Type: "error",
                Error: ex.Message,
                PromptVersion: promptVersion,
                ModelMs: sw.ElapsedMilliseconds);
        }

        if (initError is not null)
        {
            yield return initError;
            yield break;
        }

        try
        {
            while (true)
            {
                bool hasNext;
                string? chunk = null;
                ParseStreamEvent? chunkError = null;
                try
                {
                    hasNext = await enumerator!.MoveNextAsync();
                    if (hasNext)
                    {
                        chunk = enumerator.Current;
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    sw.Stop();
                    logger.LogWarning(
                        ex,
                        "[parse-voice-stream] provider stream errored scenario={ScenarioId} provider={Provider} ms={Ms}",
                        scenarioId ?? "<none>",
                        provider.ProviderType,
                        sw.ElapsedMilliseconds);
                    chunkError = new ParseStreamEvent(
                        Type: "error",
                        Error: ex.Message,
                        PromptVersion: promptVersion,
                        ModelMs: sw.ElapsedMilliseconds);
                    hasNext = false;
                }

                if (chunkError is not null)
                {
                    yield return chunkError;
                    yield break;
                }

                if (!hasNext)
                {
                    break;
                }

                if (string.IsNullOrEmpty(chunk))
                {
                    continue;
                }

                yield return new ParseStreamEvent(
                    Type: "text",
                    Content: chunk,
                    PromptVersion: promptVersion);

                parser.Feed(chunk);

                while (pendingEvents.Count > 0)
                {
                    yield return pendingEvents.Dequeue();
                }
            }

            sw.Stop();
            logger.LogInformation(
                "[parse-voice-stream] scenario={ScenarioId} provider={Provider} version={PromptVersion} ms={Ms}",
                scenarioId ?? "<none>",
                provider.ProviderType,
                promptVersion,
                sw.ElapsedMilliseconds);
        }
        finally
        {
            if (enumerator is not null)
            {
                await enumerator.DisposeAsync();
            }
        }
    }

    // agrisync-prompt-ops Phase 1 — Lean staging path. No AiJob writes, no
    // idempotency cache, no circuit breaker. Builds the prompt (or uses an
    // override from PromptStaging), pipes the transcript as text/plain to the
    // primary provider, and returns the raw normalized JSON. The endpoint that
    // exposes this is registered only when ASPNETCORE_ENVIRONMENT != Production
    // and ALLOW_EVAL_PARSE=true (see AiEvalEndpoints).
    public async Task<EvalParseResult> ParseVoiceWithOverrideAsync(
        string transcript,
        VoiceParseContext context,
        string? promptOverride,
        string? scenarioId,
        CancellationToken ct = default)
    {
        var prompt = string.IsNullOrEmpty(promptOverride)
            ? promptBuilder.BuildVoiceParsingPrompt(context)
            : promptOverride;

        var promptVersion = AiPromptLineage.ResolvePromptVersion(prompt);
        var config = await aiJobRepository.GetProviderConfigAsync(ct);
        var provider = ResolveVoiceStructurerProvider(config);

        if (provider is null)
        {
            return new EvalParseResult(
                ParsedJson: "{}",
                PromptVersion: promptVersion,
                ModelMs: 0,
                Success: false,
                Error: "No AI provider is configured for voice parsing.");
        }

        var transcriptBytes = Encoding.UTF8.GetBytes(transcript ?? string.Empty);
        await using var transcriptStream = new MemoryStream(transcriptBytes, writable: false);

        var sw = Stopwatch.StartNew();
        try
        {
            var result = await provider.ParseVoiceAsync(
                transcriptStream,
                mimeType: "text/plain",
                languageHint: "mr-IN",
                systemPrompt: prompt,
                ct);
            sw.Stop();

            logger.LogInformation(
                "[eval-parse] scenario={ScenarioId} provider={Provider} version={PromptVersion} success={Success} ms={Ms}",
                scenarioId ?? "<unspecified>",
                provider.ProviderType,
                promptVersion,
                result.Success,
                sw.ElapsedMilliseconds);

            return new EvalParseResult(
                ParsedJson: result.NormalizedJson ?? "{}",
                PromptVersion: result.PromptVersion ?? promptVersion,
                ModelMs: sw.ElapsedMilliseconds,
                Success: result.Success,
                Error: result.Error);
        }
        catch (Exception ex)
        {
            sw.Stop();
            logger.LogWarning(
                ex,
                "[eval-parse] scenario={ScenarioId} provider threw after {Ms}ms",
                scenarioId ?? "<unspecified>",
                sw.ElapsedMilliseconds);
            return new EvalParseResult(
                ParsedJson: "{}",
                PromptVersion: promptVersion,
                ModelMs: sw.ElapsedMilliseconds,
                Success: false,
                Error: ex.Message);
        }
    }

    public async Task<(ReceiptExtractCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ExtractReceiptWithFallbackAsync(
        Guid userId,
        Guid farmId,
        Stream imageStream,
        string mimeType,
        string systemPrompt,
        string idempotencyKey,
        string clientAppVersion = "unknown",
        CancellationToken ct = default)
    {
        return await ExecuteReceiptLikeAsync(
            AiOperationType.ReceiptToExpenseItems,
            userId,
            farmId,
            imageStream,
            mimeType,
            systemPrompt,
            idempotencyKey,
            providerCall: static (provider, stream, streamMimeType, prompt, token) =>
                provider.ExtractReceiptAsync(stream, streamMimeType, prompt, token),
            clientAppVersion,
            ct);
    }

    public async Task<(ReceiptExtractCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ExtractPattiWithFallbackAsync(
        Guid userId,
        Guid farmId,
        Stream imageStream,
        string mimeType,
        string systemPrompt,
        string idempotencyKey,
        string clientAppVersion = "unknown",
        CancellationToken ct = default)
    {
        return await ExecuteReceiptLikeAsync(
            AiOperationType.PattiImageToSaleData,
            userId,
            farmId,
            imageStream,
            mimeType,
            systemPrompt,
            idempotencyKey,
            providerCall: static (provider, stream, streamMimeType, prompt, token) =>
                provider.ExtractPattiAsync(stream, streamMimeType, prompt, token),
            clientAppVersion,
            ct);
    }

    private async Task<(ReceiptExtractCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> ExecuteReceiptLikeAsync(
        AiOperationType operation,
        Guid userId,
        Guid farmId,
        Stream payloadStream,
        string mimeType,
        string systemPrompt,
        string idempotencyKey,
        Func<IAiProvider, Stream, string, string, CancellationToken, Task<ReceiptExtractCanonicalResult>> providerCall,
        string clientAppVersion,
        CancellationToken ct)
    {
        var key = string.IsNullOrWhiteSpace(idempotencyKey) ? Guid.NewGuid().ToString("N") : idempotencyKey.Trim();
        var existing = await aiJobRepository.GetByIdempotencyKeyAsync(key, ct);
        if (existing is not null &&
            existing.Status is AiJobStatus.Succeeded or AiJobStatus.FallbackSucceeded &&
            !string.IsNullOrWhiteSpace(existing.NormalizedResultJson) &&
            !IsEmptyJsonObject(existing.NormalizedResultJson))
        {
            var cachedConfidence =
                TryReadJsonDecimal(existing.NormalizedResultJson, "confidence") ??
                existing.Attempts.LastOrDefault(x => x.IsSuccess)?.ConfidenceScore ??
                0.70m;

            return (
                new ReceiptExtractCanonicalResult
                {
                    Success = true,
                    NormalizedJson = existing.NormalizedResultJson,
                    OverallConfidence = cachedConfidence
                },
                existing.Id,
                existing.Attempts.LastOrDefault(x => x.IsSuccess)?.Provider ?? AiProviderType.Gemini,
                existing.Status == AiJobStatus.FallbackSucceeded);
        }

        var config = await aiJobRepository.GetProviderConfigAsync(ct);
        var payload = await ReadPayloadAsync(payloadStream, ct);

        // R17 review item 8 (D-224): who may read THIS person's photo is decided before anything is stored. Nobody (no
        // notice on record, or the named reader is OpenAI and his notice does not name it) = refused below, photo not stored.
        var readers = await PhotoReadersAsync(userId, config, operation, mimeType, ct);

        // DATA_PRINCIPLE_SPINE 02-patch (cold-storage wiring) — receipt/patti
        // images are first-class raw evidence too. Founder decision
        // 2026-05-15: both paths persist their input bytes to the cold tier
        // (was: voice-only). Same idempotent PUT + ref-counted index pattern
        // the voice path uses above; see that comment for the rationale.
        //
        // voice-rawblob-resilient-2026-06-10 — NON-FATAL (see helper): the
        // receipt/patti raw-evidence PUT goes through the same AWSSDK.S3 v4
        // client that fails SignatureDoesNotMatch on prod, so it gets the same
        // resilience — a storage failure no longer fails the OCR extraction.
        var blobRef = readers.Count > 0 ? await TryPersistRawBlobAsync(payload, mimeType, userId, ct) : null;

        // Codex cross-verification 2026-05-15 MAJOR-2: stamp real provenance
        // on the receipt/patti AiJob at creation. Was: null (falls back to
        // Provenance.Manual("unknown")). Source maps from operation.
        // ModelVersion stays "unknown" pre-attempt and is replaced post-
        // attempt via UpdateProvenance (same F3 pattern as the voice path).
        var receiptProvenance = new Provenance(
            source: operation == AiOperationType.PattiImageToSaleData
                ? Source.PattiOcr
                : Source.ReceiptOcr,
            modelVersion: "unknown",
            promptVersion: "v1",
            promptContentHash: null,
            appVersion: string.IsNullOrWhiteSpace(clientAppVersion) ? "unknown" : clientAppVersion);

        var job = existing ?? AiJob.Create(
            Guid.NewGuid(),
            key,
            operation,
            userId,
            farmId,
            inputContentHash: null,
            rawInputRef: blobRef?.Sha256,
            inputSessionMetadataJson: null,
            provenance: receiptProvenance);

        if (existing is null)
        {
            await aiJobRepository.AddAsync(job, ct);
        }

        if (config.IsAiProcessingDisabled)
        {
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);

            return (
                new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = "AI processing is currently disabled."
                },
                job.Id,
                config.GetProviderForOperation(operation),
                false);
        }

        if (readers.Count == 0)
        {
            logger.LogInformation(
                "[document-read] {Operation} job {JobId}: no reader the settings name may read this person's photo; nothing was sent.",
                operation,
                job.Id);
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);
            return (
                new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = NoPhotoReaderRefusal
                },
                job.Id,
                documentOptions?.Value.ResolveReaders().FirstOrDefault() ?? config.GetProviderForOperation(operation),
                false);
        }

        ReceiptAttemptExecution? execution = null;
        var made = 0;
        foreach (var reader in readers)
        {
            if (execution is not null &&
                (!config.FallbackEnabled || !failureClassifier.IsFallbackEligible(execution.FailureClass)))
            {
                break;
            }

            execution = await ExecuteReceiptAttemptWithRetriesAsync(
                operation,
                job,
                reader,
                payload,
                mimeType,
                systemPrompt,
                config,
                requestPayloadHash: null,
                providerCall,
                ct);
            made++;
            if (execution.IsSuccess)
            {
                break;
            }
        }

        var result = execution!; // an empty list of readers was refused above
        var fallbackUsed = made > 1;
        // Says WHO read the photo, so a test (or a support question) does not have to guess.
        logger.LogInformation(
            "[document-read] {Operation} job {JobId} read by {Provider} ({Model}): success={Success} fallbackReader={FallbackReader}.",
            operation,
            job.Id,
            result.ProviderUsed,
            result.Result.ModelUsed ?? "unknown",
            result.IsSuccess,
            fallbackUsed);

        if (!result.IsSuccess)
        {
            job.MarkFailed();
            await aiJobRepository.SaveChangesAsync(ct);
            return (result.Result, job.Id, result.ProviderUsed, fallbackUsed);
        }

        // F3 parity for receipt/patti: stamp the real provider model before MarkSucceeded so Provenance.ModelVersion
        // stops being "unknown" on the AiJob row. Codex 2026-05-15 MAJOR-2 follow-up.
        job.UpdateProvenance(result.Result.ModelUsed ?? "unknown");
        if (fallbackUsed)
        {
            job.MarkFallbackSucceeded(result.Result.NormalizedJson ?? "{}", result.Attempt!);
        }
        else
        {
            job.MarkSucceeded(result.Result.NormalizedJson ?? "{}", result.Attempt!);
        }

        await aiJobRepository.SaveChangesAsync(ct);
        return (result.Result, job.Id, result.ProviderUsed, fallbackUsed);
    }

    private async Task<VoiceAttemptExecution> ExecuteVoiceAttemptWithRetriesAsync(
        AiJob job,
        IAiProvider? provider,
        byte[] payload,
        string mimeType,
        string languageHint,
        string systemPrompt,
        AiProviderConfig config,
        string? requestPayloadHash,
        bool requestWasWords,
        CancellationToken ct)
    {
        var maxAttempts = ResolveMaxAttemptsPerProvider(config.MaxRetries);
        VoiceAttemptExecution? lastFailure = null;

        for (var attemptIndex = 1; attemptIndex <= maxAttempts; attemptIndex++)
        {
            ct.ThrowIfCancellationRequested();

            var execution = await ExecuteVoiceAttemptAsync(
                job,
                provider,
                payload,
                mimeType,
                languageHint,
                systemPrompt,
                config,
                requestPayloadHash,
                requestWasWords,
                ct);

            if (execution.IsSuccess)
            {
                return execution;
            }

            lastFailure = execution;
            // PLR lane V-1 fix pass (B005): a failure that already had its own retries (a speech-to-text piece) is not
            // run again — that would re-bill every piece of the recording.
            if (attemptIndex >= maxAttempts ||
                !failureClassifier.IsRetryEligible(execution.FailureClass) ||
                AiErrorMarkers.Has(execution.Result.Error, AiErrorMarkers.NoRetry))
            {
                break;
            }

            var retryDelay = GetRetryDelay(attemptIndex);
            logger.LogInformation(
                "Retrying AI voice operation for job {JobId}, provider {Provider}, attempt {AttemptIndex}/{MaxAttempts} after {DelayMs}ms (failure class: {FailureClass}).",
                job.Id,
                execution.ProviderUsed,
                attemptIndex + 1,
                maxAttempts,
                retryDelay.TotalMilliseconds,
                execution.FailureClass);

            await Task.Delay(retryDelay, ct);
        }

        return lastFailure ?? VoiceAttemptExecution.Failed(
            provider?.ProviderType ?? AiProviderType.Gemini,
            AiFailureClass.TransientFailure,
            "Provider execution failed.");
    }

    private async Task<ReceiptAttemptExecution> ExecuteReceiptAttemptWithRetriesAsync(
        AiOperationType operation,
        AiJob job,
        IAiProvider? provider,
        byte[] payload,
        string mimeType,
        string systemPrompt,
        AiProviderConfig config,
        string? requestPayloadHash,
        Func<IAiProvider, Stream, string, string, CancellationToken, Task<ReceiptExtractCanonicalResult>> providerCall,
        CancellationToken ct)
    {
        var maxAttempts = ResolveMaxAttemptsPerProvider(config.MaxRetries);
        ReceiptAttemptExecution? lastFailure = null;

        for (var attemptIndex = 1; attemptIndex <= maxAttempts; attemptIndex++)
        {
            ct.ThrowIfCancellationRequested();

            var execution = await ExecuteReceiptAttemptAsync(
                operation,
                job,
                provider,
                payload,
                mimeType,
                systemPrompt,
                config,
                requestPayloadHash,
                providerCall,
                ct);

            if (execution.IsSuccess)
            {
                return execution;
            }

            lastFailure = execution;
            if (attemptIndex >= maxAttempts || !failureClassifier.IsRetryEligible(execution.FailureClass))
            {
                break;
            }

            var retryDelay = GetRetryDelay(attemptIndex);
            logger.LogInformation(
                "Retrying AI {Operation} operation for job {JobId}, provider {Provider}, attempt {AttemptIndex}/{MaxAttempts} after {DelayMs}ms (failure class: {FailureClass}).",
                operation,
                job.Id,
                execution.ProviderUsed,
                attemptIndex + 1,
                maxAttempts,
                retryDelay.TotalMilliseconds,
                execution.FailureClass);

            await Task.Delay(retryDelay, ct);
        }

        return lastFailure ?? ReceiptAttemptExecution.Failed(
            provider?.ProviderType ?? AiProviderType.Gemini,
            AiFailureClass.TransientFailure,
            "Provider execution failed.");
    }

    private async Task<VoiceAttemptExecution> ExecuteVoiceAttemptAsync(
        AiJob job,
        IAiProvider? provider,
        byte[] payload,
        string mimeType,
        string languageHint,
        string systemPrompt,
        AiProviderConfig config,
        string? requestPayloadHash,
        bool requestWasWords,
        CancellationToken ct)
    {
        if (provider is null)
        {
            return VoiceAttemptExecution.Failed(
                AiProviderType.Gemini,
                AiFailureClass.UnsupportedInput,
                "No AI provider is configured for voice parsing.");
        }

        var attempt = job.AddAttempt(provider.ProviderType, requestPayloadHash);
        var breaker = GetBreaker(provider.ProviderType, config);
        // spec: plr-d10 (test app register G39) — a REQUEST that arrived as words (typed, or a spoken note sent again as
        // text) hears nothing: a recording's length that came with it is kept on the job, but it is not what the call is
        // priced by. Sorting the transcript of this request's own recording is still priced as part of hearing it, so the
        // request's origin decides, not the form this one call is sent in.
        var estimatedCost = attemptCostEstimator.EstimateUnits(
            provider.ProviderType,
            AiOperationType.VoiceToStructuredLog,
            payload.Length,
            requestWasWords ? null : job.InputSpeechDurationMs,
            requestWasWords ? null : job.InputRawDurationMs);

        if (!breaker.AllowRequest())
        {
            attempt.RecordFailure(AiFailureClass.TransientFailure, "Circuit breaker is open.", null, 0);
            attempt.SetEstimatedCostUnits(estimatedCost);
            return VoiceAttemptExecution.Failed(provider.ProviderType, AiFailureClass.TransientFailure, "Circuit breaker open.", attempt);
        }

        var stopwatch = Stopwatch.StartNew();
        try
        {
            await using var stream = new MemoryStream(payload, writable: false);
            var result = await provider.ParseVoiceAsync(stream, mimeType, languageHint, systemPrompt, ct);
            var latencyMs = ToLatencyMs(stopwatch.Elapsed);

            if (!result.Success)
            {
                var failureClass = failureClassifier.ClassifyProviderError(result.Error);
                attempt.RecordFailure(failureClass, result.Error ?? "Provider call failed.", result.NormalizedJson, latencyMs);
                attempt.SetEstimatedCostUnits(estimatedCost);
                logger.LogWarning(
                    "AI provider {ProviderType} returned failure for {Operation} job {JobId} after {LatencyMs}ms. FailureClass={FailureClass}. Error={Error}",
                    provider.ProviderType,
                    AiOperationType.VoiceToStructuredLog,
                    job.Id,
                    latencyMs,
                    failureClass,
                    result.Error ?? "Provider call failed.");
                // PLR lane V-1 fix pass (B005): a refused INPUT (a recording over the split limit) says nothing
                // about the provider's health, so it is not counted against its breaker.
                if (!AiErrorMarkers.Has(result.Error, AiErrorMarkers.InputRefused))
                {
                    breaker.RecordFailure();
                    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.6 — see
                    // ExecuteVoiceAttemptAsync catch-block comment.
                    breakerRegistry.RecordWindowFailure(provider.ProviderType, AiOperationType.VoiceToStructuredLog);
                }

                return VoiceAttemptExecution.Failed(provider.ProviderType, failureClass, result.Error, attempt);
            }

            // PLR lane V-1 fix pass 3: a COMPLETE answer for a long recording (structured in parts) is kept with its
            // low-confidence marks — the result screen shows the "not sure" items. Measured live 2026-10-31: six good
            // Sarvam parts at confidence 0.5 went to the Gemini fallback, whose one-call answer for a 10-minute
            // transcript was cut off at its token limit → HTTP 400, and the farmer lost the whole recording.
            // 24 Nov 2026 (founder: voice is Sarvam only): the same holds for ANY answer when no other provider can take
            // voice. A low-confidence answer is then the only answer there is: recording it as a failure marked the job
            // Failed while the farmer was shown it, made the same recording sent again run (and bill) speech-to-text and
            // sorting a second time, and counted against Sarvam's circuit breaker, so five low-confidence notes in a row
            // would have switched voice off for every farmer. It is kept with its low-confidence marks instead.
            var noOtherProviderTakesVoice = ResolveFallbackProvider(provider.ProviderType, AiOperationType.VoiceToStructuredLog) is null;
            // 28 Nov 2026 — a TRANSCRIPT sort (text in) by a provider that cannot take recordings (Gemini) that comes back
            // unsure is kept with its low-confidence marks too: the farmer sees the "not sure" items. The only "other
            // provider" that could be handed it is a recording-capable one, which would hear the whole recording AGAIN
            // (billed again) for a second opinion; a second sorter is for a failed call, not an unsure answer.
            var isTranscriptSort = mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase) &&
                                   !provider.CanHandle(AiOperationType.VoiceToStructuredLog);
            // Register S7: "nothing heard" carries no confidence because there is nothing to be sure or unsure about.
            // Register S6 (finding D10): an answer that STATED no confidence is not "unsure" - it has no number to compare (it used
            // to be given 0.75, which only ever passed the default 0.60 line by luck of the made-up value).
            var unsure = !result.NothingHeard && result.ConfidenceStated && result.OverallConfidence < config.VoiceConfidenceThreshold;
            if (unsure && (result.StructuredParts > 1 || noOtherProviderTakesVoice || isTranscriptSort))
            {
                logger.LogInformation(
                    "AI provider {ProviderType} returned low confidence for {Operation} job {JobId} ({Confidence} < {Threshold}); kept with its low-confidence marks: a recording structured in {Parts} part(s) is never handed to a fallback that cannot take it.",
                    provider.ProviderType,
                    AiOperationType.VoiceToStructuredLog,
                    job.Id,
                    result.OverallConfidence,
                    config.VoiceConfidenceThreshold,
                    result.StructuredParts);
            }
            else if (unsure)
            {
                attempt.RecordFailure(
                    AiFailureClass.LowConfidence,
                    $"Confidence {result.OverallConfidence:0.000} below threshold {config.VoiceConfidenceThreshold:0.000}.",
                    result.NormalizedJson,
                    latencyMs);
                attempt.SetEstimatedCostUnits(estimatedCost);
                logger.LogWarning(
                    "AI provider {ProviderType} returned low confidence for {Operation} job {JobId} after {LatencyMs}ms. Confidence={Confidence} Threshold={Threshold}",
                    provider.ProviderType,
                    AiOperationType.VoiceToStructuredLog,
                    job.Id,
                    latencyMs,
                    result.OverallConfidence,
                    config.VoiceConfidenceThreshold);
                breaker.RecordFailure();
                breakerRegistry.RecordWindowFailure(provider.ProviderType, AiOperationType.VoiceToStructuredLog);
                return VoiceAttemptExecution.Failed(provider.ProviderType, AiFailureClass.LowConfidence, "Low confidence.", attempt, result);
            }

            attempt.RecordSuccess(result.NormalizedJson ?? "{}", latencyMs, null, result.ConfidenceStated ? result.OverallConfidence : null);
            if (!string.IsNullOrWhiteSpace(result.ModelUsed))
            {
                attempt.UpdateProvenance(result.ModelUsed);
            }

            attempt.SetEstimatedCostUnits(estimatedCost);
            breaker.RecordSuccess();
            // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.6 — rolling
            // 24h window mirror. The classic breaker counts CONSECUTIVE
            // failures (fast-fail in seconds); this counts the
            // success/failure ratio across the full day so the founder
            // can spot a 5%-sustained regression that never trips the
            // burst threshold.
            breakerRegistry.RecordWindowSuccess(provider.ProviderType, AiOperationType.VoiceToStructuredLog);
            return VoiceAttemptExecution.Succeeded(provider.ProviderType, result, attempt);
        }
        catch (Exception ex)
        {
            var failureClass = failureClassifier.ClassifyException(ex);
            var latencyMs = ToLatencyMs(stopwatch.Elapsed);
            attempt.RecordFailure(failureClass, ex.Message, null, latencyMs);
            attempt.SetEstimatedCostUnits(estimatedCost);
            logger.LogWarning(
                ex,
                "AI provider {ProviderType} threw for {Operation} job {JobId} after {LatencyMs}ms. FailureClass={FailureClass}",
                provider.ProviderType,
                AiOperationType.VoiceToStructuredLog,
                job.Id,
                latencyMs,
                failureClass);
            breaker.RecordFailure();
            breakerRegistry.RecordWindowFailure(provider.ProviderType, AiOperationType.VoiceToStructuredLog);
            return VoiceAttemptExecution.Failed(provider.ProviderType, failureClass, ex.Message, attempt);
        }
    }

    private async Task<ReceiptAttemptExecution> ExecuteReceiptAttemptAsync(
        AiOperationType operation,
        AiJob job,
        IAiProvider? provider,
        byte[] payload,
        string mimeType,
        string systemPrompt,
        AiProviderConfig config,
        string? requestPayloadHash,
        Func<IAiProvider, Stream, string, string, CancellationToken, Task<ReceiptExtractCanonicalResult>> providerCall,
        CancellationToken ct)
    {
        if (provider is null)
        {
            return ReceiptAttemptExecution.Failed(
                AiProviderType.Gemini,
                AiFailureClass.UnsupportedInput,
                "No AI provider is configured.");
        }

        var attempt = job.AddAttempt(provider.ProviderType, requestPayloadHash);
        var breaker = GetBreaker(provider.ProviderType, config);
        var estimatedCost = attemptCostEstimator.EstimateUnits(provider.ProviderType, operation, payload.Length);

        if (!breaker.AllowRequest())
        {
            attempt.RecordFailure(AiFailureClass.TransientFailure, "Circuit breaker is open.", null, 0);
            attempt.SetEstimatedCostUnits(estimatedCost);
            return ReceiptAttemptExecution.Failed(provider.ProviderType, AiFailureClass.TransientFailure, "Circuit breaker open.", attempt);
        }

        var stopwatch = Stopwatch.StartNew();
        try
        {
            await using var stream = new MemoryStream(payload, writable: false);
            var result = await providerCall(provider, stream, mimeType, systemPrompt, ct);
            var latencyMs = ToLatencyMs(stopwatch.Elapsed);

            if (!result.Success)
            {
                var failureClass = failureClassifier.ClassifyProviderError(result.Error);
                attempt.RecordFailure(failureClass, result.Error ?? "Provider call failed.", result.NormalizedJson, latencyMs);
                attempt.SetEstimatedCostUnits(estimatedCost);
                logger.LogWarning(
                    "AI provider {ProviderType} returned failure for {Operation} job {JobId} after {LatencyMs}ms. FailureClass={FailureClass}. Error={Error}",
                    provider.ProviderType,
                    operation,
                    job.Id,
                    latencyMs,
                    failureClass,
                    result.Error ?? "Provider call failed.");
                breaker.RecordFailure();
                // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 2.6 — see
                // ExecuteVoiceAttemptAsync comment.
                breakerRegistry.RecordWindowFailure(provider.ProviderType, operation);
                return ReceiptAttemptExecution.Failed(provider.ProviderType, failureClass, result.Error, attempt);
            }

            if (result.OverallConfidence < config.ReceiptConfidenceThreshold)
            {
                attempt.RecordFailure(
                    AiFailureClass.LowConfidence,
                    $"Confidence {result.OverallConfidence:0.000} below threshold {config.ReceiptConfidenceThreshold:0.000}.",
                    result.NormalizedJson,
                    latencyMs);
                attempt.SetEstimatedCostUnits(estimatedCost);
                logger.LogWarning(
                    "AI provider {ProviderType} returned low confidence for {Operation} job {JobId} after {LatencyMs}ms. Confidence={Confidence} Threshold={Threshold}",
                    provider.ProviderType,
                    operation,
                    job.Id,
                    latencyMs,
                    result.OverallConfidence,
                    config.ReceiptConfidenceThreshold);
                breaker.RecordFailure();
                breakerRegistry.RecordWindowFailure(provider.ProviderType, operation);
                return ReceiptAttemptExecution.Failed(provider.ProviderType, AiFailureClass.LowConfidence, "Low confidence.", attempt);
            }

            attempt.RecordSuccess(result.NormalizedJson ?? "{}", latencyMs, null, result.OverallConfidence);
            attempt.SetEstimatedCostUnits(estimatedCost);
            breaker.RecordSuccess();
            breakerRegistry.RecordWindowSuccess(provider.ProviderType, operation);
            return ReceiptAttemptExecution.Succeeded(provider.ProviderType, result, attempt);
        }
        catch (Exception ex)
        {
            var failureClass = failureClassifier.ClassifyException(ex);
            var latencyMs = ToLatencyMs(stopwatch.Elapsed);
            attempt.RecordFailure(failureClass, ex.Message, null, latencyMs);
            attempt.SetEstimatedCostUnits(estimatedCost);
            logger.LogWarning(
                ex,
                "AI provider {ProviderType} threw for {Operation} job {JobId} after {LatencyMs}ms. FailureClass={FailureClass}",
                provider.ProviderType,
                operation,
                job.Id,
                latencyMs,
                failureClass);
            breaker.RecordFailure();
            breakerRegistry.RecordWindowFailure(provider.ProviderType, operation);
            return ReceiptAttemptExecution.Failed(provider.ProviderType, failureClass, ex.Message, attempt);
        }
    }

    // OpenAI is never picked by these two: it is used only through a configured order, after the consent check
    // (SortingOrderAsync, PhotoReadersAsync).
    private IAiProvider? ResolveProvider(AiProviderType preferredType, AiOperationType operation)
    {
        if (preferredType != AiProviderType.OpenAI &&
            _providers.TryGetValue(preferredType, out var preferred) && preferred.CanHandle(operation))
        {
            return preferred;
        }

        return _providers.Values.FirstOrDefault(provider =>
            provider.ProviderType != AiProviderType.OpenAI && provider.CanHandle(operation));
    }

    private IAiProvider? ResolveVoiceStructurerProvider(AiProviderConfig config)
    {
        // The streaming parse and the eval parse take TEXT, so they follow the sorting choice (Ai:Structurer, else the
        // database row). OpenAI is left out: these paths have only the full prompt, with the farm's details in it. A
        // provider that cannot stream answers the streaming call with a plain "not supported" error event.
        var order = ResolveStructurerSelection(config).Order;
        return order
                   .Where(type => type != AiProviderType.OpenAI)
                   .Select(type => _providers.GetValueOrDefault(type))
                   .FirstOrDefault(provider => provider?.CanStructureTranscript(AiOperationType.VoiceToStructuredLog) == true)
               ?? AnySorterButOpenAi();
    }

    private IAiProvider? AnySorterButOpenAi() => _providers.Values.FirstOrDefault(provider =>
        provider.ProviderType != AiProviderType.OpenAI &&
        provider.CanStructureTranscript(AiOperationType.VoiceToStructuredLog));

    /// <summary>
    /// 28 Nov / 7 Dec 2026 — who sorts the transcript, then who sorts it if that one fails. <c>Ai:Structurer</c> wins over
    /// the database row; an unreadable database value reads as Gemini, as it always did.
    /// </summary>
    private StructurerSelection ResolveStructurerSelection(AiProviderConfig config)
    {
        var options = structurerOptions?.Value ?? new VoiceStructurerOptions();
        var provider = options.ResolveProvider(config.StructurerProvider, AiProviderType.Gemini);
        return new StructurerSelection(provider, options.ResolveFallbacks(provider));
    }

    private sealed record StructurerSelection(AiProviderType Provider, IReadOnlyList<AiProviderType> Fallbacks)
    {
        public IEnumerable<AiProviderType> Order => Fallbacks.Prepend(Provider);
    }

    /// <summary>
    /// The sorting prompt with the words' date and our instructions and nothing about the farm: no crop, plot, motor,
    /// water source, wage or learned word. Null for a correction ("बदला"), whose prompt must carry the saved entry.
    /// </summary>
    private string? WordsOnlyPrompt(VoiceParseContext context) =>
        context.CorrectionOf is not null
            ? null
            : promptBuilder.BuildVoiceParsingPrompt(
                new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), new FarmContextInfo([]), context.FocusCategory, null)
                {
                    CapturedAtUtc = context.CapturedAtUtc,
                }.WithoutNulls());

    private async Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct) =>
        openAiNotice is not null && await openAiNotice.AllowsOpenAiAsync(userId, ct);

    /// <summary>The words a voice or typed-words parse is refused with when the person has no privacy notice on record.</summary>
    internal const string NoNoticeRefusal =
        "Nothing was sent to any AI service: this account has not accepted the privacy notice. Accept it on the phone and send again.";

    /// <summary>The words a bill or sale-slip photo is refused with when no reader the settings name may read it for him.</summary>
    internal const string NoPhotoReaderRefusal =
        "This photo was not read and was sent to no AI service: the photo readers named in the settings (OpenAI, then Gemini) read a photo "
        + "only for a person who accepted a notice that names them, and no other reader is used. Accept the current notice on the phone and send again.";

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 8) - any AI service at all, Sarvam included,
    /// only for a person who accepted a privacy notice on this account (<see cref="IOpenAiNoticeGate.AllowsAnyAiAsync"/>). No
    /// gate wired means no: fail closed, nothing is sent and nothing is stored.
    /// </summary>
    private async Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct) =>
        openAiNotice is not null && await openAiNotice.AllowsAnyAiAsync(userId, ct);

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (Task S3.1, P11) - <see cref="AllowsAnyAiAsync"/> for his spoken or typed words, with one more
    /// door: a Play 1.0.17 phone (<see cref="LegacyApp.IsLegacyOrUnknown"/>) cannot show the notice to a person already signed in, so
    /// with no acceptance on record he is served as before R17. A caller that reports a real version is refused as R17 made it. No gate
    /// wired is still no. OpenAI keeps its own question (<see cref="AllowsOpenAiAsync"/>), so such a person never reaches OpenAI, and a
    /// photo keeps <see cref="AllowsAnyAiAsync"/> with no version at all.
    /// </summary>
    private async Task<bool> AllowsAnyAiForWordsAsync(Guid userId, string? clientAppVersion, CancellationToken ct)
    {
        if (openAiNotice is null)
        {
            return false;
        }

        if (await openAiNotice.AllowsAnyAiAsync(userId, ct))
        {
            return true;
        }

        if (!LegacyApp.IsLegacyOrUnknown(clientAppVersion))
        {
            return false;
        }

        logger.LogInformation("[ai-consent] legacy app {Version}: no notice on record, served as before", LegacyApp.LogLabel(clientAppVersion));
        return true;
    }

    /// <summary>
    /// The refusal for a person with no notice on record, the same shape as "AI processing is disabled": the job row says it
    /// failed (ids only, no recording), the phone gets the existing <c>ShramSafal.AiParsingFailed</c> with these words.
    /// </summary>
    private async Task<(VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed)> RefuseWithoutNoticeAsync(
        AiJob job, string? promptContentHash, AiProviderType providerNamed, CancellationToken ct)
    {
        logger.LogInformation(
            "[ai-consent] job {JobId}: no privacy notice on record for this account; nothing was sent to any AI service.", job.Id);
        job.MarkFailed();
        await aiJobRepository.SaveChangesAsync(ct);
        return (
            new VoiceParseCanonicalResult
            {
                Success = false,
                Error = NoNoticeRefusal,
                PromptContentHash = promptContentHash
            },
            job.Id,
            providerNamed,
            false);
    }

    /// <summary>
    /// Who sorts THIS person's words, in order, and what each is told. Asked through <c>CanStructureTranscript</c>, never
    /// <c>CanHandle</c>, so the answer says nothing about who may receive a recording. OpenAI is in the order only when the
    /// settings name it, there is a prompt for it with no farm details, and the person accepted a notice that names it.
    /// A sorter named in the settings but not available still ends on a working one.
    /// </summary>
    private async Task<List<(IAiProvider Provider, string Prompt)>> SortingOrderAsync(
        Guid userId, StructurerSelection selection, string systemPrompt, string? wordsOnlyPrompt, CancellationToken ct)
    {
        var order = new List<(IAiProvider Provider, string Prompt)>();
        foreach (var type in selection.Order)
        {
            if (!_providers.TryGetValue(type, out var provider) ||
                !provider.CanStructureTranscript(AiOperationType.VoiceToStructuredLog))
            {
                continue;
            }

            if (type != AiProviderType.OpenAI)
            {
                order.Add((provider, systemPrompt));
            }
            else if (wordsOnlyPrompt is not null && await AllowsOpenAiAsync(userId, ct))
            {
                order.Add((provider, wordsOnlyPrompt));
            }
        }

        if (order.Count == 0 && AnySorterButOpenAi() is { } any)
        {
            order.Add((any, systemPrompt));
        }

        return order;
    }

    /// <summary>
    /// Who reads THIS person's bill or sale-slip photo, in order. May be EMPTY, and then the photo is refused and sent nowhere.
    /// <list type="bullet">
    /// <item>Nobody at all for a person with no privacy notice on record (<see cref="AllowsAnyAiAsync"/>).</item>
    /// <item>With <c>Ai:Documents</c> naming readers (every appsettings file: OpenAI, then Gemini; founder, 2 Jan 2027: "Gemini as an
    /// OCR fallback ... for the OCR only"): exactly those, each only for a person whose notice says THAT company reads his photos
    /// (<see cref="MayReadPhotosOfAsync"/>). R17 review item 8: when none of them may read it, nobody does.</item>
    /// <item>With <c>Ai:Documents</c> naming nobody: the database row and then any other, as before 7 Dec (never OpenAI).</item>
    /// </list>
    /// </summary>
    private async Task<List<IAiProvider?>> PhotoReadersAsync(
        Guid userId, AiProviderConfig config, AiOperationType operation, string mimeType, CancellationToken ct)
    {
        var readers = new List<IAiProvider?>();
        if (!await AllowsAnyAiAsync(userId, ct))
        {
            return readers;
        }

        var named = documentOptions?.Value.ResolveReaders() ?? [];
        if (named.Count > 0)
        {
            foreach (var type in named)
            {
                if (!_providers.TryGetValue(type, out var provider) ||
                    !provider.CanHandle(operation) ||
                    !provider.CanReadImage(mimeType))
                {
                    continue;
                }

                if (await MayReadPhotosOfAsync(type, userId, ct))
                {
                    readers.Add(provider);
                }
            }

            return readers;
        }

        var primary = ResolveProvider(config.GetProviderForOperation(operation), operation);
        readers.Add(primary);
        if (ResolveFallbackProvider(primary?.ProviderType, operation) is { } fallback)
        {
            readers.Add(fallback);
        }

        return readers;
    }

    /// <summary>Does the notice this person accepted say that this company reads his photos? A company we never asked about: no.</summary>
    private async Task<bool> MayReadPhotosOfAsync(AiProviderType reader, Guid userId, CancellationToken ct) => reader switch
    {
        AiProviderType.OpenAI => await AllowsOpenAiAsync(userId, ct),
        AiProviderType.Gemini => openAiNotice is not null && await openAiNotice.AllowsGeminiForPhotosAsync(userId, ct),
        _ => false,
    };

    private IAiProvider? ResolveFallbackProvider(AiProviderType? primaryType, AiOperationType operation)
    {
        return _providers.Values.FirstOrDefault(provider =>
            provider.ProviderType != AiProviderType.OpenAI &&
            provider.CanHandle(operation) &&
            (!primaryType.HasValue || provider.ProviderType != primaryType.Value));
    }

    private CircuitBreaker GetBreaker(AiProviderType providerType, AiProviderConfig config)
    {
        return breakerRegistry.GetOrAdd(
            providerType,
            config.CircuitBreakerThreshold,
            TimeSpan.FromSeconds(config.CircuitBreakerResetSeconds));
    }

    // MaxRetries is interpreted as max attempts per provider execution path.
    private static int ResolveMaxAttemptsPerProvider(int configuredMaxRetries)
    {
        return Math.Clamp(configuredMaxRetries, MinProviderAttempts, MaxProviderAttempts);
    }

    private static TimeSpan GetRetryDelay(int completedAttemptCount)
    {
        var boundedExponent = Math.Clamp(completedAttemptCount - 1, 0, 4);
        var delayMs = RetryBaseDelayMs * (1 << boundedExponent);
        var boundedMs = Math.Clamp(delayMs, RetryBaseDelayMs, RetryMaxDelayMs);
        return TimeSpan.FromMilliseconds(boundedMs);
    }

    private static int ToLatencyMs(TimeSpan elapsed)
    {
        var milliseconds = elapsed.TotalMilliseconds;
        if (milliseconds <= 0)
        {
            return 0;
        }

        if (milliseconds >= int.MaxValue)
        {
            return int.MaxValue;
        }

        return (int)Math.Round(milliseconds, MidpointRounding.AwayFromZero);
    }

    /// <summary>
    /// spec: voice-instant-phase-a-2026-11-23 (Task 0) — the stopwatches of one two-stage voice call. Each stage's
    /// duration is written by the one task that runs it and read after every task is awaited, so no lock is needed.
    /// </summary>
    private sealed class VoiceStageClock
    {
        private readonly long _startedAt = Stopwatch.GetTimestamp();

        /// <summary>The raw-audio PUT (not the index bookkeeping after it).</summary>
        public TimeSpan S3 { get; set; }

        /// <summary>Speech-to-text.</summary>
        public TimeSpan Stt { get; set; }

        /// <summary>Sorting the transcript into the day's parts (retries included).</summary>
        public TimeSpan Struct { get; set; }

        /// <summary>Who sorted the transcript (the provider that answered last), the model it reported, and whether it was
        /// the backup. Null / false when no sorting stage ran.</summary>
        public string? StructProvider { get; set; }

        public string? StructModel { get; set; }

        public bool StructFallbackUsed { get; set; }

        /// <summary>Which path ran: see <see cref="VoiceStageTimings"/>. A call that never reaches the two-stage branch
        /// stays on the one-call path; the two-stage branch says so when it starts and says it again if it hands over.</summary>
        public string Path { get; set; } = VoiceStageTimings.OneCallPath;

        public VoiceStageTimings Snapshot() => new(
            ToLatencyMs(S3),
            ToLatencyMs(Stt),
            ToLatencyMs(Struct),
            ToLatencyMs(Stopwatch.GetElapsedTime(_startedAt)),
            Path,
            StructProvider,
            StructModel,
            StructFallbackUsed);
    }

    /// <summary>What speech-to-text came back with: its answer, or the exception it threw (never both).</summary>
    private sealed record SttOutcome(TranscribeResult? Result, Exception? Error);

    /// <summary>
    /// Speech-to-text, timed onto <paramref name="clock"/>. A failure other than cancellation comes back as
    /// <see cref="SttOutcome.Error"/> instead of throwing, so the call can run beside the raw-audio PUT without its
    /// failure tearing the PUT down; cancellation still throws, and it cancels both through the shared token.
    /// </summary>
    private static async Task<SttOutcome> TimedTranscribeAsync(
        ITranscriberProvider transcriber,
        byte[] payload,
        string mimeType,
        string languageHint,
        string mode,
        VoiceStageClock clock,
        CancellationToken ct)
    {
        var startedAt = Stopwatch.GetTimestamp();
        try
        {
            await using var transcribeStream = new MemoryStream(payload, writable: false);
            var result = await transcriber.TranscribeAsync(transcribeStream, mimeType, languageHint, mode, ct);
            return new SttOutcome(result, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new SttOutcome(null, ex);
        }
        finally
        {
            clock.Stt = Stopwatch.GetElapsedTime(startedAt);
        }
    }

    /// <summary>The raw-audio PUT, timed onto <paramref name="clock"/> whether it succeeds, fails or is cancelled.</summary>
    private async Task<RawBlobRef?> TimedPutRawBlobAsync(byte[] payload, string mimeType, VoiceStageClock clock, CancellationToken ct)
    {
        var startedAt = Stopwatch.GetTimestamp();
        try
        {
            return await TryPutRawBlobAsync(payload, mimeType, ct);
        }
        finally
        {
            clock.S3 = Stopwatch.GetElapsedTime(startedAt);
        }
    }

    // voice-rawblob-resilient-2026-06-10 — NON-FATAL cold-tier persistence.
    //
    // The raw-blob store is compliance/audit only (DPDP raw-voice retention).
    // A storage-infra failure (e.g. the AWSSDK.S3 v4 PutObject
    // SignatureDoesNotMatch regression on prod) MUST NOT fail the farmer's
    // voice/receipt parse — the model has already done the real work. Both
    // steps below are therefore non-fatal to the parse; Gemini/parse failures
    // still propagate through the normal attempt/fallback path.
    //
    // TWO STEPS, TWO try BLOCKS — corrected 2026-08-20. They used to share one
    // try, so a bookkeeping failure discarded an ALREADY-SUCCESSFUL PUT and
    // returned null. That is throwing away a true fact because a later step
    // failed, and it is the swallowed-failure pattern this branch exists to
    // remove:
    //
    //   PUT fails         -> nothing was stored -> null is TRUE. Unchanged.
    //   PUT ok, index bad -> the bytes ARE in the cold tier at that hash.
    //                        Return the ref and report the missing bookkeeping.
    //
    // Returning the ref here is also the better PRIVACY answer, which is the
    // non-obvious part. The blob is orphaned in S3 either way — returning null
    // never deleted anything, it only made the orphan invisible. Stamping the
    // real hash on the AiJob keeps it DISCOVERABLE, so a DPDP erasure request
    // can still reach it via ai_jobs.raw_input_ref instead of it sitting in the
    // bucket with nothing on record pointing at it.
    //
    // Nothing is fabricated by doing this: the hash is the digest of bytes that
    // are genuinely stored. What is lost in that window is the ref-count
    // lifecycle row and the subject linkage, and the ERROR log names the exact
    // query that lists the affected jobs rather than promising an observer.
    // (AiJob.Create normalizes null/empty rawInputRef, so null remains a valid
    // Phase-01 state for the PUT-failed case.)
    //
    // OperationCanceledException is re-thrown so request cancellation still
    // unwinds normally and is never masquerading as a "store failed" log.
    //
    // §P0.9 — subjectUserId is the data-subject linkage, persisted alongside
    // the ref-count row. It is the caller's authenticated userId, already in
    // scope at all three call sites; it is NEVER defaulted, guessed, or filled
    // with a placeholder. If a future caller genuinely has no subject it must
    // pass null, which records the blob as unowned rather than mislabelling it.
    private async Task<RawBlobRef?> TryPersistRawBlobAsync(byte[] payload, string mimeType, Guid subjectUserId, CancellationToken ct)
    {
        var blobRef = await TryPutRawBlobAsync(payload, mimeType, ct);
        return blobRef is null
            ? null
            : await TryIndexRawBlobAsync(blobRef, subjectUserId, ct);
    }

    // spec: voice-instant-phase-a-2026-11-23 (Task 4 / S4) — the two steps of TryPersistRawBlobAsync, split so the PUT
    // (a network call that touches no database) can run beside speech-to-text while the bookkeeping (a write on the
    // request's single DbContext, which speech-to-text also reads and writes for its transcript cache) runs on its
    // own once both are done. Two operations on one DbContext at the same moment throw, so the split is a correctness
    // line, not a style choice. Nothing about either step changed: same logs, same failure classes, same returns.
    private async Task<RawBlobRef?> TryPutRawBlobAsync(byte[] payload, string mimeType, CancellationToken ct)
    {
        // Step 1 — the PUT. If this fails, nothing was stored and null is the
        // truthful answer.
        try
        {
            using var blobStream = new MemoryStream(payload, writable: false);
            return await blobStore.PutAsync(blobStream, mimeType, ct);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "[raw-blob-store] PUT failed — voice parse continues without raw-audio retention; rawInputRef=null. Bucket={Bucket}",
                ColdTierBucketLabel);
            return null;
        }
    }

    private async Task<RawBlobRef> TryIndexRawBlobAsync(RawBlobRef blobRef, Guid subjectUserId, CancellationToken ct)
    {
        // Step 2 — bookkeeping, in its OWN try. Reaching here means the bytes
        // are in the cold tier at this hash; that is a fact about the world and
        // a bookkeeping failure does not un-store them.
        try
        {
            await shramSafalRepository.UpsertRawBlobIndexAsync(blobRef, subjectUserId, ct);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "[raw-blob-store] index/subject bookkeeping FAILED after a successful PUT. The audio IS stored at Sha256={Sha256} and rawInputRef is being stamped with it, but ssf.raw_blob_index and/or ssf.raw_blob_subjects has no row for it — so its ref-count lifecycle and its DPDP subject linkage are both missing. Find these with: SELECT j.raw_input_ref FROM ssf.ai_jobs j LEFT JOIN ssf.raw_blob_index i ON i.sha256 = j.raw_input_ref WHERE j.raw_input_ref IS NOT NULL AND i.sha256 IS NULL. Bucket={Bucket}",
                blobRef.Sha256,
                ColdTierBucketLabel);
        }

        return blobRef;
    }

    private static async Task<byte[]> ReadPayloadAsync(Stream stream, CancellationToken ct)
    {
        if (stream.CanSeek)
        {
            stream.Position = 0;
        }

        await using var memory = new MemoryStream();
        await stream.CopyToAsync(memory, ct);
        return memory.ToArray();
    }

    private static bool TryReturnCachedVoiceResult(
        AiJob? job,
        out (VoiceParseCanonicalResult Result, Guid JobId, AiProviderType ProviderUsed, bool FallbackUsed) cached,
        string? promptContentHash = null)
    {
        cached = default;

        if (job is null ||
            job.Status is not (AiJobStatus.Succeeded or AiJobStatus.FallbackSucceeded) ||
            string.IsNullOrWhiteSpace(job.NormalizedResultJson))
        {
            return false;
        }

        // DATA_PRINCIPLE_SPINE sub-phase 01.4 — preserve the cached job's
        // original prompt content hash when present (it lives on the AiJob's
        // Provenance), otherwise fall back to the current builder hash passed
        // in by the caller. The cached path returns immediately so the
        // downstream handler still gets a non-null hash to stamp.
        var cachedHash = job.Provenance?.PromptContentHash ?? promptContentHash;
        // Register S7: a stored "nothing heard" stays one when it is answered again (no confidence, nothing added). It
        // has no attempt; the only speech-to-text that gives this outcome is Sarvam's.
        var nothingHeard = IsStoredNothingHeard(job.NormalizedResultJson);
        // Register S6 (finding D10; doctrine P4): a stored answer that carries no confidence is answered again with none, not 0.75.
        var storedConfidence = nothingHeard ? null : TryReadJsonDecimal(job.NormalizedResultJson, "confidence");

        cached = (
            new VoiceParseCanonicalResult
            {
                Success = true,
                NormalizedJson = job.NormalizedResultJson,
                RawTranscript = TryReadJsonString(job.NormalizedResultJson, "fullTranscript"),
                OverallConfidence = nothingHeard ? 0m : storedConfidence ?? 0m,
                ConfidenceStated = nothingHeard || storedConfidence is not null,
                PromptContentHash = cachedHash,
                NothingHeard = nothingHeard
            },
            job.Id,
            job.Attempts.LastOrDefault(x => x.IsSuccess)?.Provider ?? (nothingHeard ? AiProviderType.Sarvam : AiProviderType.Gemini),
            job.Status == AiJobStatus.FallbackSucceeded);

        return true;
    }

    /// <summary>Is this stored result the fixed nothing-heard answer? Read by content: a jsonb column reorders and respaces it.</summary>
    private static bool IsStoredNothingHeard(string json) =>
        TryReadJsonString(json, "dayOutcome") == NothingHeardAnswer.DayOutcome &&
        TryReadJsonString(json, "summary") == NothingHeardAnswer.Summary &&
        TryReadJsonString(json, "fullTranscript") == string.Empty;

    private static string? TryReadJsonString(string json, string propertyName)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.TryGetProperty(propertyName, out var node) &&
                   node.ValueKind == JsonValueKind.String
                ? node.GetString()
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static decimal? TryReadJsonDecimal(string json, string propertyName)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (!document.RootElement.TryGetProperty(propertyName, out var node))
            {
                return null;
            }

            if (node.ValueKind == JsonValueKind.Number && node.TryGetDecimal(out var value))
            {
                if (value > 1m)
                {
                    value /= 100m;
                }

                return Math.Clamp(value, 0m, 1m);
            }

            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool IsEmptyJsonObject(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.ValueKind == JsonValueKind.Object &&
                   !document.RootElement.EnumerateObject().Any();
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private sealed record VoiceAttemptExecution(
        bool IsSuccess,
        VoiceParseCanonicalResult Result,
        AiProviderType ProviderUsed,
        AiFailureClass FailureClass,
        AiJobAttempt? Attempt)
    {
        public static VoiceAttemptExecution Succeeded(
            AiProviderType providerUsed,
            VoiceParseCanonicalResult result,
            AiJobAttempt attempt) =>
            new(true, result, providerUsed, AiFailureClass.None, attempt);

        public static VoiceAttemptExecution Failed(
            AiProviderType providerUsed,
            AiFailureClass failureClass,
            string? error,
            AiJobAttempt? attempt = null,
            VoiceParseCanonicalResult? providerResult = null) =>
            new(
                false,
                providerResult ?? new VoiceParseCanonicalResult { Success = false, Error = error },
                providerUsed,
                failureClass,
                attempt);
    }

    private sealed record ReceiptAttemptExecution(
        bool IsSuccess,
        ReceiptExtractCanonicalResult Result,
        AiProviderType ProviderUsed,
        AiFailureClass FailureClass,
        AiJobAttempt? Attempt)
    {
        public static ReceiptAttemptExecution Succeeded(
            AiProviderType providerUsed,
            ReceiptExtractCanonicalResult result,
            AiJobAttempt attempt) =>
            new(true, result, providerUsed, AiFailureClass.None, attempt);

        public static ReceiptAttemptExecution Failed(
            AiProviderType providerUsed,
            AiFailureClass failureClass,
            string? error,
            AiJobAttempt? attempt = null) =>
            new(
                false,
                new ReceiptExtractCanonicalResult { Success = false, Error = error },
                providerUsed,
                failureClass,
                attempt);
    }
}
