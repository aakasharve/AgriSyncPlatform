using System.Globalization;
using System.Text;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A2) - the farm jobs a crop-work title is checked against, and the
/// rule for "one letter from a known job". There was no farm-job list before (only vocab rows and work nouns), so this is one
/// list for every crop.
///
/// <para><b>Known</b> holds: every crop-work title the few-shot examples teach (and the job titles of their planned tasks), every
/// <c>title:</c> line of the golden set (<c>src/tests/ai-eval/scenarios</c>), the vocab rows for tying, thinning, petals and
/// ploughing (<see cref="MarathiPromptData.MarathiVocab"/>), the seeds माती लावणे, भर लावणे, सरी काढणे, and every real job one
/// letter from one of these, so no real job is ever flagged by its neighbour (तार लावणे beside भर लावणे). The test
/// <c>Known_titles_from_every_fewshot_and_golden_case_pass</c> fails when a new example or golden case teaches a title this list
/// does not hold.</para>
///
/// <para><b>A near miss</b> is a known job one edit away (insert, delete or change one letter) on the FIRST word, with every
/// other word the same. A one-word title is compared over the whole word, and only when it has 4 or more letters: a shorter
/// word is too close to too many others. Letters are .NET text elements (<see cref="StringInfo"/>), so a changed vowel sign is
/// one edit ("ना" to "मा"). A first word that is a work noun (<see cref="FutureTenseActivityGuard.IsWorkNoun"/>: फवारणी,
/// नागरणी, काम, ...) is never a near miss: it names work in its own right.</para>
/// </summary>
internal static class FarmOperationWords
{
    private static readonly string[] Listed =
    [
        // The few-shot examples' crop-work titles.
        "खुरपणी", "छाटणी", "नांगरणी", "निंदणी", "पाने काढणे", "फवारणी",

        // The job titles of the few-shot examples' planned tasks, and of the golden set.
        "खत टाकणे", "खत मारणे", "खुरपणी करणे", "गवत काढणे", "युरिया टाकणे", "कीटकनाशक फवारणी",

        // The seeds (R14 A2).
        "माती लावणे", "भर लावणे", "सरी काढणे",

        // Real jobs one letter from a seed or from a title above, known so they are never flagged by their neighbour.
        "तार लावणे", "तारा लावणे", "सऱ्या काढणे", "सर्या काढणे", "पान काढणे", "पाला काढणे", "पाट काढणे", "खते टाकणे",
        "खते मारणे", "खुरपण", "नांगरट",
    ];

    private static readonly string[] VocabRows = ["tying", "thinning", "petal", "ploughing"];

    private static readonly HashSet<string> KnownSet = BuildKnown();

    /// <summary>Every known job title, as written.</summary>
    public static IReadOnlyList<string> Known { get; } = KnownSet.Order(StringComparer.Ordinal).ToList();

    /// <summary>Is this title a known job (compared on its words, ignoring spacing and punctuation)?</summary>
    public static bool IsKnown(string? title) => KnownSet.Contains(Normalise(title));

    /// <summary>
    /// The known jobs this title is one letter from, by the rule above (a known title can have some: तार लावणे is one letter from
    /// भर लावणे). Whether the title is itself known is <see cref="IsKnown"/>'s question, not this one's.
    /// </summary>
    public static IReadOnlyList<string> NearMisses(string? title)
    {
        var words = Words(title);
        if (words.Length == 0 || FutureTenseActivityGuard.IsWorkNoun(words[0]))
        {
            return [];
        }

        var first = TextElements(words[0]);
        if (words.Length == 1 && first.Length < 4)
        {
            return [];
        }

        var near = new List<string>();
        foreach (var known in Known)
        {
            var knownWords = Words(known);
            if (knownWords.Length == words.Length
                && knownWords.AsSpan(1).SequenceEqual(words.AsSpan(1))
                && IsOneEditApart(TextElements(knownWords[0]), first))
            {
                near.Add(known);
            }
        }

        return near;
    }

    private static HashSet<string> BuildKnown()
    {
        var known = new HashSet<string>(StringComparer.Ordinal);
        foreach (var title in Listed.Concat(VocabRows.SelectMany(row => MarathiPromptData.MarathiVocab[row])))
        {
            var plain = Normalise(title);
            if (plain.Length > 0)
            {
                known.Add(plain);
            }
        }

        return known;
    }

    /// <summary>Exactly one insert, delete or change between the two letter sequences.</summary>
    private static bool IsOneEditApart(string[] a, string[] b)
    {
        if (Math.Abs(a.Length - b.Length) > 1)
        {
            return false;
        }

        var previous = new int[b.Length + 1];
        var current = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++)
        {
            previous[j] = j;
        }

        for (var i = 1; i <= a.Length; i++)
        {
            current[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var change = string.Equals(a[i - 1], b[j - 1], StringComparison.Ordinal) ? 0 : 1;
                current[j] = Math.Min(Math.Min(previous[j] + 1, current[j - 1] + 1), previous[j - 1] + change);
            }

            (previous, current) = (current, previous);
        }

        return previous[b.Length] == 1;
    }

    private static string[] TextElements(string word)
    {
        var elements = new List<string>(word.Length);
        var enumerator = StringInfo.GetTextElementEnumerator(word);
        while (enumerator.MoveNext())
        {
            elements.Add(enumerator.GetTextElement());
        }

        return [.. elements];
    }

    private static string[] Words(string? title)
    {
        var plain = Normalise(title);
        return plain.Length == 0 ? [] : plain.Split(' ');
    }

    /// <summary>Letters, marks and digits only, lower-case, one space between words.</summary>
    private static string Normalise(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var builder = new StringBuilder(text.Length);
        var space = false;
        foreach (var c in text.Trim().ToLowerInvariant())
        {
            if (char.IsLetterOrDigit(c) || char.GetUnicodeCategory(c) is UnicodeCategory.NonSpacingMark or UnicodeCategory.SpacingCombiningMark)
            {
                if (space && builder.Length > 0)
                {
                    builder.Append(' ');
                }

                builder.Append(c);
                space = false;
            }
            else
            {
                space = true;
            }
        }

        return builder.ToString();
    }
}
