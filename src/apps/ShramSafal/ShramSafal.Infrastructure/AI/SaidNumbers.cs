using System.Globalization;
using System.Text.RegularExpressions;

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

    private static void Collect(List<string> tokens, HashSet<decimal> said)
    {
        var values = tokens.Select(ValueOf).ToArray();
        for (var i = 0; i < tokens.Count; i++)
        {
            if (values[i] is not { } value)
            {
                continue;
            }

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
        }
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

    private static readonly Dictionary<string, decimal> Words = new(StringComparer.Ordinal)
    {
        ["पाव"] = 0.25m,
        ["अर्धा"] = 0.5m,
        ["अर्धी"] = 0.5m,
        ["अर्धे"] = 0.5m,
        ["पाऊण"] = 0.75m,
        ["दीड"] = 1.5m,
        ["अडीच"] = 2.5m,
        ["सव्वा"] = 1.25m,
        ["एक"] = 1,
        ["दोन"] = 2,
        ["तीन"] = 3,
        ["चार"] = 4,
        ["पाच"] = 5,
        ["सहा"] = 6,
        ["सात"] = 7,
        ["आठ"] = 8,
        ["नऊ"] = 9,
        ["दहा"] = 10,
        ["अकरा"] = 11,
        ["बारा"] = 12,
        ["तेरा"] = 13,
        ["चौदा"] = 14,
        ["पंधरा"] = 15,
        ["सोळा"] = 16,
        ["सतरा"] = 17,
        ["अठरा"] = 18,
        ["एकोणीस"] = 19,
        ["वीस"] = 20,
        ["एकवीस"] = 21,
        ["बावीस"] = 22,
        ["तेवीस"] = 23,
        ["चोवीस"] = 24,
        ["पंचवीस"] = 25,
        ["सव्वीस"] = 26,
        ["सत्तावीस"] = 27,
        ["अठ्ठावीस"] = 28,
        ["एकोणतीस"] = 29,
        ["तीस"] = 30,
        ["एकतीस"] = 31,
        ["बत्तीस"] = 32,
        ["तेहतीस"] = 33,
        ["चौतीस"] = 34,
        ["पस्तीस"] = 35,
        ["छत्तीस"] = 36,
        ["सदतीस"] = 37,
        ["अडतीस"] = 38,
        ["एकोणचाळीस"] = 39,
        ["चाळीस"] = 40,
        ["एक्केचाळीस"] = 41,
        ["बेचाळीस"] = 42,
        ["त्रेचाळीस"] = 43,
        ["चव्वेचाळीस"] = 44,
        ["पंचेचाळीस"] = 45,
        ["सेहेचाळीस"] = 46,
        ["सत्तेचाळीस"] = 47,
        ["अठ्ठेचाळीस"] = 48,
        ["एकोणपन्नास"] = 49,
        ["पन्नास"] = 50,
        ["एक्कावन्न"] = 51,
        ["बावन्न"] = 52,
        ["त्रेपन्न"] = 53,
        ["चोपन्न"] = 54,
        ["पंचावन्न"] = 55,
        ["छप्पन्न"] = 56,
        ["सत्तावन्न"] = 57,
        ["अठ्ठावन्न"] = 58,
        ["एकोणसाठ"] = 59,
        ["साठ"] = 60,
        ["एकसष्ट"] = 61,
        ["बासष्ट"] = 62,
        ["त्रेसष्ट"] = 63,
        ["चौसष्ट"] = 64,
        ["पासष्ट"] = 65,
        ["सहासष्ट"] = 66,
        ["सदुसष्ट"] = 67,
        ["अडुसष्ट"] = 68,
        ["एकोणसत्तर"] = 69,
        ["सत्तर"] = 70,
        ["एकाहत्तर"] = 71,
        ["बाहत्तर"] = 72,
        ["त्र्याहत्तर"] = 73,
        ["चौऱ्याहत्तर"] = 74,
        ["पंचाहत्तर"] = 75,
        ["शहात्तर"] = 76,
        ["सत्त्याहत्तर"] = 77,
        ["अठ्ठ्याहत्तर"] = 78,
        ["एकोणऐंशी"] = 79,
        ["ऐंशी"] = 80,
        ["एक्क्याऐंशी"] = 81,
        ["ब्याऐंशी"] = 82,
        ["त्र्याऐंशी"] = 83,
        ["चौऱ्याऐंशी"] = 84,
        ["पंच्याऐंशी"] = 85,
        ["शहाऐंशी"] = 86,
        ["सत्त्याऐंशी"] = 87,
        ["अठ्ठ्याऐंशी"] = 88,
        ["एकोणनव्वद"] = 89,
        ["नव्वद"] = 90,
        ["एक्क्याण्णव"] = 91,
        ["ब्याण्णव"] = 92,
        ["त्र्याण्णव"] = 93,
        ["चौऱ्याण्णव"] = 94,
        ["पंच्याण्णव"] = 95,
        ["शहाण्णव"] = 96,
        ["सत्त्याण्णव"] = 97,
        ["अठ्ठ्याण्णव"] = 98,
        ["नव्व्याण्णव"] = 99,
        ["शंभर"] = 100,
        ["हजार"] = 1000,
        ["लाख"] = 100000,
        // the collective forms the farmers use for a count that is exactly that many ("तिन्ही प्लॉट", "दोघे")
        ["दोघे"] = 2,
        ["दोघं"] = 2,
        ["दोघी"] = 2,
        ["दोन्ही"] = 2,
        ["तिघे"] = 3,
        ["तिघं"] = 3,
        ["तिघी"] = 3,
        ["तिन्ही"] = 3,
        ["चौघे"] = 4,
        ["चौघं"] = 4,
        ["चौघी"] = 4,
        ["चारही"] = 4,
        ["पाचही"] = 5,
        ["one"] = 1,
        ["two"] = 2,
        ["three"] = 3,
        ["four"] = 4,
        ["five"] = 5,
        ["six"] = 6,
        ["seven"] = 7,
        ["eight"] = 8,
        ["nine"] = 9,
        ["ten"] = 10,
        ["hundred"] = 100,
        ["thousand"] = 1000,
    };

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
