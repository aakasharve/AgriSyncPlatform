using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, rounds 12 and 13; the 1,549-log test, H-0080;
/// decision D-55: an Aadhaar number is never stored) - "सुनंदाचा आधार 1234 5678 9012 आणि फोन 9000000000, तिला आज चहाचे तीनशे
/// दिले" came back with both numbers copied into a labour row's and a planned task's <c>sourceText</c>, which is saved with
/// the day's record and shown on every phone of the farm.
///
/// <para><b>Where (review round 12, U3).</b> Only in FREE TEXT: the root <c>summary</c>, and on a row the keys in
/// <see cref="TextKeys"/> (his words and the model's wording of them). Never an id or a reference key (<c>id</c>,
/// <c>linkedActivityId</c>, <c>sourceObservationId</c>, anything ending in "Id"), never a number field, and never a designed
/// structured field such as a receipt's <c>vendorPhone</c>: a GUID whose middle groups are digits must stay itself.</para>
///
/// <para><b>What (review round 12, U5: an amount he said is never hidden).</b></para>
/// <list type="bullet">
/// <item>ten or more digits in a row, in either script (a phone number, a bank account, an Aadhaar said without a pause);</item>
/// <item>twelve digits in three groups of four ("1234 5678 9012") ONLY when the text holds an Aadhaar word (आधार, Aadhaar,
/// UID): "भाव 2500 3000 3500" is three prices;</item>
/// <item>digits said in groups right after a phone / account word, eight or more in all ("फोन 98765 43210");</item>
/// <item>number WORDS only after an Aadhaar word (four or more), or ten single digits said one by one, and never when a
/// money word (रुपये, हजार, लाख ...) stands in or beside them: "मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये" and "खात्यात दोन लाख
/// पन्नास हजार जमा" are amounts.</item>
/// </list>
/// <para>Each is replaced by <see cref="Mask"/>. It runs LAST, after the check of his words against the transcript, so a row
/// keeps the verdict it earned on the words he really said. <c>fullTranscript</c> is not changed here. Known and accepted
/// (review U12): a batch, bill or survey number of ten or more digits in free text is hidden too.</para>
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

    /// <summary>The free-text keys of a row. Nothing else on a row is ever rewritten.</summary>
    internal static readonly HashSet<string> TextKeys = new(StringComparer.Ordinal)
    {
        "sourceText", "textRaw", "textCleaned", "notes", "title", "rawText", "userMessage", "wageSourceText",
    };

    private static readonly string[] AadhaarStems = ["आधार", "aadhaar", "aadhar", "adhar", "uid"];

    private static readonly string[] PhoneOrAccountStems =
    [
        "फोन", "मोबाईल", "मोबाइल", "phone", "mobile", "खाते", "खातं", "खात्या", "अकाउंट", "अकाऊंट", "account", "पॅन", "नंबर",
        "number",
    ];

    private static readonly HashSet<string> DigitWords = new(StringComparer.Ordinal)
    {
        "शून्य", "एक", "दोन", "तीन", "चार", "पाच", "सहा", "सात", "आठ", "नऊ", "zero", "one", "two", "three", "four", "five",
        "six", "seven", "eight", "nine", "डबल", "double",
    };

    // A number that is an AMOUNT: said with hundreds, thousands or lakhs, or with a money word beside it.
    private static readonly string[] AmountWordStems = ["हजार", "लाख", "कोटी", "शे", "thousand", "lakh", "hundred"];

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
            if (root[bucket] is not JsonArray rows)
            {
                continue;
            }

            for (var i = 0; i < rows.Count; i++)
            {
                if (rows[i] is JsonObject row)
                {
                    HideTextOf(row);
                }
                else if (rows[i] is JsonValue line && line.TryGetValue<string>(out var said))
                {
                    // A list of plain sentences (questions to him) is free text itself.
                    var hidden = Hide(said);
                    if (!ReferenceEquals(hidden, said))
                    {
                        rows[i] = hidden;
                    }
                }
            }
        }
    }

    /// <summary>The text with every identity number hidden; the SAME string when there is none. Exposed for the tests.</summary>
    internal static string Hide(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return text;
        }

        var result = LongDigitRun().Replace(text, Mask);
        if (HoldsAnAadhaarWord(result))
        {
            result = TwelveInThreeGroups().Replace(result, Mask);
        }

        result = HideSpoken(result);
        return result == text ? text : result;
    }

    private static void HideTextOf(JsonObject row)
    {
        foreach (var key in row.Select(p => p.Key).Where(TextKeys.Contains).ToList())
        {
            if (row[key] is JsonValue value && value.TryGetValue<string>(out var text))
            {
                var hidden = Hide(text);
                if (!ReferenceEquals(hidden, text))
                {
                    row[key] = hidden;
                }
            }
        }
    }

    private static bool HoldsAnAadhaarWord(string text) =>
        Word().Matches(text).Any(w => AadhaarStems.Any(stem => w.Value.StartsWith(stem, StringComparison.OrdinalIgnoreCase)));

    /// <summary>Numbers said in groups or in words, after an identity word; or ten single digits one by one.</summary>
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
            var afterAadhaar = before.Any(w => AadhaarStems.Any(stem => w.StartsWith(stem, StringComparison.OrdinalIgnoreCase)));
            var afterPhoneOrAccount = before.Any(w => PhoneOrAccountStems.Any(stem => w.StartsWith(stem, StringComparison.OrdinalIgnoreCase)));

            // After the word "आधार" itself, one word this reader does not know as a number ("छप्पन" for "छप्पन्न", a slip of
            // the tongue) does not end the number: a spoken Aadhaar must not leak for a spelling.
            var end = i;
            while (end + 1 < words.Count)
            {
                if (IsNumberToken(words[end + 1].Value) && OnlySpaceBetween(text, words[end], words[end + 1]))
                {
                    end++;
                }
                else if (afterAadhaar && end + 2 < words.Count && IsNumberToken(words[end + 2].Value) && !IsAmountWord(words[end + 1].Value)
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

            // An amount is never an identity number: a hundreds / thousands / lakhs word in it, or a money word right after it.
            var isAnAmount = run.Any(IsAmountWord) || end + 1 < words.Count && IsMoneyWord(words[end + 1].Value);
            if (!isAnAmount)
            {
                var allDigits = run.All(w => w.All(char.IsDigit));
                var oneByOne = run.Count >= 10 && run.All(w => DigitWords.Contains(w) || w.Length == 1 && char.IsDigit(w[0]));
                var spokenAadhaar = afterAadhaar && (run.Count >= 4 || run.Sum(DigitsIn) >= 8);
                var groupedDigits = afterPhoneOrAccount && allDigits && run.Sum(w => w.Length) >= 8;
                if (oneByOne || spokenAadhaar || groupedDigits)
                {
                    cuts.Add((words[i].Index, words[end].Index + words[end].Length));
                }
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
        return lower != "xxxx" && (DigitWords.Contains(lower) || SaidNumbers.ValueOf(lower) is not null);
    }

    private static bool IsAmountWord(string word)
    {
        var lower = word.ToLowerInvariant();
        return !lower.All(char.IsDigit) && AmountWordStems.Any(stem => lower.EndsWith(stem, StringComparison.Ordinal));
    }

    private static bool IsMoneyWord(string word) =>
        word.StartsWith("रुपय", StringComparison.Ordinal) || word.StartsWith("पैस", StringComparison.Ordinal)
        || word.ToLowerInvariant() is "रुपए" or "रु" or "rs" or "rupees" or "rupee";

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

    // Ten or more digits in a row. Never part of a decimal ("12.5") or of a longer word.
    [GeneratedRegex(@"(?<![\p{L}\p{Nd}.\-])\p{Nd}{10,}(?![\p{L}\p{Nd}\-])")]
    private static partial Regex LongDigitRun();

    // Twelve digits in three groups of four: used only when the text holds an Aadhaar word.
    [GeneratedRegex(@"(?<![\p{L}\p{Nd}.])\p{Nd}{4}[ \-]\p{Nd}{4}[ \-]\p{Nd}{4}(?![\p{L}\p{Nd}])")]
    private static partial Regex TwelveInThreeGroups();

    [GeneratedRegex(@"[\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex Word();
}
