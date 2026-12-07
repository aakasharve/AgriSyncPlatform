using System.Net.Http.Json;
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
using ShramSafal.Infrastructure.Integrations.Gemini;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Integrations.OpenAi;

/// <summary>
/// 7 Dec 2026 (founder: "connect Luna") — OpenAI's gpt-6-luna as a TRANSCRIPT sorter: the Marathi words Sarvam heard go in,
/// the structured log comes out. It never receives a recording or a photo (<see cref="CanHandle"/> is false for every
/// operation; <see cref="ParseVoiceAsync"/> refuses anything that is not text before reading it), so the key and the data it
/// sees are as small as they can be. The key stays on the server.
///
/// <para>
/// Same rules as the other sorters: the whole talk in one call (only a cut-off answer is split), every answer checked by
/// <see cref="AiAnswerInspector"/> (broken or self-contradicting = a failed call, one more try, then the backup sorter),
/// JSON mode, <c>store: false</c> so OpenAI does not keep the conversation, and one cross-border log row per call.
/// </para>
/// </summary>
internal sealed class OpenAiAiProvider : IAiProvider
{
    // Without a data-residency arrangement OpenAI processes in the United States; logged as such.
    private const string DestinationRegion = "us";
    private const string DestinationVendor = "OpenAI";

    /// <summary>The refusal for anything that is not text. "Unsupported": never retried, never handed on.</summary>
    internal const string AudioRefusedError = "Unsupported input: OpenAI sorts transcript text only and is never sent a recording.";

    /// <summary>Where the extra rule goes in the sorting prompt: after the irrelevant-input block it corrects.</summary>
    internal const string RuleAnchor = "- keep all operational arrays empty";

    internal const string NoWorkRule = """
        --- NO WORK TODAY IS A RECORD ---
        If the farmer says that no work was done today, that it was a holiday or a rest day, or that there was nothing to do
        on the farm, this is a real farm record, NOT irrelevant input: set dayOutcome = "NO_WORK_PLANNED" and keep the
        operational arrays empty. If something STOPPED planned work (rain, labour did not come, motor or power failure), set
        dayOutcome = "DISTURBANCE_RECORDED" instead. Never use IRRELEVANT_INPUT for either of these.
        """;

    private readonly OpenAiOptions _options;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly AiResponseNormalizer _responseNormalizer;
    private readonly ILogger<OpenAiAiProvider> _logger;
    private readonly IAdminDbContextFactory<ShramSafalDbContext> _adminDbFactory;
    private readonly int _structuringMaxParallel;

    public OpenAiAiProvider(
        IOptions<OpenAiOptions> options,
        IHttpClientFactory httpClientFactory,
        AiResponseNormalizer responseNormalizer,
        ILogger<OpenAiAiProvider> logger,
        IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory,
        IOptions<StructuringOptions>? structuringOptions = null)
    {
        _options = options.Value;
        _httpClientFactory = httpClientFactory;
        _responseNormalizer = responseNormalizer;
        _logger = logger;
        _adminDbFactory = adminDbFactory;
        _structuringMaxParallel = ChunkedStructuring.ResolveMaxParallel(
            structuringOptions?.Value.MaxParallel ?? ChunkedStructuring.DefaultMaxParallel);
    }

    public AiProviderType ProviderType => AiProviderType.OpenAI;

    // Never a recording, never a photo.
    public bool CanHandle(AiOperationType operation) => false;

    public bool CanStructureTranscript(AiOperationType operation) => operation is AiOperationType.VoiceToStructuredLog;

    public async Task<bool> HealthCheckAsync(CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return false;
        }

        try
        {
            var answer = await CreateResponseAsync("Answer in JSON.", "Reply with the JSON {\"ok\": true}", 64, ct);
            return answer.Error is null;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "OpenAI health check failed.");
            return false;
        }
    }

    public async Task<VoiceParseCanonicalResult> ParseVoiceAsync(
        Stream audioStream,
        string mimeType,
        string languageHint,
        string systemPrompt,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(mimeType) || !mimeType.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogError("OpenAI was asked to take a non-text input (mime={MimeType}); refused.", mimeType ?? "(none)");
            return new VoiceParseCanonicalResult { Success = false, Error = AudioRefusedError };
        }

        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return new VoiceParseCanonicalResult { Success = false, Error = "OpenAI API key is not configured." };
        }

        try
        {
            string transcript;
            using (var reader = new StreamReader(audioStream, leaveOpen: true))
            {
                transcript = (await reader.ReadToEndAsync(ct)).Trim();
            }

            if (string.IsNullOrWhiteSpace(transcript))
            {
                return new VoiceParseCanonicalResult { Success = false, Error = "OpenAI was given an empty transcript." };
            }

            var model = ResolveModelId();
            var isCorrection = CorrectionPromptData.IsCorrectionPrompt(systemPrompt);
            var isSortingPrompt = AiAnswerInspector.PromptAsksForDayOutcome(systemPrompt);
            var instructions = Adapt(systemPrompt, isSortingPrompt);

            var structured = await ChunkedStructuring.StructureAsync(
                transcript,
                segmentTokens: int.MaxValue, // the whole talk in one call; only a cut-off answer is split
                async (segment, segmentCt) =>
                {
                    var answer = await CreateResponseAsync(instructions, segment, ResolveMaxOutputTokens(), segmentCt);
                    if (answer.CutOff)
                    {
                        return SegmentAnswer.CutOffAnswer("OpenAI output was truncated at the max token limit.");
                    }

                    if (answer.Error is not null)
                    {
                        return SegmentAnswer.Failed(answer.Error, retryable: true);
                    }

                    var inspection = AiAnswerInspector.Inspect(GeminiJsonCleaner.Clean(answer.Text ?? string.Empty), isSortingPrompt);
                    AiAnswerInspector.Log(_logger, "OpenAI", model, inspection);
                    return inspection.IsUsable
                        ? SegmentAnswer.Ok(inspection.Text)
                        : SegmentAnswer.Failed(inspection.ErrorText, retryable: true);
                },
                _logger,
                ct,
                allowSplit: !isCorrection,
                maxParallel: _structuringMaxParallel);
            if (!structured.IsSuccess)
            {
                return new VoiceParseCanonicalResult { Success = false, Error = structured.Error };
            }

            var promptVersion = AiPromptLineage.ResolvePromptVersion(systemPrompt);
            var normalized = _responseNormalizer.NormalizeVoiceJson(
                GeminiJsonCleaner.Clean(structured.Content!),
                pipelineVersion: "openai-server-v1",
                promptVersion: promptVersion,
                serverTranscript: transcript,
                requireDayOutcome: isSortingPrompt);

            await LogCrossBorderTransferAsync(transcript.Length, ct);

            return new VoiceParseCanonicalResult
            {
                Success = true,
                ModelUsed = model,
                PromptVersion = promptVersion,
                NormalizedJson = normalized,
                RawTranscript = transcript,
                OverallConfidence = TryExtractConfidence(normalized) ?? 0.75m,
                StructuredParts = structured.Segments,
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "OpenAI ParseVoiceAsync failed.");
            return new VoiceParseCanonicalResult { Success = false, Error = ex.Message };
        }
    }

    public Task<ReceiptExtractCanonicalResult> ExtractReceiptAsync(Stream imageStream, string mimeType, string systemPrompt, CancellationToken ct = default) =>
        Task.FromResult(new ReceiptExtractCanonicalResult { Success = false, Error = "Unsupported input: OpenAI does not read photos here." });

    public Task<ReceiptExtractCanonicalResult> ExtractPattiAsync(Stream imageStream, string mimeType, string systemPrompt, CancellationToken ct = default) =>
        Task.FromResult(new ReceiptExtractCanonicalResult { Success = false, Error = "Unsupported input: OpenAI does not read photos here." });

    /// <summary>OpenAI's own copy of the sorting prompt: the shared text plus the one rule this model needs.</summary>
    private string Adapt(string systemPrompt, bool isSortingPrompt)
    {
        var text = systemPrompt;
        if (isSortingPrompt && _options.AddNoWorkRule)
        {
            var at = text.IndexOf(RuleAnchor, StringComparison.Ordinal);
            text = at < 0
                ? text + "\n\n" + NoWorkRule
                : text.Insert(at + RuleAnchor.Length, "\n\n" + NoWorkRule);
        }

        // JSON mode is only accepted when the input mentions JSON.
        return text.Contains("JSON", StringComparison.OrdinalIgnoreCase) ? text : text + "\nAnswer with one JSON object.";
    }

    private sealed record OpenAiAnswer(string? Text, string? Error, bool CutOff);

    private async Task<OpenAiAnswer> CreateResponseAsync(string instructions, string userText, int maxOutputTokens, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(_options.TimeoutSeconds <= 0 ? 60 : _options.TimeoutSeconds));
        var client = _httpClientFactory.CreateClient("OpenAiAiProvider");

        var body = new JsonObject
        {
            ["model"] = ResolveModelId(),
            ["input"] = new JsonArray(
                new JsonObject { ["role"] = "developer", ["content"] = instructions },
                new JsonObject { ["role"] = "user", ["content"] = userText }),
            ["reasoning"] = new JsonObject { ["effort"] = string.IsNullOrWhiteSpace(_options.ReasoningEffort) ? "none" : _options.ReasoningEffort.Trim() },
            ["text"] = new JsonObject { ["format"] = new JsonObject { ["type"] = "json_object" } },
            ["max_output_tokens"] = maxOutputTokens,
            ["store"] = false,
            ["prompt_cache_key"] = _options.PromptCacheKey,
        };
        if (!string.IsNullOrWhiteSpace(_options.ServiceTier))
        {
            body["service_tier"] = _options.ServiceTier.Trim();
        }

        var baseUrl = string.IsNullOrWhiteSpace(_options.BaseUrl) ? "https://api.openai.com/v1" : _options.BaseUrl.Trim().TrimEnd('/');
        using var request = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/responses") { Content = JsonContent.Create(body) };
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", _options.ApiKey);

        using var response = await client.SendAsync(request, timeout.Token);
        var payload = await response.Content.ReadAsStringAsync(timeout.Token);
        if (!response.IsSuccessStatusCode)
        {
            // The error handed on is the status alone: the failure classifier reads words, and a vendor sentence such as
            // "Unsupported parameter" would be taken for a bad INPUT and the note would never reach the backup sorter.
            _logger.LogWarning("OpenAI refused the call: status {Status}, code {Code}.", (int)response.StatusCode, ProviderErrorCode(payload));
            return new OpenAiAnswer(null, $"OpenAI call failed with status {(int)response.StatusCode}.", false);
        }

        using var document = JsonDocument.Parse(payload);
        var root = document.RootElement;
        LogUsage(root);

        if (root.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.String &&
            string.Equals(status.GetString(), "incomplete", StringComparison.OrdinalIgnoreCase))
        {
            return new OpenAiAnswer(null, null, CutOff: true);
        }

        var text = OutputText(root);
        return string.IsNullOrWhiteSpace(text)
            ? new OpenAiAnswer(null, "OpenAI did not return parseable content.", false)
            : new OpenAiAnswer(text, null, false);
    }

    private static string OutputText(JsonElement root)
    {
        if (!root.TryGetProperty("output", out var output) || output.ValueKind != JsonValueKind.Array)
        {
            return string.Empty;
        }

        var parts = new List<string>();
        foreach (var item in output.EnumerateArray())
        {
            if (!item.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (var part in content.EnumerateArray())
            {
                if (part.TryGetProperty("type", out var type) && type.GetString() == "output_text" &&
                    part.TryGetProperty("text", out var value) && value.ValueKind == JsonValueKind.String)
                {
                    parts.Add(value.GetString()!);
                }
            }
        }

        return string.Concat(parts);
    }

    private void LogUsage(JsonElement root)
    {
        if (!root.TryGetProperty("usage", out var usage) || usage.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        static string Count(JsonElement node, string name) =>
            node.ValueKind == JsonValueKind.Object && node.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
                ? value.GetRawText()
                : "n/a";

        var input = usage.TryGetProperty("input_tokens_details", out var inputDetails) ? inputDetails : default;
        var output = usage.TryGetProperty("output_tokens_details", out var outputDetails) ? outputDetails : default;
        _logger.LogInformation(
            "OpenAI sorting call, model {Model}: promptTokens={PromptTokens} cachedTokens={CachedTokens} answerTokens={AnswerTokens} thinkingTokens={ThinkingTokens}.",
            ResolveModelId(),
            Count(usage, "input_tokens"),
            Count(input, "cached_tokens"),
            Count(usage, "output_tokens"),
            Count(output, "reasoning_tokens"));
    }

    /// <summary>OpenAI's short error code (for example insufficient_quota). Never its sentence: that can echo part of the key.</summary>
    private static string ProviderErrorCode(string payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            if (document.RootElement.TryGetProperty("error", out var error) && error.ValueKind == JsonValueKind.Object)
            {
                foreach (var name in new[] { "code", "type" })
                {
                    if (error.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String)
                    {
                        return value.GetString()!;
                    }
                }
            }
        }
        catch (JsonException)
        {
            // not JSON: the status alone is logged
        }

        return "unknown";
    }

    private static decimal? TryExtractConfidence(string normalizedJson)
    {
        try
        {
            using var document = JsonDocument.Parse(normalizedJson);
            return document.RootElement.TryGetProperty("confidence", out var confidence) &&
                   confidence.ValueKind == JsonValueKind.Number && confidence.TryGetDecimal(out var number)
                ? Math.Clamp(number > 1m ? number / 100m : number, 0m, 1m)
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private string ResolveModelId() =>
        string.IsNullOrWhiteSpace(_options.StructurerModelId) ? OpenAiOptions.DefaultStructurerModelId : _options.StructurerModelId.Trim();

    private int ResolveMaxOutputTokens() => _options.MaxOutputTokens <= 0 ? 16_000 : Math.Min(_options.MaxOutputTokens, 128_000);

    /// <summary>One row per successful outbound call, best effort: a failed log write never loses the farmer's answer.</summary>
    private async Task LogCrossBorderTransferAsync(long sizeBytes, CancellationToken ct)
    {
        try
        {
            await using var db = await _adminDbFactory.CreateAsync("openai_cross_border_log", SystemActor.CrossBorderLoggerUserId, ct);
            db.CrossBorderTransfers.Add(CrossBorderTransfer.Create(
                region: DestinationRegion,
                vendor: DestinationVendor,
                payloadClass: "voice_transcript",
                sourceAiJobId: null,
                farmId: null,
                consentKid: null,
                size: sizeBytes));
            await db.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Cross-border transfer log write failed (vendor={Vendor}).", DestinationVendor);
        }
    }
}
