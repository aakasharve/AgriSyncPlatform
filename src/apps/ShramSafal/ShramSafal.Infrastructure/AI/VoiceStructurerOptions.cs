using ShramSafal.Domain.AI;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// 28 Nov 2026 (founder's sorting-model decision for the pilot) — who SORTS the transcript, and who sorts it if the first
/// choice fails. Bound from <c>Ai:Structurer</c>. Which MODEL each provider uses stays that provider's own setting
/// (<c>OpenAI:StructurerModelId</c>, <c>Gemini:StructurerModelId</c>, <c>Sarvam:ChatModel</c>): see <c>docs/ai/MODEL-SELECTION.md</c>.
///
/// <para>
/// <b>Scope.</b> Only the sorting step: Marathi transcript text in, structured log JSON out. Speech-to-text is not
/// chosen here and is always Sarvam Saaras; Gemini is never handed a recording (it answers
/// <c>IAiProvider.CanHandle(voice) = false</c>, and <c>GeminiAiProvider.ParseVoiceAsync</c> refuses anything that is
/// not <c>text/*</c>).
/// </para>
///
/// <para>
/// <b>Wins over the database.</b> <c>ssf.ai_provider_configs.structurer_provider</c> (set to Sarvam by migration
/// <c>20261124090000</c>) still exists and is what the orchestrator reads when this section names no provider. When
/// <see cref="Provider"/> is set, it is the one that decides, so the pilot needs no migration and a rollback is a
/// settings change (<c>Ai__Structurer__Provider=Sarvam</c>) plus a restart. The admin page that edits the database
/// column is a post-pilot item and does not override this setting.
/// </para>
/// </summary>
public sealed class VoiceStructurerOptions
{
    public const string SectionName = "Ai:Structurer";

    /// <summary>The words that mean "no sorter" / "no backup" in <see cref="Fallback"/>.</summary>
    public const string None = "None";

    /// <summary><c>OpenAI</c>, <c>Gemini</c> or <c>Sarvam</c>. Empty = the database row decides.</summary>
    public string? Provider { get; set; }

    /// <summary>
    /// Who sorts the transcript if <see cref="Provider"/> times out, answers 5xx, or still gives an unusable answer after
    /// its own retry: one name, or several in order separated by commas, each tried once. <c>OpenAI</c>, <c>Gemini</c> or
    /// <c>Sarvam</c>; <c>None</c> = no backup. Empty = no backup either; the shipped settings name <c>Gemini,Sarvam</c>.
    /// </summary>
    public string? Fallback { get; set; }

    /// <summary>The sorting provider: this section's <see cref="Provider"/> when it names a known provider, else the database row's.</summary>
    public AiProviderType ResolveProvider(string? databaseRowProvider, AiProviderType defaultWhenUnknown) =>
        TryParse(Provider, out var configured)
            ? configured
            : TryParse(databaseRowProvider, out var fromRow) ? fromRow : defaultWhenUnknown;

    /// <summary>The first backup sorter, or null when none is configured.</summary>
    public AiProviderType? ResolveFallback(AiProviderType primary) =>
        ResolveFallbacks(primary) is [var first, ..] ? first : null;

    /// <summary>The backup sorters in order, without <paramref name="primary"/>, repeats or names that mean nothing.</summary>
    public IReadOnlyList<AiProviderType> ResolveFallbacks(AiProviderType primary) =>
        ParseList(Fallback).Where(type => type != primary).ToList();

    /// <summary>A comma separated list of provider names, in order, each once. Unknown names and <c>None</c> are skipped.</summary>
    internal static IEnumerable<AiProviderType> ParseList(string? raw) =>
        (raw ?? string.Empty)
            .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Where(name => TryParse(name, out _))
            .Select(name => Enum.Parse<AiProviderType>(name, ignoreCase: true))
            .Distinct();

    private static bool TryParse(string? raw, out AiProviderType type)
    {
        type = default;
        return !string.IsNullOrWhiteSpace(raw) &&
               !string.Equals(raw.Trim(), None, StringComparison.OrdinalIgnoreCase) &&
               Enum.TryParse(raw.Trim(), ignoreCase: true, out type) &&
               Enum.IsDefined(type);
    }
}
