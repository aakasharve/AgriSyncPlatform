using ShramSafal.Domain.AI;

namespace ShramSafal.Infrastructure.AI.Fis;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "change the model for prayog sathi as well") -
/// who answers प्रयोग साथी, and who answers if that one fails. Bound from <c>Ai:Sathi</c>. Only OpenAI and Gemini are
/// connected here; naming nobody keeps the older behaviour (Gemini alone).
/// </summary>
public sealed class FisSathiOptions
{
    public const string SectionName = "Ai:Sathi";

    /// <summary><c>OpenAI</c> or <c>Gemini</c>. Empty = Gemini alone, as before.</summary>
    public string? Provider { get; set; }

    /// <summary>Who answers next, in order, comma separated. Empty or <c>None</c> = nobody.</summary>
    public string? Fallback { get; set; }

    /// <summary>The configured answerers in order; Gemini alone when the section names none that is connected.</summary>
    public IReadOnlyList<AiProviderType> ResolveAnswerers()
    {
        var named = VoiceStructurerOptions.ParseList(Provider).Any()
            ? VoiceStructurerOptions.ParseList($"{Provider},{Fallback}")
                .Where(type => type is AiProviderType.OpenAI or AiProviderType.Gemini)
                .ToList()
            : [];
        return named.Count > 0 ? named : [AiProviderType.Gemini];
    }
}
