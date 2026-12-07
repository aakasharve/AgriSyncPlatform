using ShramSafal.Domain.AI;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: test OpenAI on bill reading in the pilot) -
/// who READS a bill or sale-slip photo, and who reads it if that one fails. Bound from <c>Ai:Documents</c>. Naming no
/// <see cref="Provider"/> keeps the older behaviour (the database row, and never OpenAI).
/// </summary>
public sealed class DocumentReaderOptions
{
    public const string SectionName = "Ai:Documents";

    /// <summary><c>OpenAI</c> or <c>Gemini</c>. Empty = the database row decides, as before.</summary>
    public string? Provider { get; set; }

    /// <summary>Who reads it next, in order, comma separated. Empty or <c>None</c> = nobody.</summary>
    public string? Fallback { get; set; }

    /// <summary>The configured readers in order; empty when no <see cref="Provider"/> is named.</summary>
    public IReadOnlyList<AiProviderType> ResolveReaders() =>
        VoiceStructurerOptions.ParseList(Provider).Any()
            ? VoiceStructurerOptions.ParseList($"{Provider},{Fallback}").ToList()
            : [];
}
