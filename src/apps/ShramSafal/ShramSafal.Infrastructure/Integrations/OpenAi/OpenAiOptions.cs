namespace ShramSafal.Infrastructure.Integrations.OpenAi;

/// <summary>
/// 7 Dec 2026 (founder: "connect Luna") — OpenAI as a transcript sorter. Bound from <c>OpenAI</c>; the key can also come from
/// the <c>OPENAI_API_KEY</c> environment variable, which wins. Why this model, and the rule for changing it:
/// docs/ai/MODEL-SELECTION.md and docs/ai/MODEL-EVALUATION-RULE.md.
/// </summary>
public sealed class OpenAiOptions
{
    public const string SectionName = "OpenAI";
    public const string DefaultStructurerModelId = "gpt-6-luna";

    public string ApiKey { get; set; } = string.Empty;
    public string BaseUrl { get; set; } = "https://api.openai.com/v1";
    public string StructurerModelId { get; set; } = DefaultStructurerModelId;

    /// <summary>"none" in the pilot: sorting is extraction; thinking costs money and time (7 Dec test: 56 vs 57 of 60).</summary>
    public string ReasoningEffort { get; set; } = "none";

    /// <summary>The answer cap (gpt-6-luna allows 128,000). A cut-off answer is split in half, never kept truncated.</summary>
    public int MaxOutputTokens { get; set; } = 16_000;

    public int TimeoutSeconds { get; set; } = 60;

    /// <summary>
    /// OpenAI's paid faster lane ("Fast mode"): set to "priority". Empty sends nothing and pays the standard price. It is
    /// twice the price per token, so it stays empty until the founder says so (7 Dec timing: docs/ai/evaluations).
    /// </summary>
    public string ServiceTier { get; set; } = string.Empty;

    /// <summary>One stable key so the long fixed instructions are served from OpenAI's prompt cache.</summary>
    public string PromptCacheKey { get; set; } = "shramsafal-sorting";

    /// <summary>
    /// Adds the "no work today is a record" rule to OpenAI's copy of the sorting prompt only (the shared prompt is not changed):
    /// without it Luna filed "आज काम नाही" as irrelevant talk (7 Dec: 49 of 60, with it 56 of 60).
    /// </summary>
    public bool AddNoWorkRule { get; set; } = true;
}
