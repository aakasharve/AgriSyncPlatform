using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 A1a; design R14-A0-LABOUR-PARTS-DESIGN-2026-12-14, approved) - a
/// people total and the groups he named "of them" are ONE labour row: the total as he said it, with the groups as its
/// <c>parts</c>. "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या" came back as three rows, 15, 5 and
/// 10, and the day read 30 people where he said 15.
///
/// <para><b>Only his words put a group inside a total, never a sum (P4).</b> A run starts at a sentence carrying a tie word
/// (त्यातल्या / त्यापैकी / त्यांच्यापैकी / त्यांच्यातल्या) right after a sentence that states a people count, takes each directly
/// following sentence that starts with a people count and states no new total (a total verb with no job), and ends at the
/// first other sentence. Without
/// a tie word the groups stay separate rows, as before. Groups that would add up to MORE than the total fold nothing: they
/// stay rows and one unclear item asks how many there were in all (merge-gate ruling 1). The server writes no Marathi for
/// it; the phone words the question.</para>
///
/// <para><b>The total stays as said (P7).</b> No row's count is ever changed: parts are an overlay on the total, and a sum
/// below the total is kept as said. A total the transcript does not hold is not kept (P4): a model-written <c>parts</c>
/// array is always taken apart into rows first and only the run puts them back, so a model total over groups he did not
/// tie to it disappears and its groups stay rows.</para>
///
/// <para><b>What a part holds.</b> <c>id</c> (<c>part_&lt;k&gt;</c>), <c>count</c> only when it is a whole number above 0
/// (never rounded), <c>activity</c> only as the Marathi title of the crop work whose words lie inside the part's words (an
/// English labour code is never shown), and his words. A group row that says anything else (a wage, names, hours, a
/// gender) is not folded, and then nothing in its run folds: a missed fold keeps today's rows, a wrong one would lose a
/// fact.</para>
/// </summary>
internal static partial class LabourPartsGuard
{
    /// <summary>
    /// The unclear-item reason when the groups he tied to a total add up to more than it: the total and the groups say different
    /// things. One of the phone's CLOSED <c>UnclearReasonSchema</c> values (R14 merge-gate ruling: a new reason value broke the parse
    /// of the whole voice note on every installed phone); what is meant is in <see cref="TotalKind"/>, an extra key. Pinned by
    /// <c>Every_unclear_reason_the_server_writes_is_one_the_phone_accepts</c>.
    /// </summary>
    internal const string ExceedReason = "conflicting_markers";

    /// <summary>The unclear-item kind the phone reads to ask for the total (the meaning; the reason above stays a phone value).</summary>
    internal const string TotalKind = "labourTotal";

    private static readonly HashSet<string> TieWords = new(StringComparer.Ordinal)
    {
        "त्यातल्या", "त्यापैकी", "त्यांच्यापैकी", "त्यांच्यातल्या",
    };

    // A people word right after the number: the stem, with any case ending ("जणांनी", "लोकांनी", "मजुरांना").
    private static readonly string[] PeopleStems =
    [
        "जण", "लोक", "मजूर", "मजुर", "माणस", "माणूस", "बायक", "बाया", "बायां", "गडी", "गड्यां", "पुरुष", "स्त्रिया", "महिला",
        "कामगार", "labour", "people", "worker",
    ];

    // Joining words that may stand before the count of a following group ("आणि 10 जणांनी", "बाकीच्या 4 जणांनी").
    private static readonly HashSet<string> Leading = new(StringComparer.Ordinal)
    {
        "आणि", "व", "अन्", "मग", "तर", "बाकी", "बाकीचे", "बाकीच्या", "उरलेले", "उरलेल्या", "and", "ani",
    };

    // A count with one of these and NO job states a new total ("20 जण होते", "10 जण आले"): it ends the run. With a job it is a
    // group like any other ("10 जण फवारणीला होते"): farmers say "होते" for the groups too (merge-gate ruling, A1a review 1).
    private static readonly HashSet<string> PresenceWords = new(StringComparer.Ordinal)
    {
        "होती", "होते", "होता", "होत्या", "आले", "आली", "आल्या", "हजर", "उपस्थित",
    };

    // A group row holding only these becomes a part without losing anything.
    private static readonly HashSet<string> FoldableKeys = new(StringComparer.Ordinal)
    {
        "type", "count", "activity", "sourceText", "systemInterpretation", "provenanceVerified", "id",
    };

    // A total row that held only these and lost its count says nothing any more.
    private static readonly HashSet<string> BareTotalKeys = new(StringComparer.Ordinal)
    {
        "type", "count", "parts", "sourceText", "systemInterpretation", "provenanceVerified", "id",
    };

    public static void Apply(JsonObject root)
    {
        if (root["labour"] is not JsonArray labour)
        {
            return;
        }

        var transcript = Text(root["fullTranscript"]);
        TakeModelPartsApart(labour, SaidNumbers.In(transcript));
        FoldRuns(root, labour, transcript);
    }

    /// <summary>
    /// r2, r3, r5, r6, r7: every model-written <c>parts</c> array becomes rows again, right after its total. The total keeps
    /// its count only when he said that number; a total left with nothing it states goes. A part that repeats a row already
    /// there (same count, same words) is not added twice.
    /// </summary>
    private static void TakeModelPartsApart(JsonArray labour, HashSet<decimal> said)
    {
        for (var i = 0; i < labour.Count; i++)
        {
            if (labour[i] is not JsonObject row || !row.ContainsKey("parts"))
            {
                continue;
            }

            var parts = row["parts"] is JsonArray list ? list.OfType<JsonObject>().ToList() : [];
            row.Remove("parts");
            var type = Text(row["type"]);

            if (Number(row["count"]) is { } total && !SaidNumbers.Holds(said, total))
            {
                row.Remove("count");
            }

            var insertAt = i + 1;
            if (!row.ContainsKey("count") && row.All(p => BareTotalKeys.Contains(p.Key)))
            {
                labour.RemoveAt(i);
                insertAt = i;
            }

            var added = 0;
            foreach (var part in parts)
            {
                if (RowOf(part, type) is not { } partRow
                    || labour.OfType<JsonObject>().Any(r => SameGroup(r, partRow)))
                {
                    continue;
                }

                labour.Insert(insertAt + added, partRow);
                added++;
            }

            i = insertAt + added - 1;
        }
    }

    private static JsonObject? RowOf(JsonObject part, string type)
    {
        var count = WholeCount(part["count"]);
        var words = Text(part["sourceText"]);
        if (count is null && words.Length == 0)
        {
            return null;
        }

        var row = new JsonObject();
        if (type.Length > 0)
        {
            row["type"] = type;
        }

        if (count is { } c)
        {
            row["count"] = c;
        }

        if (words.Length > 0)
        {
            row["sourceText"] = words;
        }

        return row;
    }

    private static bool SameGroup(JsonObject row, JsonObject part)
    {
        var words = Plain(Text(part["sourceText"]));
        return words.Length > 0
               && Plain(Text(row["sourceText"])) == words
               && WholeCount(row["count"]) == WholeCount(part["count"]);
    }

    /// <summary>r1, r4, r8 and ruling 1: each run folds its group rows into the total row's <c>parts</c>, or asks.</summary>
    private static void FoldRuns(JsonObject root, JsonArray labour, string transcript)
    {
        var sentences = SentenceMark().Split(transcript)
            .Select(s => s.Trim())
            .Where(s => s.Length > 0)
            .Select(s => new Sentence(s, Plain(s), SaidNumbers.Tokens(s)))
            .ToList();
        if (sentences.Count < 2 || labour.Count < 2)
        {
            return;
        }

        var rows = labour.OfType<JsonObject>().ToList();
        var sentenceOf = rows.ToDictionary<JsonObject, JsonObject, int>(r => r, r => UniqueSentence(Plain(Text(r["sourceText"])), sentences), ReferenceEqualityComparer.Instance);
        var asked = 0;

        for (var at = 0; at + 1 < sentences.Count; at++)
        {
            if (PeopleCountAt(sentences[at].Tokens, 0) < 0 || !StartsWithTie(sentences[at + 1].Tokens))
            {
                continue;
            }

            var head = at;
            var run = new List<int> { at + 1 };
            var next = at + 2;
            while (next < sentences.Count && IsFollowingGroup(sentences[next].Tokens))
            {
                run.Add(next++);
            }

            // A sentence taken by a run never starts another one (a second tie word ends the run and folds nothing).
            at = next - 1;

            var totals = rows.Where(r => sentenceOf[r] == head).ToList();
            if (totals.Count != 1
                || WholeCount(totals[0]["count"]) is not { } total
                || !SaidNumbers.Holds(SaidNumbers.In(sentences[head].Text), total))
            {
                continue;
            }

            var totalRow = totals[0];
            var groups = rows.Where(r => run.Contains(sentenceOf[r])).OrderBy(r => sentenceOf[r]).ToList();
            if (groups.Count == 0)
            {
                continue;
            }

            if (groups.Sum(g => WholeCount(g["count"]) ?? 0) > total)
            {
                asked++;
                Ask(root, asked, sentences[head].Text);
                continue;
            }

            var type = Text(totalRow["type"]);
            if (!groups.All(g => g.All(p => FoldableKeys.Contains(p.Key))
                                 && (Text(g["type"]).Length == 0 || string.Equals(Text(g["type"]), type, StringComparison.OrdinalIgnoreCase))))
            {
                continue;
            }

            var parts = new JsonArray();
            foreach (var group in groups)
            {
                parts.Add(PartOf(group, parts.Count + 1, root["cropActivities"] as JsonArray));
                labour.Remove(group);
                rows.Remove(group);
            }

            totalRow["parts"] = parts;
        }
    }

    private static JsonObject PartOf(JsonObject group, int k, JsonArray? cropActivities)
    {
        var words = Text(group["sourceText"]);
        var part = new JsonObject { ["id"] = $"part_{k}" };
        if (WholeCount(group["count"]) is { } count)
        {
            part["count"] = count;
        }

        if (JobTitleWithin(words, cropActivities) is { } title)
        {
            part["activity"] = title;
        }

        part["sourceText"] = words;
        return part;
    }

    /// <summary>r4: the Marathi title of the first crop work whose own words lie inside the part's words.</summary>
    private static string? JobTitleWithin(string partWords, JsonArray? cropActivities)
    {
        var within = $" {Plain(partWords)} ";
        foreach (var activity in cropActivities?.OfType<JsonObject>() ?? [])
        {
            var title = Text(activity["title"]);
            var words = Plain(Text(activity["sourceText"]));
            if (title.Length > 0 && !title.Any(char.IsAsciiLetter) && words.Length > 0
                && within.Contains($" {words} ", StringComparison.Ordinal))
            {
                return title;
            }
        }

        return null;
    }

    private static void Ask(JsonObject root, int n, string totalSentence)
    {
        if (root["unclearSegments"] is not JsonArray unclear)
        {
            unclear = [];
            root["unclearSegments"] = unclear;
        }

        unclear.Add(new JsonObject
        {
            ["id"] = $"unclear_labour_total_{n}",
            ["rawText"] = totalSentence,
            ["reason"] = ExceedReason,
            ["kind"] = TotalKind,
        });
    }

    /// <summary>The one sentence holding these words (whole words only); -1 when none or more than one does.</summary>
    private static int UniqueSentence(string words, List<Sentence> sentences)
    {
        if (words.Length == 0)
        {
            return -1;
        }

        var found = -1;
        for (var i = 0; i < sentences.Count; i++)
        {
            if (!$" {sentences[i].Plain} ".Contains($" {words} ", StringComparison.Ordinal))
            {
                continue;
            }

            if (found >= 0)
            {
                return -1;
            }

            found = i;
        }

        return found;
    }

    /// <summary>The index of the first number token (at or after <paramref name="from"/>) followed by a people word; -1 if none.</summary>
    private static int PeopleCountAt(List<string> tokens, int from)
    {
        for (var i = from; i + 1 < tokens.Count; i++)
        {
            if (IsWholeAboveZero(SaidNumbers.ValueOf(tokens[i])) && IsPeopleWord(tokens[i + 1]))
            {
                return i;
            }
        }

        return -1;
    }

    private static bool StartsWithTie(List<string> tokens)
    {
        var count = PeopleCountAt(tokens, 0);
        return count > 0 && tokens.Take(count).Any(TieWords.Contains);
    }

    private static bool IsFollowingGroup(List<string> tokens)
    {
        var first = 0;
        while (first < tokens.Count && Leading.Contains(tokens[first]))
        {
            first++;
        }

        return PeopleCountAt(tokens, first) == first && !StatesANewTotal(tokens);
    }

    /// <summary>
    /// A total verb and no job. The job is read with the same task words as <see cref="UnsaidDetailGuard.NamesATask"/>, on the
    /// sentence without its numbers and people words ("कामगार" holds "काम" and names no job).
    /// </summary>
    private static bool StatesANewTotal(List<string> tokens) =>
        tokens.Any(PresenceWords.Contains)
        && !UnsaidDetailGuard.NamesATask(string.Join(' ', tokens.Where(t =>
            t != SaidNumbers.Break && !IsPeopleWord(t) && !PresenceWords.Contains(t) && SaidNumbers.ValueOf(t) is null)));

    private static bool IsPeopleWord(string token) => PeopleStems.Any(s => token.StartsWith(s, StringComparison.Ordinal));

    private static bool IsWholeAboveZero(decimal? value) => value is { } v && v > 0m && v == decimal.Truncate(v) && v <= 10000m;

    /// <summary>r5: a count that is a whole number above 0, or nothing (never rounded).</summary>
    private static int? WholeCount(JsonNode? node) => Number(node) is { } n && IsWholeAboveZero(n) ? (int)n : null;

    private static decimal? Number(JsonNode? node)
    {
        if (node is not JsonValue value)
        {
            return null;
        }

        // A number read from the answer converts to any type; one written in code (LabourRowGuard writes an int) only to its own.
        if (value.TryGetValue<decimal>(out var d))
        {
            return d;
        }

        if (value.TryGetValue<int>(out var i))
        {
            return i;
        }

        if (value.TryGetValue<long>(out var l))
        {
            return l;
        }

        if (value.TryGetValue<double>(out var f) && double.IsFinite(f))
        {
            return (decimal)f;
        }

        return value.TryGetValue<string>(out var s)
               && decimal.TryParse(s.Trim(), NumberStyles.AllowDecimalPoint | NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;

    /// <summary>Letters, marks and digits only, lower-case, one space between words: how his words are compared.</summary>
    private static string Plain(string text)
    {
        var builder = new StringBuilder(text.Length);
        var space = false;
        foreach (var c in text.ToLowerInvariant())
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

    private sealed record Sentence(string Text, string Plain, List<string> Tokens);

    // A sentence ends at a full stop (not a decimal point), a danda, a question or exclamation mark, or a line break. A comma
    // does not end one: "10 जणांनी सरी काढल्या, 5 जणांनी माती लावली" is one sentence.
    [GeneratedRegex(@"[।॥?!\n]+|\.(?!\p{Nd})|(?<!\p{Nd})\.")]
    private static partial Regex SentenceMark();
}
