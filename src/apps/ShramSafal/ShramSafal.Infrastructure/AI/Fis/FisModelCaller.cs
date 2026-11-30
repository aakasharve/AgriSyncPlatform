using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;
using ShramSafal.Infrastructure.Integrations.Gemini;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; Global Constraints "Model"; STOP condition 1)

/// <summary>
/// One प्रयोग साथी text call to <see cref="GeminiOptions.StructurerModelId"/> (gemini-3.5-flash-lite) through the <c>"GeminiAiProvider"</c> named
/// HttpClient. The request carries JSON mode, <c>thinkingConfig.thinkingLevel</c> and <c>maxOutputTokens</c>, and NEVER a thinking budget or a
/// response schema: Gemini 3.5 Flash-Lite refuses a zero budget, and the keys are enforced by the prompt and <see cref="FisNormaliser"/>.
/// The key goes in the <c>x-goog-api-key</c> header, never the URL. Never throws for a provider failure: it answers not-ok with a reason.
/// </summary>
internal sealed class FisModelCaller(IHttpClientFactory httpClientFactory, IOptions<GeminiOptions> options)
{
    public const string HttpClientName = "GeminiAiProvider";
    public const string DefaultThinkingLevel = "low";

    private readonly GeminiOptions _options = options.Value;

    public string ModelId => string.IsNullOrWhiteSpace(_options.StructurerModelId) ? GeminiOptions.DefaultStructurerModelId : _options.StructurerModelId;

    /// <summary>The same clamp as <c>GeminiAiProvider.ResolveStructurerMaxOutputTokens</c>: 0 or less is the default, never above the ceiling.</summary>
    public static int MaxOutputTokens(GeminiOptions o) =>
        o.StructurerMaxOutputTokens <= 0
            ? GeminiOptions.DefaultStructurerMaxOutputTokens
            : Math.Min(o.StructurerMaxOutputTokens, GeminiOptions.StructurerMaxOutputTokensCeiling);

    public async Task<(bool Ok, string? Json, string? Error)> CallAsync(string systemPrompt, string userText, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            return (false, null, "Gemini API key is not configured.");
        }

        var seconds = _options.StructurerTimeoutSeconds <= 0 ? GeminiOptions.DefaultStructurerTimeoutSeconds : _options.StructurerTimeoutSeconds;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(seconds));

        try
        {
            var client = httpClientFactory.CreateClient(HttpClientName);
            var baseUrl = _options.BaseUrl.TrimEnd('/');
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/models/{Uri.EscapeDataString(ModelId)}:generateContent")
            {
                Content = JsonContent.Create(BuildBody(systemPrompt, userText, _options)),
            };
            request.Headers.Add("x-goog-api-key", _options.ApiKey);

            using var response = await client.SendAsync(request, timeout.Token);
            var body = await response.Content.ReadAsStringAsync(timeout.Token);
            if (!response.IsSuccessStatusCode)
            {
                return (false, null, $"Gemini call failed with status {(int)response.StatusCode}.");
            }

            return ExtractText(body);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return (false, null, "Gemini call timed out.");
        }
        catch (HttpRequestException ex)
        {
            return (false, null, $"Gemini call failed: {ex.Message}");
        }
    }

    /// <summary>The request body. Public to the tests through InternalsVisibleTo.</summary>
    internal static JsonObject BuildBody(string systemPrompt, string userText, GeminiOptions o) => new()
    {
        ["systemInstruction"] = new JsonObject { ["parts"] = new JsonArray(new JsonObject { ["text"] = systemPrompt }) },
        ["contents"] = new JsonArray(new JsonObject
        {
            ["role"] = "user",
            ["parts"] = new JsonArray(new JsonObject { ["text"] = userText }),
        }),
        ["generationConfig"] = new JsonObject
        {
            ["responseMimeType"] = "application/json",
            ["temperature"] = (double)o.Temperature,
            ["maxOutputTokens"] = MaxOutputTokens(o),
            ["thinkingConfig"] = new JsonObject
            {
                ["thinkingLevel"] = string.IsNullOrWhiteSpace(o.StructurerThinkingLevel) ? DefaultThinkingLevel : o.StructurerThinkingLevel.Trim(),
            },
        },
    };

    private static (bool Ok, string? Json, string? Error) ExtractText(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            if (!document.RootElement.TryGetProperty("candidates", out var candidates) || candidates.ValueKind != JsonValueKind.Array)
            {
                return (false, null, "Gemini returned no candidates.");
            }

            foreach (var candidate in candidates.EnumerateArray())
            {
                if (candidate.TryGetProperty("finishReason", out var reason) &&
                    string.Equals(reason.GetString(), "MAX_TOKENS", StringComparison.OrdinalIgnoreCase))
                {
                    return (false, null, "Gemini output was truncated at the max token limit.");
                }

                if (!candidate.TryGetProperty("content", out var content) || !content.TryGetProperty("parts", out var parts))
                {
                    continue;
                }

                var text = string.Concat(parts.EnumerateArray()
                    .Where(p => !(p.TryGetProperty("thought", out var t) && t.ValueKind == JsonValueKind.True))
                    .Select(p => p.TryGetProperty("text", out var x) ? x.GetString() : null));
                if (!string.IsNullOrWhiteSpace(text))
                {
                    return (true, text.Trim(), null);
                }
            }

            return (false, null, "Gemini did not return parseable content.");
        }
        catch (JsonException)
        {
            return (false, null, "Gemini returned a body that is not JSON.");
        }
    }
}
