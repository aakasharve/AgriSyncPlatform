using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, round 12; the 1,549-log test, H-0080; decision
/// D-55: an Aadhaar number is never stored) - "सुनंदाचा आधार 1234 5678 9012 आणि फोन 9000000000, तिला आज चहाचे तीनशे दिले"
/// came back with both numbers copied into a labour row's and a planned task's <c>sourceText</c>, which is saved with the
/// day's record and shown on every phone of the farm.
///
/// <para><b>What is hidden</b>, in every text of every row (<c>sourceText</c>, <c>textRaw</c>, <c>textCleaned</c>,
/// <c>notes</c>, <c>title</c>, <c>rawText</c> ...) and in the <c>summary</c>:</para>
/// <list type="bullet">
/// <item>ten or more digits in a row, in either script (a phone number, a bank account, an Aadhaar said without a pause);</item>
/// <item>twelve digits said in three groups of four ("1234 5678 9012", "१२३४-५६७८-९०१२");</item>
/// <item>a number spoken in WORDS right after an identity word (आधार, फोन, मोबाईल, खाते, अकाउंट ...): four or more number
/// words in a row, or eight or more digits between them;</item>
/// <item>ten or more single digits said one by one ("नऊ आठ सात ..."), wherever they stand.</item>
/// </list>
/// <para>Each is replaced by <see cref="Mask"/>. Amounts, doses, hours and counts are far shorter and are never touched.
/// It runs LAST, after the check of his words against the transcript, so a row keeps the verdict it earned on the words he
/// really said. <c>fullTranscript</c> is not changed here (see the round-12 report for where the transcript is stored).</para>
/// </summary>
internal static partial class SpokenIdNumberGuard
{
    /// <summary>What stands where a number was hidden.</summary>
    public const string Mask = "XXXX";

    private static readonly string[] RowBuckets =
    [
        "cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses", "observations", "plannedTasks",
        "unclearSegments", "missingSegments", "questionsForUser",
    ];

    private static readonly string[] IdentityStems =
    [
        "आधार", "aadhaar", "aadhar", "adhar", "फोन", "मोबाईल", "मोबाइल", "phone", "mobile", "खाते", "खातं", "खात्या", "अकाउंट",
        "अकाऊंट", "account", "पॅन", "नंबर", "number",
    ];

    private static readonly string[] AadhaarStems = ["आधार", "aadhaar", "aadhar", "adhar"];

    private static readonly HashSet<string> DigitWords = new(StringComparer.Ordinal)
    {
        "शून्य", "एक", "दोन", "तीन", "चार", "पाच", "सहा", "सात", "आठ", "नऊ", "zero", "one", "two", "three", "four", "five",
        "six", "seven", "eight", "nine", "डबल", "double",
    };

    public static void Apply(JsonObject root)
    {
        if (root["summary"] is JsonValue summary && summary.TryGetValue<string>(out var text))
        {
            var hidden = Hide(text);
            if (!ReferenceEquals(hidden, text))
            {
                root["summary"] = hidden;
            }
        }

        foreach (var bucket in RowBuckets)
        {
            if (root[bucket] is JsonArray rows)
            {
                HideIn(rows);
            }
        }

        if (root["disturbance"] is JsonObject disturbance)
        {
            HideIn(disturbance);
        }
    }

    /// <summary>The text with every identity number hidden; the SAME string when there is none. Exposed for the tests.</summary>
    internal static string Hide(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return text;
        }

        var result = DigitRun().Replace(text, Mask);
        result = HideSpoken(result);
        return result == text ? text : result;
    }

    private static void HideIn(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(p => p.Key).ToList())
                {
                    if (obj[key] is JsonValue value && value.TryGetValue<string>(out var text))
                    {
                        var hidden = Hide(text);
                        if (!ReferenceEquals(hidden, text))
                        {
                            obj[key] = hidden;
                        }
                    }
                    else
                    {
                        HideIn(obj[key]);
                    }
                }

                break;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                {
                    if (array[i] is JsonValue value && value.TryGetValue<string>(out var text))
                    {
                        var hidden = Hide(text);
                        if (!ReferenceEquals(hidden, text))
                        {
                            array[i] = hidden;
                        }
                    }
                    else
                    {
                        HideIn(array[i]);
                    }
                }

                break;
        }
    }

    /// <summary>Numbers said in words: after an identity word, or ten single digits one by one.</summary>
    private static string HideSpoken(string text)
    {
        var words = Word().Matches(text);
        if (words.Count == 0)
        {
            return text;
        }

        var cuts = new List<(int Start, int End)>();
        for (var i = 0; i < words.Count; i++)
        {
            if (!IsNumberToken(words[i].Value))
            {
                continue;
            }

            var before = Enumerable.Range(Math.Max(0, i - 3), i - Math.Max(0, i - 3)).Select(at => words[at].Value).ToList();
            var afterIdentityWord = before.Any(w => IdentityStems.Any(stem => w.StartsWith(stem, StringComparison.OrdinalIgnoreCase)));

            // After the word "आधार" itself, one word this reader does not know as a number ("छप्पन" for "छप्पन्न", a slip of
            // the tongue) does not end the number: a spoken Aadhaar must not leak for a spelling.
            var afterAadhaar = before.Any(w => AadhaarStems.Any(stem => w.StartsWith(stem, StringComparison.OrdinalIgnoreCase)));
            var end = i;
            while (end + 1 < words.Count)
            {
                if (IsNumberToken(words[end + 1].Value) && OnlySpaceBetween(text, words[end], words[end + 1]))
                {
                    end++;
                }
                else if (afterAadhaar && end + 2 < words.Count && IsNumberToken(words[end + 2].Value)
                         && OnlySpaceBetween(text, words[end], words[end + 1]) && OnlySpaceBetween(text, words[end + 1], words[end + 2]))
                {
                    end += 2;
                }
                else
                {
                    break;
                }
            }

            var run = words.Skip(i).Take(end - i + 1).Select(w => w.Value.ToLowerInvariant()).Where(IsNumberToken).ToList();
            var digits = run.Sum(DigitsIn);
            var oneByOne = run.Count >= 10 && run.All(w => DigitWords.Contains(w) || w.Length == 1 && char.IsDigit(w[0]));
            if (oneByOne || afterIdentityWord && (run.Count >= 4 || digits >= 8))
            {
                cuts.Add((words[i].Index, words[end].Index + words[end].Length));
            }

            i = end;
        }

        if (cuts.Count == 0)
        {
            return text;
        }

        var builder = new StringBuilder(text.Length);
        var from = 0;
        foreach (var (start, stop) in cuts)
        {
            builder.Append(text, from, start - from).Append(Mask);
            from = stop;
        }

        return builder.Append(text, from, text.Length - from).ToString();
    }

    private static bool IsNumberToken(string word)
    {
        var lower = word.ToLowerInvariant();
        return lower != Mask.ToLowerInvariant() && (DigitWords.Contains(lower) || SaidNumbers.ValueOf(lower) is not null);
    }

    private static int DigitsIn(string word) =>
        word.All(char.IsDigit) ? word.Length
        : DigitWords.Contains(word) ? 1
        : SaidNumbers.ValueOf(word) is { } value ? decimal.Truncate(value).ToString(System.Globalization.CultureInfo.InvariantCulture).Length
        : 0;

    private static bool OnlySpaceBetween(string text, Match a, Match b)
    {
        for (var at = a.Index + a.Length; at < b.Index; at++)
        {
            if (!char.IsWhiteSpace(text[at]) && text[at] != '-')
            {
                return false;
            }
        }

        return true;
    }

    // Ten or more digits in a row, or twelve in three groups of four. Never a decimal ("12.5") or a longer mixed word.
    [GeneratedRegex(@"(?<![\p{Nd}.])(?:\p{Nd}{4}[ \-]\p{Nd}{4}[ \-]\p{Nd}{4}|\p{Nd}{10,})(?![\p{Nd}])")]
    private static partial Regex DigitRun();

    [GeneratedRegex(@"[\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex Word();
}
