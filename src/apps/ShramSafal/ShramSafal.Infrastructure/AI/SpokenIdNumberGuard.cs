using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.Logs.Content;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, rounds 12 and 13; the 1,549-log test, H-0080;
/// decision D-55: an Aadhaar number is never stored) - "सुनंदाचा आधार 1234 5678 9012 आणि फोन 9000000000, तिला आज चहाचे तीनशे
/// दिले" came back with both numbers copied into a labour row's and a planned task's <c>sourceText</c>, which is saved with
/// the day's record and shown on every phone of the farm.
///
/// <para><b>Where (review round 12 U3, round 13 V1).</b> In every WORD field, wherever it sits: the root <c>summary</c>, and
/// in each row (and the <c>disturbance</c>) every key of <see cref="TextKeys"/> at any depth, so also
/// <c>extractedTasks[].rawText</c>, <c>issue.note</c> and <c>numbers.*.spokenText</c>. The list is
/// <see cref="LogContentDocument.WordKeys"/> (the one list of "his words" the saved record uses) plus the display texts. A
/// word field that is an object or a list (<c>alsoSaid</c>, the <c>disturbance</c>) has all its texts read. Never an id or a
/// reference key (<c>id</c>, <c>linkedActivityId</c>, <c>sourceObservationId</c>, anything ending in "Id"), never a number
/// field, and never a designed structured field such as a receipt's <c>vendorPhone</c>: a GUID whose middle groups are
/// digits must stay itself.</para>
///
/// <para><b>What (review round 12, U5: an amount he said is never hidden).</b></para>
/// <list type="bullet">
/// <item>ten or more digits in a row, in either script (a phone number, a bank account, an Aadhaar said without a pause),
/// with the country code before it when there is one ("+91-9876543210"); a hyphenated code or a date ("12-345-67",
/// "30-11-2026") is never ten digits in a row and is not touched;</item>
/// <item>twelve digits in three groups of four ("1234 5678 9012") ONLY when the text holds an Aadhaar word (आधार, Aadhaar,
/// UID): "भाव 2500 3000 3500" is three prices;</item>
/// <item>digits said in groups right after a phone / account word, ten or more in all ("फोन 98765 43210"; a nine-digit plot or group code is not a phone);</item>
/// <item>number WORDS only after an Aadhaar word (four or more), or ten single digits said one by one, and never when a
/// money word (रुपये, हजार, लाख ...) stands in or beside them: "मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये" and "खात्यात दोन लाख
/// पन्नास हजार जमा" are amounts.</item>
/// </list>
/// <para>Each is replaced by <see cref="Mask"/>. It runs LAST, after the check of his words against the transcript, so a row
/// keeps the verdict it earned on the words he really said. <c>fullTranscript</c> is not changed here. Known and accepted
/// (review U12): a batch, bill or survey number of ten or more digits in free text is hidden too.</para>
/// <para>Known limit (re-review of round 13, accepted): ten or more digits are hidden with no cue word at all, and an
/// Aadhaar spoken in words with no "आधार" near it is NOT hidden.</para>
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

    /// <summary>
    /// The word keys: every key the saved record treats as his words (<see cref="LogContentDocument.WordKeys"/>, less the
    /// transcript itself, which this guard does not change), and the texts shown to him. Nothing else is ever rewritten.
    /// </summary>
    internal static readonly HashSet<string> TextKeys = new(
        LogContentDocument.WordKeys.Where(k => k != "fullTranscript")
            .Concat(["textRaw", "textCleaned", "title", "userMessage", "summary"]),
        StringComparer.Ordinal);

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
            // A list of plain sentences (questions to him) is free text itself.
            HideIn(root[bucket], insideWords: bucket == "questionsForUser");
        }

        // What blocked the day is all his words (or the model's wording of them): every text in it is read.
        HideIn(root["disturbance"], insideWords: true);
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

    /// <summary>An id or a pointer to another row: never text, whatever holds it.</summary>
    private static bool IsAReferenceKey(string key) =>
        key is "id" or "ids" || key.EndsWith("Id", StringComparison.Ordinal) || key.EndsWith("Ids", StringComparison.Ordinal);

    /// <summary>
    /// Walks a row to any depth. A text is read when its key is a word key, or when it sits inside a word field that is
    /// itself an object or a list. Numbers, booleans and reference keys are never touched.
    /// </summary>
    private static void HideIn(JsonNode? node, bool insideWords)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(p => p.Key).ToList())
                {
                    if (IsAReferenceKey(key))
                    {
                        continue;
                    }

                    var words = insideWords || TextKeys.Contains(key);
                    if (obj[key] is JsonValue value && value.TryGetValue<string>(out var text))
                    {
                        if (words && Hide(text) is var hidden && !ReferenceEquals(hidden, text))
                        {
                            obj[key] = hidden;
                        }
                    }
                    else
                    {
                        HideIn(obj[key], words);
                    }
                }

                break;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                {
                    if (array[i] is JsonValue value && value.TryGetValue<string>(out var text))
                    {
                        if (insideWords && Hide(text) is var hidden && !ReferenceEquals(hidden, text))
                        {
                            array[i] = hidden;
                        }
                    }
                    else
                    {
                        HideIn(array[i], insideWords);
                    }
                }

                break;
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
                var groupedDigits = afterPhoneOrAccount && allDigits && run.Sum(w => w.Length) >= 10;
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

    // Ten or more digits in a row, with the country code before them when there is one ("+91-9876543210", "91 9876543210",
    // "09876543210"). Never part of a decimal ("12.5"), of a longer word, or of a hyphenated code (a GUID, "12-345-67").
    [GeneratedRegex(@"(?<![\p{L}\p{Nd}.\-])(?:\+\p{Nd}{1,3}[ \-]?|91[ \-])?\p{Nd}{10,}(?![\p{L}\p{Nd}\-])")]
    private static partial Regex LongDigitRun();

    // Twelve digits in three groups of four: used only when the text holds an Aadhaar word.
    [GeneratedRegex(@"(?<![\p{L}\p{Nd}.])\p{Nd}{4}[ \-]\p{Nd}{4}[ \-]\p{Nd}{4}(?![\p{L}\p{Nd}])")]
    private static partial Regex TwelveInThreeGroups();

    [GeneratedRegex(@"[\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex Word();
}
