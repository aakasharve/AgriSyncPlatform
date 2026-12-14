using System.Globalization;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.5; doctrine P4) - every number the farmer SAID in a
/// transcript, read from digits (ASCII or Devanagari) and from Marathi number words ("चारशे", "दीड हजार", "साडेतीनशे", "पंचवीस").
///
/// <para><b>Reads wide on purpose.</b> The guards that use this only ask "was this number said?" and drop a value when the answer
/// is no. A reading that is too narrow would drop a real, said amount; so every plausible reading of a run of number words is
/// returned ("चारशे पन्नास" gives 400, 50 and 450), and a word with a case ending ("चारशेला", "हजाराचे") is read as its number.</para>
/// </summary>
internal static partial class SaidNumbers
{
    /// <summary>Every number said in <paramref name="text"/>, in every plausible reading.</summary>
    public static HashSet<decimal> In(string? text)
    {
        var said = new HashSet<decimal>();
        if (string.IsNullOrWhiteSpace(text))
        {
            return said;
        }

        Collect(Tokens(text), said);
        return said;
    }

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A3) - how many times <paramref name="value"/> was said: the number
    /// of separate spoken amounts that read as it. One amount is one run of number words ("एक हजार", "दोन हजार पाचशे") counted
    /// once, whatever readings it has; "1000 आणि 1000" is two. 0 with no text.
    /// </summary>
    internal static int TimesSaid(string? text, decimal value)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return 0;
        }

        var tokens = Tokens(text);
        var values = tokens.Select(ValueOf).ToArray();
        var times = 0;
        var i = 0;
        while (i < tokens.Count)
        {
            if (values[i] is null)
            {
                i++;
                continue;
            }

            var readings = new HashSet<decimal>();
            var next = ReadRun(tokens, values, i, readings);
            times += readings.Contains(value) ? 1 : 0;
            i = next;
        }

        return times;
    }

    private static void Collect(List<string> tokens, HashSet<decimal> said)
    {
        var values = tokens.Select(ValueOf).ToArray();
        for (var i = 0; i < tokens.Count; i++)
        {
            if (values[i] is not null)
            {
                ReadRun(tokens, values, i, said);
            }
        }
    }

    /// <summary>Every reading of the run of number words starting at <paramref name="i"/>; returns the index after the run.</summary>
    private static int ReadRun(List<string> tokens, decimal?[] values, int i, HashSet<decimal> said)
    {
        var value = values[i]!.Value;
        said.Add(value);

        // "साडे तीन" / "सव्वा दोन" / "पावणे चार" written as two words. Before a hundreds word the half belongs to the
        // hundreds: "साडे तीनशे" is 350, never 300.5.
        if (i > 0 && Fraction(tokens[i - 1]) is { } shift)
        {
            if (value >= 100m && value < 10000m && value % 100m == 0m)
            {
                value += shift * 100m;
            }
            else
            {
                value += shift;
            }

            said.Add(value);
        }

        // "<n> शे", "<n> हजार", "<n> लाख" as separate words, then the smaller parts that follow ("दोन हजार पाचशे पन्नास").
        var total = value;
        var j = i + 1;
        while (j < tokens.Count && Scale(tokens[j]) is { } scale && total < scale)
        {
            total *= scale;
            said.Add(total);
            j++;
        }

        var running = total;
        while (j < tokens.Count && values[j] is { } next && next < LowestPlace(running))
        {
            var part = next;
            if (j + 1 < tokens.Count && Scale(tokens[j + 1]) is { } partScale && part * partScale < LowestPlace(running))
            {
                part *= partScale;
                j++;
            }

            running += part;
            said.Add(running);
            j++;
        }

        return j;
    }

    /// <summary>Was <paramref name="number"/> said in <paramref name="said"/>? Compared as numbers (400 == 400.0).</summary>
    public static bool Holds(HashSet<decimal> said, decimal number) => said.Contains(number);

    /// <summary>The token that stands where punctuation stood: two numbers on either side of it are never read as one.</summary>
    internal const string Break = "zzbreak";

    /// <summary>
    /// The words of <paramref name="text"/>, lower-case, with a digit run kept whole ("1,600" and "१२००" are one token) and a
    /// <see cref="Break"/> token wherever a comma, full stop or other sentence mark stood (review round 2, N12: "चार, हजार" is
    /// four and a thousand, never four thousand).
    /// </summary>
    internal static List<string> Tokens(string text)
    {
        // A comma between digits. "1,600" and "12,00,000" are one number each, and ONLY that number (1 and 600 were not said).
        // "250,300" - three digits, a comma, three digits - can be a quarter of a million or two amounts: both readings count.
        var joined = CommaNumber().Replace(text, match =>
        {
            var groups = match.Value.Split(',');
            var whole = string.Concat(groups);
            return groups.Length == 2 && groups[0].Length == 3
                ? $" {whole} {Break} {groups[0]} {Break} {groups[1]} "
                : $" {whole} ";
        });

        var broken = SentenceMark().Replace(joined, $" {Break} ");
        var spaced = LetterDigitBoundary().Replace(DigitLetterBoundary().Replace(broken, "$1 $2"), "$1 $2");
        return TokenSplit().Split(spaced)
            .Where(t => t.Length > 0)
            .Select(t => t.ToLowerInvariant())
            .ToList();
    }

    /// <summary>One token as a number: digits, a number word, or a number word carrying "शे" and/or a case ending.</summary>
    internal static decimal? ValueOf(string token)
    {
        if (Digits(token) is { } digits)
        {
            return digits;
        }

        foreach (var candidate in WithoutCaseEnding(token))
        {
            if (WordValue(candidate) is { } value)
            {
                return value;
            }
        }

        return null;
    }

    /// <summary>One token as a number with NO case ending: digits or a number word as it stands ("सात", never "सातला").</summary>
    internal static decimal? BareValueOf(string token) => Digits(token) ?? WordValue(token);

    private static decimal? WordValue(string candidate)
    {
        if (Words.TryGetValue(candidate, out var word))
        {
            return word;
        }

        // "साडेतीन", "सव्वादोन", "पावणेदोन" as one word.
        if (Hundreds(candidate) is { } withFraction)
        {
            return withFraction;
        }

        if (candidate.EndsWith("शे", StringComparison.Ordinal) && candidate.Length > 2 && Hundreds(candidate[..^2]) is { } hundreds)
        {
            return hundreds * 100m;
        }

        // "एकशेवीस", "चारशेपन्नास": the hundreds and the rest in one word.
        var at = candidate.IndexOf("शे", StringComparison.Ordinal);
        if (at > 0 && at + 2 < candidate.Length
            && Hundreds(candidate[..at]) is { } leading
            && Words.TryGetValue(candidate[(at + 2)..], out var rest) && rest < 100m && rest >= 1m)
        {
            return leading * 100m + rest;
        }

        return null;
    }

    private static decimal? Hundreds(string head)
    {
        if (Words.TryGetValue(head, out var plain))
        {
            return plain;
        }

        foreach (var (prefix, shift) in FractionPrefixes)
        {
            if (head.StartsWith(prefix, StringComparison.Ordinal) && Words.TryGetValue(head[prefix.Length..], out var whole))
            {
                return whole + shift;
            }
        }

        return null;
    }

    private static decimal? Fraction(string token) => token switch
    {
        "साडे" => 0.5m,
        "सव्वा" => 0.25m,
        "पावणे" => -0.25m,
        _ => null,
    };

    private static decimal? Scale(string token)
    {
        foreach (var candidate in WithoutCaseEnding(token))
        {
            switch (candidate)
            {
                case "शे":
                case "शंभर":
                    return 100m;
                case "हजार":
                case "हजारा":
                    return 1000m;
                case "लाख":
                case "लाखा":
                    return 100000m;
            }
        }

        return null;
    }

    /// <summary>The place a following smaller part may fill: 2000 takes anything under 1000, 400 anything under 100.</summary>
    private static decimal LowestPlace(decimal number)
    {
        if (number <= 0 || number != decimal.Truncate(number))
        {
            return 0m;
        }

        var place = 1m;
        while (number % (place * 10m) == 0m)
        {
            place *= 10m;
        }

        return place >= 100000m ? 100000m : place >= 1000m ? 1000m : place >= 100m ? 100m : 0m;
    }

    private static IEnumerable<string> WithoutCaseEnding(string token)
    {
        yield return token;
        foreach (var ending in CaseEndings)
        {
            if (token.Length > ending.Length + 1 && token.EndsWith(ending, StringComparison.Ordinal))
            {
                yield return token[..^ending.Length];
            }
        }
    }

    private static decimal? Digits(string token)
    {
        var ascii = new char[token.Length];
        for (var i = 0; i < token.Length; i++)
        {
            var c = token[i];
            if (c is >= '०' and <= '९')
            {
                ascii[i] = (char)('0' + (c - '०'));
            }
            else if (c is >= '0' and <= '9' or '.')
            {
                ascii[i] = c;
            }
            else
            {
                return null;
            }
        }

        return decimal.TryParse(new string(ascii).Trim('.'), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }

    private static readonly string[] CaseEndings = ["प्रमाणे", "पर्यंत", "च्या", "ला", "ने", "चे", "ची", "चा", "चं", "त"];

    private static readonly (string Prefix, decimal Shift)[] FractionPrefixes =
    [
        ("साडे", 0.5m), ("सव्वा", 0.25m), ("पावणे", -0.25m),
    ];

    // The number words themselves live where the correction path can read them too.
    private static readonly IReadOnlyDictionary<string, decimal> Words = SpokenNumberWords.Values;

    // Letters, combining marks and digits make a word (the Devanagari vowel signs are marks; \w would cut the word in two). A
    // full stop stays inside a digit run so "2.5" is one number.
    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}.]+|\.(?!\p{Nd})|(?<!\p{Nd})\.")]
    private static partial Regex TokenSplit();

    [GeneratedRegex(@"(?<!\p{Nd})\p{Nd}{1,3}(?:,\p{Nd}{2,3})+(?!\p{Nd})")]
    private static partial Regex CommaNumber();

    // A comma, semicolon, danda, question or exclamation mark, a line break, or a full stop that is not a decimal point.
    [GeneratedRegex(@"[,;।॥!?\n]+|\.(?!\p{Nd})|(?<!\p{Nd})\.")]
    private static partial Regex SentenceMark();

    [GeneratedRegex(@"(\p{Nd})(\p{L})")]
    private static partial Regex DigitLetterBoundary();

    [GeneratedRegex(@"(\p{L}|\p{M})(\p{Nd})")]
    private static partial Regex LetterDigitBoundary();
}
