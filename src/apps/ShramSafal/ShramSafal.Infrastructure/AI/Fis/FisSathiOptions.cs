using ShramSafal.Domain.AI;

namespace ShramSafal.Infrastructure.AI.Fis;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "change the model for prayog sathi as well") -
/// who answers प्रयोग साथी. Bound from <c>Ai:Sathi</c>. D-224 (founder, 14 Dec 2026: "ignore the gemini we are going forward
/// with open ai and sarvam"): only OpenAI answers here. A Gemini named in the setting is ignored, and naming nobody means nobody.
/// </summary>
public sealed class FisSathiOptions
{
    public const string SectionName = "Ai:Sathi";

    /// <summary><c>OpenAI</c>. Empty or <c>None</c> = nobody.</summary>
    public string? Provider { get; set; }

    /// <summary>Who answers next, in order, comma separated. Empty or <c>None</c> = nobody. Only OpenAI counts.</summary>
    public string? Fallback { get; set; }

    /// <summary>The configured answerers in order: OpenAI or nobody. Empty when the section names no provider.</summary>
    public IReadOnlyList<AiProviderType> ResolveAnswerers() =>
        VoiceStructurerOptions.ParseList(Provider).Any()
            ? VoiceStructurerOptions.ParseList($"{Provider},{Fallback}").Where(type => type == AiProviderType.OpenAI).ToList()
            : [];
}
