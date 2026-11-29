using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1 round 9; doctrine P8) - his doubt is part of what
/// he said. Live, "पाणी कमी पडतंय असं वाटतंय" (I feel the water is falling short) came back with <c>textCleaned</c>
/// "पाणी कमी पडत आहे" (the water is falling short): a feeling was cleaned into a fact, and <c>textCleaned</c> is what the
/// screens show.
///
/// <para>For every observation: when its <c>textRaw</c> (his words) holds a hedge word - वाटतंय, असं वाटतं, असेल, कदाचित, बहुतेक,
/// दिसतंय and their forms - and <c>textCleaned</c> has lost any of them, <c>textCleaned</c> becomes <c>textRaw</c>. His own
/// words are the cleanest text there is. Nothing else on the row is touched, and a row with no <c>textRaw</c> is left alone
/// (there is nothing of his to put back).</para>
/// </summary>
internal static partial class ObservationHedgeGuard
{
    // "it seems / I feel / it may be / perhaps / probably / it looks like".
    private static readonly HashSet<string> Hedges = new(StringComparer.Ordinal)
    {
        "वाटतंय", "वाटतय", "वाटतं", "वाटते", "वाटतेय", "वाटत", "वाटलं", "वाटले", "वाटला", "वाटली",
        "असेल", "असतील", "असावं", "असावे", "असावा", "असावी", "असावेत", "असणार",
        "कदाचित", "बहुतेक", "बहुधा", "दिसतंय", "दिसतय", "दिसतेय", "दिसतायत", "दिसतंयत",
        "maybe", "perhaps", "probably", "seems",
    };

    public static void Apply(JsonObject root)
    {
        if (root["observations"] is not JsonArray observations)
        {
            return;
        }

        foreach (var note in observations.OfType<JsonObject>())
        {
            var raw = ReadString(note["textRaw"]);
            var cleaned = ReadString(note["textCleaned"]);
            if (raw.Trim().Length == 0 || cleaned.Trim().Length == 0)
            {
                continue;
            }

            if (LostAHedge(raw, cleaned))
            {
                note["textCleaned"] = raw;
            }
        }
    }

    /// <summary>Does <paramref name="raw"/> hold a hedge word that <paramref name="cleaned"/> no longer has? Exposed for the tests.</summary>
    internal static bool LostAHedge(string raw, string cleaned)
    {
        var kept = Tokens(cleaned).ToHashSet(StringComparer.Ordinal);
        return Tokens(raw).Any(token => Hedges.Contains(token) && !kept.Contains(token));
    }

    private static IEnumerable<string> Tokens(string text) =>
        TokenSplit().Split(text.ToLowerInvariant()).Where(t => t.Length > 0);

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s : string.Empty;

    // Letters, combining marks and digits make a word (the Devanagari vowel signs are marks; \w would cut the word in two).
    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex TokenSplit();
}
