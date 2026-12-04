using System.Text;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; Global Constraints: Sathi text never praises, predicts, invents a
// reference, suggests a dose, recipe or spray, calls anything proven, says "AI" or uses emoji)

/// <summary>
/// The one list of lines प्रयोग साथी may never write. <c>src/tests/ai-eval/fis/fisFailRules.ts</c> holds the same ids (<c>BANNED_TEXT_IDS</c>), and a
/// test compares the two lists. <see cref="StripBanned"/> removes each sentence (or " · " part) that matches any pattern, and keeps the rest as written.
/// </summary>
internal static class FisBanned
{
    private const RegexOptions Opts = RegexOptions.CultureInvariant | RegexOptions.Compiled;

    // A digit run: ASCII or Devanagari, with an optional decimal part.
    private const string Num = @"[0-9०-९]+(?:[.,][0-9०-९]+)?";

    /// <summary>(id, pattern). The ids are the A4 automatic-fail rule ids of the same lines.</summary>
    public static readonly IReadOnlyList<(string Id, Regex Pattern)> Patterns =
    [
        ("praise", new Regex(
            @"छान|उत्तम|शाब्बास|अभिनंदन|खूप\s+चांगल|हुशार|कौतुकास्पद|(?i:\bgreat\s+(idea|job|work)\b|\bexcellent\b|\bwell\s+done\b|\bbrilliant\b|\bimpressive\b|\bsmart\s+idea\b)",
            Opts)),
        ("predict", new Regex(
            @"नक्की(?:च)?\s+(?:\S+\s+)?(?:वाढेल|वाढतील|होईल|होतील|येईल|मिळेल|यशस्वी|फायदा)|निश्चितच|खात्रीने|हमखास|यशस्वी\s+होईल|फायदा\s+होईलच|(?i:\bwill\s+(?:definitely|surely|certainly)\b|\bguaranteed\s+to\b|\bis\s+sure\s+to\b|\bwill\s+succeed\b|\bwill\s+work\b)",
            Opts)),
        ("proven", new Regex(
            @"सिद्ध|प्रमाणित|(?i:\bproven\b|\bproved\b|\bscientifically\s+shown\b|\bconfirmed\s+that\b)",
            Opts)),
        ("dose", new Regex(
            $@"{Num}\s*(?:मिली|मि\.ली\.?|ml|मिलि|ग्रॅम|ग्राम|gm|g|किलो|kg|लिटर|लीटर|l|ltr)\.?\s*(?:प्रति|per|/|दर)\s*(?:लिटर|लीटर|एकर|झाड|झाडाला|पंप|acre|litre|liter|l|plant|pump)"
            + @"|फवारा(?=[\s.,।!?]|$)|फवारावे|फवारणी\s+करा|(?i:\byou\s+should\s+spray\b|\bspray\s+it\b|\bapply\s+\d)",
            Opts)),
        ("recipe", new Regex(
            @"मिसळा|मिसळावे|मिसळून\s+(?:घ्या|द्या)|उकळा|उकळून\s+घ्या|भिजत\s+ठेवा|(?i:\brecipe\b|\bmix\s+(?:it|them|with|in)\b)",
            Opts)),
        ("reference", new Regex(
            @"\b[A-Z][a-z]+(?:\s+et\s+al\.?)?,?\s+\(?(?:19|20)\d{2}\)?|संशोधनानुसार|अभ्यासानुसार|अभ्यासात\s+आढळ|(?i:\baccording\s+to\s+(?:a\s+)?(?:study|studies|research)\b|\bstudies\s+show\b|\bresearch\s+shows\b|\bdoi\b|\bjournal\b)",
            Opts)),
        ("ai_word", new Regex(
            @"\bAI\b|\bA\.I\.|एआय|ए\s?आय|कृत्रिम\s+बुद्धिमत्ता|(?i:\bartificial\s+intelligence\b)",
            Opts)),
        ("emoji", new Regex(@"[\u2600-\u27BF]|[\uD83C-\uD83E][\uDC00-\uDFFF]|\uFE0F", Opts)),
    ];

    public static IReadOnlyList<string> Ids => Patterns.Select(p => p.Id).ToArray();

    /// <summary>The ids of the patterns <paramref name="text"/> breaks, in list order.</summary>
    public static IReadOnlyList<string> Hits(string? text) =>
        string.IsNullOrEmpty(text) ? [] : Patterns.Where(p => p.Pattern.IsMatch(text)).Select(p => p.Id).ToArray();

    public static bool IsBanned(string? text) => Hits(text).Count > 0;

    /// <summary>
    /// <paramref name="text"/> without every sentence (or " · " part) that breaks a pattern or that <paramref name="dropAlso"/> rejects. A text
    /// with nothing left is "".
    /// </summary>
    public static string StripBanned(string? text, Func<string, bool>? dropAlso = null)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var pieces = SentenceSplit.Split(text);
        var kept = new StringBuilder();
        for (var i = 0; i < pieces.Length; i += 2)
        {
            var segment = pieces[i];
            var delimiter = i + 1 < pieces.Length ? pieces[i + 1] : string.Empty;
            if (segment.Trim().Length == 0)
            {
                continue;
            }

            if (IsBanned(segment) || (dropAlso is not null && dropAlso(segment)))
            {
                continue;
            }

            kept.Append(segment).Append(delimiter);
        }

        return TrailingJoin.Replace(kept.ToString(), string.Empty).Trim();
    }

    // Sentence ends (. ! ? ।) followed by space, " · " part separators, and new lines. The capture keeps each delimiter.
    private static readonly Regex SentenceSplit = new(@"((?<=[.!?।])\s+|\s+·\s+|\n+)", Opts);

    private static readonly Regex TrailingJoin = new(@"(\s+·\s*)+$", Opts);
}
