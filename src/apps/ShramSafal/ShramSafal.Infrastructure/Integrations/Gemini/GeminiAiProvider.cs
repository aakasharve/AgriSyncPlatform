using System.Globalization;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.BuildingBlocks.Auditing;
using AgriSync.BuildingBlocks.Persistence;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Privacy;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Integrations.Gemini;

internal sealed class GeminiAiProvider : IAiProvider
{
    // DATA_PRINCIPLE_SPINE 05.6 — destination metadata for cross-border
    // log rows. Region is the Gemini default routing region (Google does
    // not pin AgriSync's traffic to ap-south-1; until a SoR shipping
    // contract exists, conservatively log us-central1). Vendor matches
    // the DpaRecord.VendorName for the join Phase 08 export aggregates.
    private const string DestinationRegion = "us-central1";
    private const string DestinationVendor = "Google_Gemini";

    private readonly GeminiOptions _options;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly AiResponseNormalizer _responseNormalizer;
    private readonly ILogger<GeminiAiProvider> _logger;
    private readonly IAdminDbContextFactory<ShramSafalDbContext> _adminDbFactory;
    private readonly int _structuringMaxParallel;

    public GeminiAiProvider(
        IOptions<GeminiOptions> optionsAccessor,
        IHttpClientFactory httpClientFactory,
        AiResponseNormalizer responseNormalizer,
        ILogger<GeminiAiProvider> logger,
        IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory,
        // spec: voice-instant-phase-a-2026-11-23 (Task 5) — optional: absent means the old 2 parts at once.
        IOptions<StructuringOptions>? structuringOptions = null)
    {
        _structuringMaxParallel = ChunkedStructuring.ResolveMaxParallel(
            structuringOptions?.Value.MaxParallel ?? ChunkedStructuring.DefaultMaxParallel);
        _options = (optionsAccessor ?? throw new ArgumentNullException(nameof(optionsAccessor))).Value;
        _httpClientFactory = httpClientFactory ?? throw new ArgumentNullException(nameof(httpClientFactory));
        _responseNormalizer = responseNormalizer ?? throw new ArgumentNullException(nameof(responseNormalizer));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        _adminDbFactory = adminDbFactory ?? throw new ArgumentNullException(nameof(adminDbFactory));
    }

    // Keep the old primary-ctor-style identifier names reachable to
    // existing method bodies without a large diff. The 05.6 change
    // converted from a primary constructor (where parameter names act
    // as fields) to an explicit ctor so the 5th dependency
    // (IAdminDbContextFactory) could carry the descriptive comment
    // block on the cross-border-log responsibility. Method bodies
    // continue to address the dependencies by their old short names.
    private IHttpClientFactory httpClientFactory => _httpClientFactory;
    private AiResponseNormalizer responseNormalizer => _responseNormalizer;
    private ILogger<GeminiAiProvider> logger => _logger;

    public AiProviderType ProviderType => AiProviderType.Gemini;

    // 23 Nov 2026, founder's order: Gemini never receives a voice RECORDING, as primary, as transcriber or as fallback.
    // The orchestrator resolves every audio path through CanHandle, so answering false for VoiceToStructuredLog keeps
    // Gemini out of all of them at once. Bills (receipts) and sale slips (patti) stay on Gemini: they are photos.
    public bool CanHandle(AiOperationType operation)
    {
        return operation is AiOperationType.ReceiptToExpenseItems
            or AiOperationType.PattiImageToSaleData;
    }

    // 28 Nov 2026, founder's sorting-model decision for the pilot: Gemini MAY sort the transcript Sarvam Saaras heard
    // (text in, JSON out). That is a different question from CanHandle: the orchestrator asks it only when it needs a
    // sorter, and hands the answer nothing but text/plain. ParseVoiceAsync below refuses anything else on its own, so even
    // a wrong routing could not send a recording to Google.
    public bool CanStructureTranscript(AiOperationType operation)
    {
        return operation is AiOperationType.VoiceToStructuredLog;
    }

    /// <summary>The answer to anything that is not text. Says "unsupported" so the failure is never retried or handed on.</summary>
    internal const string AudioRefusedError =
        "Unsupported input: Gemini sorts transcript text only and is never sent a recording.";

    public async Task<bool> HealthCheckAsync(CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return false;
        }

        try
        {
            using var timeout = CreateTimeoutToken(ct);
            var client = httpClientFactory.CreateClient("GeminiAiProvider");

            var requestBody = new
            {
                contents = new[]
                {
                    new
                    {
                        role = "user",
                        parts = new[] { new { text = "ping" } }
                    }
                },
                generationConfig = new
                {
                    responseMimeType = "text/plain",
                    temperature = 0.0m,
                    maxOutputTokens = 8
                }
            };

            using var request = new HttpRequestMessage(HttpMethod.Post, BuildGenerateContentUrl(ResolveStructurerModelId()))
            {
                Content = JsonContent.Create(requestBody)
            };

            using var response = await client.SendAsync(request, timeout.Token);
            return response.IsSuccessStatusCode;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Gemini health check failed.");
            return false;
        }
    }

    /// <summary>
    /// Sorts a TRANSCRIPT into the structured log: text in, JSON out. 28 Nov 2026 (founder's decision for the pilot):
    /// this is the ONLY voice work Gemini does. Speech-to-text stays on Sarvam Saaras, and a recording is refused here,
    /// before anything is read, built or sent (see <see cref="AudioRefusedError"/>).
    ///
    /// <para>
    /// <b>One call per talk.</b> The whole transcript goes in a single call: the model takes a million tokens in and the
    /// answer cap is <see cref="GeminiOptions.StructurerMaxOutputTokens"/>, so the blind pieces the 4,096-token Sarvam
    /// answer cap forced (accuracy risk D6-2) do not apply. Only an answer that is actually CUT OFF at the cap is split
    /// in half and retried, by <see cref="ChunkedStructuring"/>, and that is logged. A failed call gets one more try
    /// there; after that the orchestrator hands the transcript to the backup sorter.
    /// </para>
    /// </summary>
    public async Task<VoiceParseCanonicalResult> ParseVoiceAsync(
        Stream audioStream,
        string mimeType,
        string languageHint,
        string systemPrompt,
        CancellationToken ct = default)
    {
        // Never audio. Checked first: before the key, before the stream is touched.
        if (string.IsNullOrWhiteSpace(mimeType) ||
            !mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogError(
                "Gemini was asked to take a non-text input (mime={MimeType}); refused. Gemini only sorts transcript text, never a recording.",
                mimeType ?? "(none)");
            return new VoiceParseCanonicalResult
            {
                Success = false,
                Error = AudioRefusedError
            };
        }

        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return new VoiceParseCanonicalResult
            {
                Success = false,
                Error = "Gemini API key is not configured."
            };
        }

        try
        {
            string rawTranscript;
            using (var reader = new StreamReader(audioStream, leaveOpen: true))
            {
                rawTranscript = (await reader.ReadToEndAsync(ct)).Trim();
            }

            if (string.IsNullOrWhiteSpace(rawTranscript))
            {
                return new VoiceParseCanonicalResult
                {
                    Success = false,
                    Error = "Gemini was given an empty transcript."
                };
            }

            var modelId = ResolveStructurerModelId();
            var userParts = new List<object> { new { text = rawTranscript } };

            // A correction ("बदला") is never split: its block asks for whole buckets, which pieces would repeat.
            var isCorrection = CorrectionPromptData.IsCorrectionPrompt(systemPrompt);
            // 28 Nov 2026 (CTO scope add): a sorting prompt asks for a dayOutcome. Only then is a day outcome required of the
            // answer and the enforced response schema sent (the verification prompt has its own, different answer).
            var isSortingPrompt = AiAnswerInspector.PromptAsksForDayOutcome(systemPrompt);
            JsonElement? responseSchema = isSortingPrompt && _options.StructurerResponseSchema
                ? StructurerResponseSchema.Json
                : null;
            var geminiCalls = 0;
            var structured = await ChunkedStructuring.StructureAsync(
                rawTranscript,
                // The whole talk in one call: no planned split. Only a cut-off answer is split in half (allowSplit).
                segmentTokens: int.MaxValue,
                async (segment, segmentCt) =>
                {
                    Interlocked.Increment(ref geminiCalls);
                    var part = await GenerateContentAsync(
                        systemPrompt,
                        [new { text = segment }],
                        modelId,
                        segmentCt,
                        responseSchema,
                        structurer: true);
                    if (part.Success)
                    {
                        // The enforced schema makes a broken answer rare, not impossible. An answer that cannot be used (not
                        // JSON, empty, a key repeated with a different value, no day outcome) is a FAILED call, never a day:
                        // it gets the one more try below, and after that the backup sorter. A key repeated with the same
                        // value is dropped. Both are logged with the provider name so they can be counted.
                        var inspection = AiAnswerInspector.Inspect(GeminiJsonCleaner.Clean(part.Content ?? string.Empty), isSortingPrompt);
                        AiAnswerInspector.Log(logger, "Gemini", modelId, inspection);
                        return inspection.IsUsable
                            ? SegmentAnswer.Ok(inspection.Text)
                            : SegmentAnswer.Failed(inspection.ErrorText, retryable: true);
                    }

                    // A truncated answer is split in half (fix pass 2); anything else gets one more try.
                    return part.Error?.Contains("truncated", StringComparison.OrdinalIgnoreCase) == true
                        ? SegmentAnswer.CutOffAnswer(part.Error)
                        : SegmentAnswer.Failed(part.Error, retryable: true);
                },
                logger,
                ct,
                allowSplit: !isCorrection,
                maxParallel: _structuringMaxParallel);
            if (!structured.IsSuccess)
            {
                return new VoiceParseCanonicalResult { Success = false, Error = structured.Error };
            }

            logger.LogInformation(
                "Gemini sorted a transcript of ~{SpokenTokens} tokens in {Calls} call(s), {Parts} part(s), model {Model}.",
                StructuringBudget.EstimateTokens(rawTranscript),
                geminiCalls,
                structured.Segments,
                modelId);

            var cleaned = GeminiJsonCleaner.Clean(structured.Content!);
            var promptVersion = AiPromptLineage.ResolvePromptVersion(systemPrompt);
            // The server holds the transcript and the model does not repeat it (PLR lane V-1).
            var normalized = responseNormalizer.NormalizeVoiceJson(
                cleaned,
                promptVersion: promptVersion,
                serverTranscript: rawTranscript,
                requireDayOutcome: isSortingPrompt);
            // Register S6 (audit 29 Nov, finding D10; doctrine P4) - no confidence stated is "no number", never 0.75.
            var confidence = TryExtractConfidence(normalized);

            // DATA_PRINCIPLE_SPINE 05.6 — append one row per successful outbound Gemini call. The payload is the
            // transcript text; there is no audio path any more.
            await LogCrossBorderTransferAsync(
                payloadClass: "voice_transcript",
                sizeBytes: EstimateUserPartsSize(userParts),
                sourceAiJobId: null,
                farmId: null,
                consentKid: null,
                ct: ct);

            return new VoiceParseCanonicalResult
            {
                Success = true,
                ModelUsed = modelId,
                PromptVersion = promptVersion,
                NormalizedJson = normalized,
                RawTranscript = rawTranscript,
                OverallConfidence = confidence ?? 0m,
                ConfidenceStated = confidence is not null,
                StructuredParts = structured.Segments,
            };
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Gemini ParseVoiceAsync failed.");
            return new VoiceParseCanonicalResult
            {
                Success = false,
                Error = ex.Message
            };
        }
    }

    public async Task<ReceiptExtractCanonicalResult> ExtractReceiptAsync(
        Stream imageStream,
        string mimeType,
        string systemPrompt,
        CancellationToken ct = default)
    {
        return await ExtractImageAsync(
            imageStream,
            mimeType,
            systemPrompt,
            BuildReceiptResponseSchema(),
            LooksMeaningfulReceiptResult,
            payloadClass: "receipt_ocr",
            ct);
    }

    public async Task<ReceiptExtractCanonicalResult> ExtractPattiAsync(
        Stream imageStream,
        string mimeType,
        string systemPrompt,
        CancellationToken ct = default)
    {
        return await ExtractImageAsync(
            imageStream,
            mimeType,
            systemPrompt,
            BuildPattiResponseSchema(),
            LooksMeaningfulPattiResult,
            payloadClass: "patti_ocr",
            ct);
    }

    private async Task<ReceiptExtractCanonicalResult> ExtractImageAsync(
        Stream imageStream,
        string mimeType,
        string systemPrompt,
        JsonElement responseJsonSchema,
        Func<string, bool> hasMeaningfulResult,
        string payloadClass,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return new ReceiptExtractCanonicalResult
            {
                Success = false,
                Error = "Gemini API key is not configured."
            };
        }

        try
        {
            var base64 = await ReadAsBase64Async(imageStream, ct);
            var userParts = new List<object>
            {
                new
                {
                    inlineData = new
                    {
                        mimeType = string.IsNullOrWhiteSpace(mimeType) ? "image/jpeg" : mimeType,
                        data = base64
                    }
                }
            };

            var generated = await GenerateContentAsync(
                systemPrompt,
                userParts,
                ResolveOcrModelId(),
                ct,
                responseJsonSchema,
                thinkingBudget: 0);
            if (!generated.Success)
            {
                return new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = generated.Error
                };
            }

            var cleaned = GeminiJsonCleaner.Clean(generated.Content!);
            var normalized = responseNormalizer.NormalizeGenericJson(cleaned);
            if (!hasMeaningfulResult(normalized))
            {
                return new ReceiptExtractCanonicalResult
                {
                    Success = false,
                    Error = "Gemini returned an empty structured extraction."
                };
            }

            // DATA_PRINCIPLE_SPINE 05.6 — append one row per successful
            // image extraction (receipt or patti). Decoded base64 length
            // ≈ 3/4 of the base64 string length. The number is an
            // estimate; the column is documented as "approximate".
            await LogCrossBorderTransferAsync(
                payloadClass: payloadClass,
                sizeBytes: (base64?.Length ?? 0) * 3L / 4L,
                sourceAiJobId: null,
                farmId: null,
                consentKid: null,
                ct: ct);

            return new ReceiptExtractCanonicalResult
            {
                Success = true,
                ModelUsed = ResolveOcrModelId(),
                NormalizedJson = normalized,
                OverallConfidence = TryExtractConfidence(normalized) ?? 0.70m
            };
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Gemini image extraction failed.");
            return new ReceiptExtractCanonicalResult
            {
                Success = false,
                Error = ex.Message
            };
        }
    }

    // Phase 3 (VOICE_LATENCY_PIPELINE_V2 §7 Task 3.3) — streaming variant of
    // ParseVoice for text transcripts. Calls Gemini's :streamGenerateContent
    // SSE endpoint and yields the raw text chunks as they arrive. The caller
    // (AiOrchestrator.ParseVoiceStreamAsync) is responsible for piping these
    // chunks through PartialJsonParser to surface field-complete events.
    public async IAsyncEnumerable<string> ParseVoiceStreamAsync(
        string transcript,
        string systemPrompt,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            throw new InvalidOperationException("Gemini API key is not configured.");
        }

        // 28 Nov 2026 — the streaming parse is the same sorting step (text in, JSON out), so it takes the same limits.
        using var timeout = CreateTimeoutToken(ct, ResolveStructurerTimeoutSeconds());
        var client = httpClientFactory.CreateClient("GeminiAiProvider");

        JsonElement? streamSchema = AiAnswerInspector.PromptAsksForDayOutcome(systemPrompt) && _options.StructurerResponseSchema
            ? StructurerResponseSchema.Json
            : null;
        var generationConfig = BuildGenerationConfig(structurer: true, thinkingBudget: null, responseJsonSchema: streamSchema);

        var requestBody = new JsonObject
        {
            ["systemInstruction"] = JsonSerializer.SerializeToNode(new
            {
                parts = new[] { new { text = systemPrompt } }
            }),
            ["contents"] = JsonSerializer.SerializeToNode(new[]
            {
                new
                {
                    role = "user",
                    parts = new[] { new { text = transcript ?? string.Empty } }
                }
            }),
            ["generationConfig"] = generationConfig
        };

        using var request = new HttpRequestMessage(HttpMethod.Post, BuildStreamGenerateContentUrl(ResolveStructurerModelId()))
        {
            Content = JsonContent.Create(requestBody)
        };

        using var response = await client.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            timeout.Token);

        if (!response.IsSuccessStatusCode)
        {
            var errorBody = await response.Content.ReadAsStringAsync(timeout.Token);
            var message = TryExtractProviderError(errorBody)
                          ?? $"Gemini stream call failed with status {(int)response.StatusCode}.";
            throw new HttpRequestException(message);
        }

        // DATA_PRINCIPLE_SPINE 05.6 — outbound transfer occurred when
        // the request hit Gemini (response.IsSuccessStatusCode == true).
        // Log once per stream open; we don't redo it as chunks arrive
        // because the "transfer" is the upload, not the download.
        // payload bytes ≈ transcript length (the upload body is mostly
        // the system prompt + the user transcript; conservatively log
        // transcript only — system prompt is template, not PII).
        await LogCrossBorderTransferAsync(
            payloadClass: "voice_transcript_stream",
            sizeBytes: transcript?.Length ?? 0,
            sourceAiJobId: null,
            farmId: null,
            consentKid: null,
            ct: ct);

        await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        using var reader = new StreamReader(stream);

        while (await reader.ReadLineAsync(timeout.Token) is { } line)
        {
            timeout.Token.ThrowIfCancellationRequested();

            if (line.Length == 0 || !line.StartsWith("data: ", StringComparison.Ordinal))
            {
                continue;
            }

            var payload = line["data: ".Length..];
            if (string.Equals(payload, "[DONE]", StringComparison.Ordinal))
            {
                yield break;
            }

            var text = TryExtractStreamChunkText(payload);
            if (!string.IsNullOrEmpty(text))
            {
                yield return text;
            }
        }
    }

    private static string? TryExtractStreamChunkText(string payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            if (!document.RootElement.TryGetProperty("candidates", out var candidates) ||
                candidates.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            foreach (var candidate in candidates.EnumerateArray())
            {
                if (!candidate.TryGetProperty("content", out var content) ||
                    content.ValueKind != JsonValueKind.Object ||
                    !content.TryGetProperty("parts", out var parts) ||
                    parts.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (var part in parts.EnumerateArray())
                {
                    if (part.ValueKind == JsonValueKind.Object &&
                        part.TryGetProperty("text", out var textNode) &&
                        textNode.ValueKind == JsonValueKind.String)
                    {
                        return textNode.GetString();
                    }
                }
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }

    private string BuildStreamGenerateContentUrl(string model)
    {
        var baseUrl = string.IsNullOrWhiteSpace(_options.BaseUrl)
            ? "https://generativelanguage.googleapis.com/v1beta"
            : _options.BaseUrl.Trim().TrimEnd('/');

        return $"{baseUrl}/models/{Uri.EscapeDataString(model)}:streamGenerateContent?alt=sse&key={Uri.EscapeDataString(_options.ApiKey)}";
    }

    private async Task<(bool Success, string? Content, string? Error)> GenerateContentAsync(
        string systemPrompt,
        List<object> userParts,
        string modelId,
        CancellationToken ct,
        JsonElement? responseJsonSchema = null,
        int? thinkingBudget = null,
        bool structurer = false)
    {
        // The sorting step has its own, shorter deadline (so a stuck call reaches the Sarvam backup in about a minute).
        using var timeout = CreateTimeoutToken(ct, structurer ? ResolveStructurerTimeoutSeconds() : null);
        var client = httpClientFactory.CreateClient("GeminiAiProvider");

        var generationConfig = BuildGenerationConfig(structurer, thinkingBudget, responseJsonSchema);

        var requestBody = new JsonObject
        {
            ["systemInstruction"] = JsonSerializer.SerializeToNode(new
            {
                parts = new[] { new { text = systemPrompt } }
            }),
            ["contents"] = JsonSerializer.SerializeToNode(new[]
            {
                new
                {
                    role = "user",
                    parts = userParts
                }
            }),
            ["generationConfig"] = generationConfig
        };

        using var request = new HttpRequestMessage(HttpMethod.Post, BuildGenerateContentUrl(modelId))
        {
            Content = JsonContent.Create(requestBody)
        };

        using var response = await client.SendAsync(request, timeout.Token);
        var body = await response.Content.ReadAsStringAsync(timeout.Token);

        if (!response.IsSuccessStatusCode)
        {
            var message = TryExtractProviderError(body) ??
                          $"Gemini call failed with status {(int)response.StatusCode}.";
            return (false, null, message);
        }

        if (structurer)
        {
            LogUsage(modelId, body);
        }

        var generation = ExtractGenerationResult(body);
        if (string.Equals(generation.FinishReason, "MAX_TOKENS", StringComparison.OrdinalIgnoreCase))
        {
            return (false, null, "Gemini output was truncated at the max token limit.");
        }

        var generatedText = generation.Text;
        if (string.IsNullOrWhiteSpace(generatedText))
        {
            return (false, null, "Gemini did not return parseable content.");
        }

        return (true, generatedText, null);
    }

    /// <summary>
    /// The request's <c>generationConfig</c>. Always JSON mode (<c>responseMimeType: application/json</c>: the model can
    /// only answer in valid JSON). A response schema is sent only where a caller gives one (bills and sale slips). The
    /// sorting step (<paramref name="structurer"/>) gets its own answer cap and its thinking setting (off in the pilot).
    /// </summary>
    private JsonObject BuildGenerationConfig(bool structurer, int? thinkingBudget, JsonElement? responseJsonSchema)
    {
        var generationConfig = new JsonObject
        {
            ["responseMimeType"] = "application/json",
            ["temperature"] = JsonValue.Create(_options.Temperature),
            ["maxOutputTokens"] = structurer ? ResolveStructurerMaxOutputTokens() : _options.MaxTokens
        };

        if (responseJsonSchema.HasValue)
        {
            generationConfig["responseJsonSchema"] = JsonNode.Parse(responseJsonSchema.Value.GetRawText());
        }

        if (structurer)
        {
            // A level and a budget cannot both be sent. The level (Gemini 3 models) wins when set; a negative budget
            // sends neither, which is the model's own default.
            if (!string.IsNullOrWhiteSpace(_options.StructurerThinkingLevel))
            {
                generationConfig["thinkingConfig"] = new JsonObject
                {
                    ["thinkingLevel"] = _options.StructurerThinkingLevel.Trim().ToLowerInvariant()
                };
            }
            else if (_options.StructurerThinkingBudget >= 0)
            {
                generationConfig["thinkingConfig"] = new JsonObject
                {
                    ["thinkingBudget"] = _options.StructurerThinkingBudget
                };
            }
        }
        else if (thinkingBudget.HasValue)
        {
            // Only the bill/patti reading passes a budget. Models that refuse a budget of 0 (Gemini 3.x Flash-Lite) are
            // configured with OcrThinkingLevel instead; then the level is sent and the budget never is.
            if (!string.IsNullOrWhiteSpace(_options.OcrThinkingLevel))
            {
                generationConfig["thinkingConfig"] = new JsonObject
                {
                    ["thinkingLevel"] = _options.OcrThinkingLevel.Trim().ToLowerInvariant()
                };
            }
            else
            {
                generationConfig["thinkingConfig"] = new JsonObject
                {
                    ["thinkingBudget"] = thinkingBudget.Value
                };
            }
        }

        return generationConfig;
    }

    /// <summary>
    /// One line per sorting call with the token counts Gemini reports, so the real-key check can SEE whether the fixed
    /// prompt was served from Gemini's automatic (implicit) cache (<c>cachedContentTokenCount</c> above 0) and how many
    /// thinking tokens were spent. Nothing here is estimated; a count the API did not send reads "n/a".
    /// </summary>
    private void LogUsage(string modelId, string responseBody)
    {
        try
        {
            using var document = JsonDocument.Parse(responseBody);
            if (!document.RootElement.TryGetProperty("usageMetadata", out var usage) ||
                usage.ValueKind != JsonValueKind.Object)
            {
                logger.LogInformation("Gemini sorting call, model {Model}: the API sent no usage figures.", modelId);
                return;
            }

            static string Count(JsonElement usageNode, string name) =>
                usageNode.TryGetProperty(name, out var node) && node.ValueKind == JsonValueKind.Number
                    ? node.GetRawText()
                    : "n/a";

            logger.LogInformation(
                "Gemini sorting call, model {Model}: promptTokens={PromptTokens} cachedTokens={CachedTokens} answerTokens={AnswerTokens} thinkingTokens={ThinkingTokens}.",
                modelId,
                Count(usage, "promptTokenCount"),
                Count(usage, "cachedContentTokenCount"),
                Count(usage, "candidatesTokenCount"),
                Count(usage, "thoughtsTokenCount"));
        }
        catch (JsonException)
        {
            // Usage is a diagnostic only; a body that does not parse here is handled by ExtractGenerationResult.
        }
    }

    private string BuildGenerateContentUrl(string model)
    {
        var baseUrl = string.IsNullOrWhiteSpace(_options.BaseUrl)
            ? "https://generativelanguage.googleapis.com/v1beta"
            : _options.BaseUrl.Trim().TrimEnd('/');

        return $"{baseUrl}/models/{Uri.EscapeDataString(model)}:generateContent?key={Uri.EscapeDataString(_options.ApiKey)}";
    }

    private string ResolveStructurerModelId()
    {
        return ResolveModelId(_options.StructurerModelId, GeminiOptions.DefaultStructurerModelId);
    }

    private string ResolveOcrModelId()
    {
        return ResolveModelId(_options.OcrModelId, GeminiOptions.DefaultOcrModelId);
    }

    private int ResolveStructurerMaxOutputTokens()
    {
        return _options.StructurerMaxOutputTokens <= 0
            ? GeminiOptions.DefaultStructurerMaxOutputTokens
            : Math.Min(_options.StructurerMaxOutputTokens, GeminiOptions.StructurerMaxOutputTokensCeiling);
    }

    private int ResolveStructurerTimeoutSeconds()
    {
        return _options.StructurerTimeoutSeconds <= 0
            ? GeminiOptions.DefaultStructurerTimeoutSeconds
            : _options.StructurerTimeoutSeconds;
    }

    private static string ResolveModelId(string? configured, string fallback)
    {
        return string.IsNullOrWhiteSpace(configured)
            ? fallback
            : configured.Trim();
    }

    private CancellationTokenSource CreateTimeoutToken(CancellationToken ct, int? seconds = null)
    {
        var timeoutSeconds = seconds ?? (_options.TimeoutSeconds <= 0 ? 30 : _options.TimeoutSeconds);
        var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
        linked.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        return linked;
    }

    private static async Task<string> ReadAsBase64Async(Stream stream, CancellationToken ct)
    {
        if (stream.CanSeek)
        {
            stream.Position = 0;
        }

        await using var memory = new MemoryStream();
        await stream.CopyToAsync(memory, ct);
        return Convert.ToBase64String(memory.ToArray());
    }

    private static (string? Text, string? FinishReason) ExtractGenerationResult(string responseBody)
    {
        try
        {
            using var document = JsonDocument.Parse(responseBody);

            if (!document.RootElement.TryGetProperty("candidates", out var candidates) ||
                candidates.ValueKind != JsonValueKind.Array)
            {
                return (null, null);
            }

            foreach (var candidate in candidates.EnumerateArray())
            {
                var finishReason = candidate.TryGetProperty("finishReason", out var finishReasonNode) &&
                                   finishReasonNode.ValueKind == JsonValueKind.String
                    ? finishReasonNode.GetString()
                    : null;

                if (!candidate.TryGetProperty("content", out var content) ||
                    content.ValueKind != JsonValueKind.Object ||
                    !content.TryGetProperty("parts", out var parts) ||
                    parts.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (var part in parts.EnumerateArray())
                {
                    if (part.ValueKind == JsonValueKind.Object &&
                        part.TryGetProperty("text", out var textNode) &&
                        textNode.ValueKind == JsonValueKind.String)
                    {
                        return (textNode.GetString(), finishReason);
                    }
                }
            }
        }
        catch (JsonException)
        {
            return (null, null);
        }

        return (null, null);
    }

    private static string? TryExtractProviderError(string responseBody)
    {
        try
        {
            using var document = JsonDocument.Parse(responseBody);
            if (!document.RootElement.TryGetProperty("error", out var errorNode) ||
                errorNode.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            if (errorNode.TryGetProperty("message", out var messageNode) &&
                messageNode.ValueKind == JsonValueKind.String)
            {
                return messageNode.GetString();
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }

    private static decimal? TryExtractConfidence(string normalizedJson)
    {
        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            if (!document.RootElement.TryGetProperty("confidence", out var confidence))
            {
                return null;
            }

            if (confidence.ValueKind == JsonValueKind.Number && confidence.TryGetDecimal(out var number))
            {
                if (number > 1m)
                {
                    number /= 100m;
                }

                return Math.Clamp(number, 0m, 1m);
            }

            if (confidence.ValueKind == JsonValueKind.String &&
                decimal.TryParse(confidence.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
            {
                if (parsed > 1m)
                {
                    parsed /= 100m;
                }

                return Math.Clamp(parsed, 0m, 1m);
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }

    private static string? TryExtractString(string normalizedJson, string propertyName)
    {
        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            if (document.RootElement.TryGetProperty(propertyName, out var node) &&
                node.ValueKind == JsonValueKind.String)
            {
                return node.GetString();
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }

    internal static JsonElement BuildReceiptResponseSchema()
    {
        const string schema = """
        {
          "type": "object",
          "properties": {
            "success": { "type": "boolean" },
            "confidence": { "type": "number" },
            "vendorName": { "type": ["string", "null"] },
            "vendorPhone": { "type": ["string", "null"] },
            "date": { "type": ["string", "null"] },
            "lineItems": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "name": { "type": "string" },
                  "quantity": { "type": ["number", "null"] },
                  "unit": { "type": ["string", "null"] },
                  "unitPrice": { "type": ["number", "null"] },
                  "totalAmount": { "type": ["number", "null"] },
                  "suggestedCategory": {
                    "type": "string",
                    "enum": [
                      "FERTILIZER",
                      "PESTICIDE",
                      "FUNGICIDE",
                      "SEEDS_PLANTS",
                      "IRRIGATION",
                      "LABOUR",
                      "MACHINERY_RENTAL",
                      "FUEL",
                      "TRANSPORT",
                      "PACKAGING",
                      "ELECTRICITY",
                      "EQUIPMENT_REPAIR",
                      "MISC"
                    ]
                  },
                  "confidence": { "type": "number" }
                },
                "required": [ "name", "suggestedCategory", "confidence" ]
              }
            },
            "subtotal": { "type": "number" },
            "discount": { "type": "number" },
            "tax": { "type": "number" },
            "grandTotal": { "type": "number" },
            "suggestedScope": {
              "type": "string",
              "enum": [ "PLOT", "CROP", "FARM", "UNKNOWN" ]
            },
            "suggestedCropName": { "type": ["string", "null"] },
            "rawTextExtracted": { "type": ["string", "null"] },
            "warnings": {
              "type": "array",
              "items": { "type": "string" }
            }
          },
          "required": [
            "success",
            "confidence",
            "lineItems",
            "subtotal",
            "discount",
            "tax",
            "grandTotal",
            "suggestedScope",
            "warnings"
          ]
        }
        """;

        return JsonSerializer.Deserialize<JsonElement>(schema);
    }

    internal static JsonElement BuildPattiResponseSchema()
    {
        const string schema = """
        {
          "type": "object",
          "properties": {
            "date": { "type": ["string", "null"] },
            "pattiNumber": { "type": ["string", "null"] },
            "buyerName": { "type": ["string", "null"] },
            "items": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "gradeRaw": { "type": "string" },
                  "quantity": { "type": ["number", "null"] },
                  "unit": { "type": ["string", "null"] },
                  "rate": { "type": ["number", "null"] },
                  "amount": { "type": ["number", "null"] }
                },
                "required": [ "gradeRaw" ]
              }
            },
            "deductions": {
              "type": "object",
              "properties": {
                "commission": { "type": "number" },
                "transport": { "type": "number" },
                "other": { "type": "number" }
              }
            },
            "grossTotal": { "type": "number" },
            "netAmount": { "type": "number" },
            "confidence": { "type": "number" }
          },
          "required": [ "items", "deductions", "grossTotal", "netAmount" ]
        }
        """;

        return JsonSerializer.Deserialize<JsonElement>(schema);
    }

    internal static bool LooksMeaningfulReceiptResult(string normalizedJson)
    {
        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            var root = document.RootElement;

            if (root.TryGetProperty("lineItems", out var items) &&
                items.ValueKind == JsonValueKind.Array &&
                items.GetArrayLength() > 0)
            {
                return true;
            }

            if (root.TryGetProperty("grandTotal", out var grandTotal) &&
                grandTotal.ValueKind == JsonValueKind.Number &&
                grandTotal.TryGetDecimal(out var total) &&
                total > 0m)
            {
                return true;
            }

            if (root.TryGetProperty("vendorName", out var vendorName) &&
                vendorName.ValueKind == JsonValueKind.String &&
                !string.IsNullOrWhiteSpace(vendorName.GetString()))
            {
                return true;
            }

            return root.TryGetProperty("rawTextExtracted", out var rawText) &&
                   rawText.ValueKind == JsonValueKind.String &&
                   !string.IsNullOrWhiteSpace(rawText.GetString());
        }
        catch (JsonException)
        {
            return false;
        }
    }

    internal static bool LooksMeaningfulPattiResult(string normalizedJson)
    {
        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            var root = document.RootElement;

            if (root.TryGetProperty("items", out var items) &&
                items.ValueKind == JsonValueKind.Array &&
                items.GetArrayLength() > 0)
            {
                return true;
            }

            if (root.TryGetProperty("netAmount", out var netAmount) &&
                netAmount.ValueKind == JsonValueKind.Number &&
                netAmount.TryGetDecimal(out var amount) &&
                amount > 0m)
            {
                return true;
            }

            return root.TryGetProperty("buyerName", out var buyerName) &&
                   buyerName.ValueKind == JsonValueKind.String &&
                   !string.IsNullOrWhiteSpace(buyerName.GetString());
        }
        catch (JsonException)
        {
            return false;
        }
    }

    /// <summary>
    /// DATA_PRINCIPLE_SPINE 05.6 — append one row to
    /// <c>ssf.cross_border_transfers</c> via the admin context factory
    /// (the table has no RLS per OQ-5; the factory bypasses RLS by
    /// design + writes an audit-event-elevation row for the open).
    /// </summary>
    /// <remarks>
    /// <para>
    /// <b>Why admin factory not a regular DbContext.</b> See OQ-2
    /// verdict — Gemini calls happen in scopes that do not always carry
    /// a tenant claim (CoVe reverify path, orchestrator background
    /// retries). The admin factory accepts the missing-tenant invariant
    /// and stamps <c>SystemActor.CrossBorderLoggerUserId</c> on the
    /// audit-events trail so every cross-border log row has a paired
    /// admin-elevation audit row queryable from
    /// <c>WHERE actor_user_id = '…fffe'</c>.
    /// </para>
    /// <para>
    /// <b>Failure handling.</b> The write is best-effort — a database
    /// failure here MUST NOT bring down the Gemini happy path
    /// (rollback semantics would discard a successful AI response the
    /// caller already has in hand). Catch + log; do not rethrow.
    /// </para>
    /// </remarks>
    private async Task LogCrossBorderTransferAsync(
        string payloadClass,
        long sizeBytes,
        Guid? sourceAiJobId,
        Guid? farmId,
        string? consentKid,
        CancellationToken ct)
    {
        try
        {
            await using var db = await _adminDbFactory.CreateAsync(
                "gemini_cross_border_log",
                SystemActor.CrossBorderLoggerUserId,
                ct);
            db.CrossBorderTransfers.Add(CrossBorderTransfer.Create(
                region: DestinationRegion,
                vendor: DestinationVendor,
                payloadClass: payloadClass,
                sourceAiJobId: sourceAiJobId,
                farmId: farmId,
                consentKid: consentKid,
                size: sizeBytes));
            await db.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            // Best-effort — see remarks. A failed cross-border log row
            // should NOT take down the Gemini response that the caller
            // already received successfully. Phase 08 export will
            // surface holes in the log as a data-integrity warning.
            logger.LogWarning(
                ex,
                "Cross-border transfer log write failed (payloadClass={PayloadClass}, sizeBytes={SizeBytes}). Gemini response remains valid for the caller.",
                payloadClass,
                sizeBytes);
        }
    }

    /// <summary>
    /// Estimate the payload size of a Gemini <c>userParts</c> array for
    /// the cross-border log column. The exact upload body size includes
    /// JSON framing too, but the column is documented as approximate;
    /// summing the dominant content (text strings + decoded base64) is
    /// sufficient for the audit purpose.
    /// </summary>
    private static long EstimateUserPartsSize(IReadOnlyCollection<object> userParts)
    {
        long total = 0;
        foreach (var part in userParts)
        {
            // Anonymous-type reflection: probe the two shapes the
            // caller builds (new { text = ... } and new { inlineData
            // = new { mimeType, data } }). Defensive over the property
            // graph — any deviation falls through to a zero
            // contribution rather than throwing.
            var type = part.GetType();
            var textProp = type.GetProperty("text");
            if (textProp?.GetValue(part) is string textValue)
            {
                total += textValue.Length;
                continue;
            }

            var inlineDataProp = type.GetProperty("inlineData");
            var inlineData = inlineDataProp?.GetValue(part);
            if (inlineData is not null)
            {
                var dataProp = inlineData.GetType().GetProperty("data");
                if (dataProp?.GetValue(inlineData) is string base64)
                {
                    // base64 → ~3/4 raw bytes.
                    total += base64.Length * 3L / 4L;
                }
            }
        }

        return total;
    }
}
