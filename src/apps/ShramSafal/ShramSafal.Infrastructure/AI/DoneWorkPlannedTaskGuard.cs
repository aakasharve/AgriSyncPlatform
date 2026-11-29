using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.Logs.Content;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.4; finding C1) - a planned task becomes a real
/// reminder on the server, so it must be HIS plan. Live, on Gemini 3.5 Flash-Lite: "नेहमीप्रमाणे पाणी दिलं" came back as the planned
/// task "पाणी देणे", "आज सगळ्या प्लॉटवर सल्फर फवारलं" with the task "फवारणी करणे", and "सुतळीला सव्वाशे रुपये लागले" with "सुतळी खरेदी करणे".
///
/// <para>Two rules, in this order (CTO ruling, round 4; they replace the round-3 rule that judged a task by the whole
/// transcript and cost real plans their reminder):</para>
/// <list type="number">
/// <item><b>Provenance first.</b> A planned task with no words of its own (<c>sourceText</c>, else <c>rawText</c>), or with words
/// that are not in the transcript, is not his: it is tagged <see cref="PlannedWorkProjection.TaskWordsMissingKey"/> and is never
/// a reminder. This alone covers a task the model made up.</item>
/// <item><b>Own words second.</b> A task that does quote him is tagged <see cref="PlannedWorkProjection.SaidAsDoneKey"/> ONLY
/// when the transcript clause that holds its words is a completed past ("सल्फर फवारलं"), is not negated ("पाणी दिलं नाही"), and
/// holds no look-ahead sign (<see cref="FutureTenseActivityGuard.LooksAhead"/>: an order, a future verb, a day or time to
/// come). The clause decides, not the quoted words alone: "पाणी दिलं" quoted out of "आज पाणी दिलं नाही" is not work done.</item>
/// </list>
///
/// <para>Tagged, never deleted and never moved: a mechanical check does not destroy what the model extracted. With no transcript
/// there is nothing to check against and nothing is tagged.</para>
/// </summary>
internal static partial class DoneWorkPlannedTaskGuard
{
    /// <summary>The mark on an irrigation row this guard wrote from a misfiled planned task (CTO ruling M8).</summary>
    public const string FromPlannedTaskKey = "fromSaidAsDoneTask";

    /// <summary>What the guard says about one planned task.</summary>
    internal enum Verdict
    {
        /// <summary>His plan (or nothing this guard can say otherwise): left as it is.</summary>
        Keep,

        /// <summary>No words of its own, or words he did not say.</summary>
        WordsMissing,

        /// <summary>His own words, and they say the work is done.</summary>
        SaidAsDone,
    }

    // Water that is a spray's tank water, or that was measured out, is not "the crop was watered".
    private static readonly string[] NotWateringWords =
        ["फवार", "स्प्रे", "spray", "मिसळ", "औषध", "टाकी", "टाक्या", "टँक", "लिटर", "लीटर", "वापरल", "ड्रेंच"];

    public static void Apply(JsonObject root)
    {
        if (root["plannedTasks"] is not JsonArray planned || planned.Count == 0)
        {
            return;
        }

        var transcript = ReadString(root["fullTranscript"]);
        foreach (var task in planned.OfType<JsonObject>())
        {
            switch (Judge(OwnWords(task), ReadString(task["dueHint"]), transcript))
            {
                case Verdict.WordsMissing:
                    task[PlannedWorkProjection.TaskWordsMissingKey] = true;
                    break;
                case Verdict.SaidAsDone:
                    task[PlannedWorkProjection.SaidAsDoneKey] = true;
                    break;
            }
        }

        WriteTheWateringHeDid(root, planned, transcript);
    }

    /// <summary>The two rules on one task: its own words, its due hint, and the whole transcript. Exposed for the tests.</summary>
    internal static Verdict Judge(string ownWords, string dueHint, string transcript)
    {
        if (string.IsNullOrWhiteSpace(transcript))
        {
            return Verdict.Keep;
        }

        // 1. Provenance: the task must quote him.
        if (!IsInTranscript(ownWords, transcript))
        {
            return Verdict.WordsMissing;
        }

        // 2. His own words: done only when the clause they stand in is a completed past, not negated, with nothing ahead.
        var clause = ClauseOf(ownWords, transcript);
        return FutureTenseActivityGuard.SaysDone(clause)
               && !FutureTenseActivityGuard.SaysNot(clause)
               && !FutureTenseActivityGuard.LooksAhead(clause)
               && !FutureTenseActivityGuard.LooksAhead(dueHint)
            ? Verdict.SaidAsDone
            : Verdict.Keep;
    }

    /// <summary>Is this task tagged as work he said was done? Exposed for the tests.</summary>
    internal static bool IsSaidAsDone(string ownWords, string dueHint, string transcript) =>
        Judge(ownWords, dueHint, transcript) == Verdict.SaidAsDone;

    /// <summary>Are these words really in what he said? Compared on letters and digits only (punctuation and spacing do not count).</summary>
    internal static bool IsInTranscript(string words, string transcript)
    {
        var own = Plain(words);
        return own.Length > 0 && Plain(transcript).Contains(own, StringComparison.Ordinal);
    }

    /// <summary>
    /// The part of the transcript that holds these words: the comma-level clause(s) they stand in; when they run over several
    /// clauses, the whole sentence(s); else the words themselves. Negation and look-ahead are read off THIS, so "पाणी दिलं" out of
    /// "आज पाणी दिलं नाही" is read with its "नाही".
    /// </summary>
    internal static string ClauseOf(string words, string transcript)
    {
        var own = Plain(words);
        if (own.Length == 0)
        {
            return words;
        }

        foreach (var splitter in new[] { Clause(), Sentence() })
        {
            var holding = splitter.Split(transcript).Where(c => Plain(c).Contains(own, StringComparison.Ordinal)).ToList();
            if (holding.Count > 0)
            {
                return string.Join(" , ", holding.Select(c => c.Trim()));
            }
        }

        return Plain(transcript).Contains(own, StringComparison.Ordinal) ? transcript : words;
    }

    /// <summary>
    /// CTO ruling M8 (29 Nov), WATERING ONLY. Live, "नेहमीप्रमाणे पाणी दिलं" came back as the planned task "पाणी देणे" and no
    /// irrigation row: the tag stops the false reminder, but the watering he did was then on the record nowhere. When the answer
    /// has NO irrigation row and a task tagged just now (either way) is about पाणी, ONE irrigation row is written from his own
    /// words: no method, no hours, only <c>sourceText</c> (the task's own quoted words, or the one transcript clause that says
    /// the water was given) and a mark that the server wrote it. Narrow on purpose: nothing else is ever converted, water said
    /// with a spray or in litres is left alone (that is tank water), a negated clause is never a watering, and the tagged task
    /// itself stays as it is.
    /// </summary>
    private static void WriteTheWateringHeDid(JsonObject root, JsonArray planned, string transcript)
    {
        if (root["irrigation"] is JsonArray { Count: > 0 })
        {
            return;
        }

        foreach (var task in planned.OfType<JsonObject>())
        {
            var done = IsTrue(task[PlannedWorkProjection.SaidAsDoneKey]);
            if (!done && !IsTrue(task[PlannedWorkProjection.TaskWordsMissingKey]))
            {
                continue;
            }

            // Words that are not his are never written to the record: such a task is read by its title and the transcript only.
            if (WateringWords(done ? OwnWords(task) : string.Empty, ReadString(task["title"]), transcript) is not { } words)
            {
                continue;
            }

            if (root["irrigation"] is not JsonArray irrigation)
            {
                irrigation = [];
                root["irrigation"] = irrigation;
            }

            irrigation.Add(new JsonObject
            {
                ["sourceText"] = words,
                [FromPlannedTaskKey] = true,
            });
            return;
        }
    }

    /// <summary>His own words for a watering he did, or null when this task is not one. Exposed for the tests.</summary>
    internal static string? WateringWords(string ownWords, string title, string transcript)
    {
        if (ownWords.Trim().Length > 0)
        {
            // Quoted words: the clause they stand in must itself be a watering that happened.
            return IsInTranscript(ownWords, transcript) && IsADoneWatering(ownWords) && IsADoneWatering(ClauseOf(ownWords, transcript))
                ? ownWords.Trim()
                : null;
        }

        // No words of its own: only a task whose TITLE is about water, and only when exactly one clause of what he said is a
        // watering he did.
        if (!title.Contains("पाणी", StringComparison.Ordinal))
        {
            return null;
        }

        var clauses = FineClause().Split(transcript).Select(c => c.Trim()).Where(IsADoneWatering).ToList();
        return clauses.Count == 1 ? clauses[0] : null;
    }

    private static bool IsADoneWatering(string words) =>
        words.Contains("पाणी", StringComparison.Ordinal)
        && !FutureTenseActivityGuard.SaysNot(words) // "पाणी दिलं नाही", "पाणी देता आले नाही": no watering happened (N1)
        && FutureTenseActivityGuard.SaysDone(words)
        && !FutureTenseActivityGuard.SaysStillToDo(words)
        && !NotWateringWords.Any(w => words.Contains(w, StringComparison.OrdinalIgnoreCase));

    /// <summary>Letters, marks and digits only, lower-case, one space between words.</summary>
    private static string Plain(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var builder = new StringBuilder(text.Length);
        var space = false;
        foreach (var c in text.Trim().ToLowerInvariant())
        {
            if (char.IsLetterOrDigit(c) || char.GetUnicodeCategory(c) is System.Globalization.UnicodeCategory.NonSpacingMark
                    or System.Globalization.UnicodeCategory.SpacingCombiningMark)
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

    private static bool IsTrue(JsonNode? node) => node is JsonValue value && value.TryGetValue<bool>(out var flag) && flag;

    private static string OwnWords(JsonObject task)
    {
        var source = ReadString(task["sourceText"]);
        return source.Trim().Length > 0 ? source : ReadString(task["rawText"]);
    }

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s : string.Empty;

    // A comma-level clause: what stands between two marks.
    [GeneratedRegex(@"[,;।!?\n]+|\.(?!\p{Nd})")]
    private static partial Regex Clause();

    // A sentence: what stands between two full stops, dandas or line breaks.
    [GeneratedRegex(@"[।!?\n]+|\.(?!\p{Nd})")]
    private static partial Regex Sentence();

    // The finest cut, for finding the one watering clause: marks, and the joining words.
    [GeneratedRegex(@"[,;।.!?\n]+|\s+(?:आणि|व|अन्)\s+")]
    private static partial Regex FineClause();
}
