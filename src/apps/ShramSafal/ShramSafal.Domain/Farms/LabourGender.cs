namespace ShramSafal.Domain.Farms;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov finding D6) — the gender WORD a crew was named by ("बायका" is
/// <c>female</c>, "गडी" is <c>male</c>), exactly as the phone holds it (<c>LabourEvent.gender</c>, the AI answer's <c>gender</c>). It is a label the
/// farmer's own sentence gave the row and nothing more: the per-gender COUNTS stay <c>MaleCount</c> / <c>FemaleCount</c> as stated, the headcount is never
/// derived from it and it never changes a reported quantity (doctrine P7).
///
/// <para><b>Why it is kept.</b> The first sync replaced the phone's labour row with the server's shape, which had nowhere to hold the word: a crew of
/// women with no stated count came back with no gender at all. <see cref="Normalize"/> is tolerant and never throws (P9): anything it does not know is
/// <c>null</c> ("not stated"), never a guess (P4).</para>
/// </summary>
public static class LabourGender
{
    public const string Male = "male";
    public const string Female = "female";
    public const string Mixed = "mixed";
    public const string Unknown = "unknown";

    /// <summary>The four values, in the order the phone's AI contract lists them.</summary>
    public static readonly IReadOnlyList<string> All = [Male, Female, Mixed, Unknown];

    /// <summary>The canonical value for what was sent (any case), or <c>null</c> when it is blank or not one of the four.</summary>
    public static string? Normalize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        return raw.Trim().ToLowerInvariant() switch
        {
            Male => Male,
            Female => Female,
            Mixed => Mixed,
            Unknown => Unknown,
            _ => null,
        };
    }
}
