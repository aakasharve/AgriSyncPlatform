using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.Logs.Content;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.4; finding C1) - work he said was done is not a task
/// to do. Live, on Gemini 3.5 Flash-Lite: "नेहमीप्रमाणे पाणी दिलं" came back as the planned task "पाणी देणे" (due "नेहमीप्रमाणे"), and
/// "आज सगळ्या प्लॉटवर सल्फर फवारलं" came back with the planned task "फवारणी करणे" beside the done spray. Every planned task becomes a
/// real reminder on the server, so the farmer was told to do what he had just reported doing.
///
/// <para>The mirror of <see cref="FutureTenseActivityGuard"/> (which tags done-work that is really still to do). A planned task is
/// tagged <see cref="PlannedWorkProjection.SaidAsDoneKey"/> = true when:</para>
/// <list type="bullet">
/// <item>its OWN words (<c>sourceText</c>, else <c>rawText</c>) carry a past-tense execution word and no sign of work still to
/// come ("पाणी दिलं"); or</item>
/// <item>it has no words of its own, and the WHOLE transcript is past tense with no sign of work still to come: nothing he said
/// could be a plan, so the task did not come from his words.</item>
/// </list>
///
/// <para>Tagged, never deleted and never moved: a mechanical check does not destroy what the model extracted, and it does not
/// invent the done-work row the model failed to write. The tag keeps the item out of the reminders
/// (<see cref="PlannedWorkProjection"/>). <b>Deliberately conservative:</b> any sign of future intent, in the task's own words or
/// (for a task without words) anywhere in the transcript, leaves the task alone. With no transcript and no words there is nothing
/// to judge and nothing is tagged.</para>
/// </summary>
internal static partial class DoneWorkPlannedTaskGuard
{
    /// <summary>The mark on an irrigation row this guard wrote from a misfiled planned task (CTO ruling M8).</summary>
    public const string FromPlannedTaskKey = "fromSaidAsDoneTask";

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
        foreach (var node in planned)
        {
            if (node is not JsonObject task ||
                task[PlannedWorkProjection.SaidAsDoneKey] is JsonValue existing && existing.TryGetValue<bool>(out var already) && already)
            {
                continue;
            }

            if (IsSaidAsDone(OwnWords(task), ReadString(task["dueHint"]), transcript))
            {
                task[PlannedWorkProjection.SaidAsDoneKey] = true;
            }
        }

        WriteTheWateringHeDid(root, planned, transcript);
    }

    /// <summary>
    /// CTO ruling M8 (29 Nov), WATERING ONLY. Live, "नेहमीप्रमाणे पाणी दिलं" came back as the planned task "पाणी देणे" and no
    /// irrigation row: the tag above stops the false reminder, but the watering he did was then on the record nowhere. When the
    /// answer has NO irrigation row and a task tagged just now is about पाणी, ONE irrigation row is written from his own words:
    /// no method, no hours, only <c>sourceText</c> (the task's own words, or the one transcript clause that says the water was
    /// given) and a mark that the server wrote it. Narrow on purpose: nothing else is ever converted, water said with a spray or
    /// in litres is left alone (that is tank water), and the tagged task itself stays as it is.
    /// </summary>
    private static void WriteTheWateringHeDid(JsonObject root, JsonArray planned, string transcript)
    {
        if (root["irrigation"] is JsonArray { Count: > 0 })
        {
            return;
        }

        foreach (var task in planned.OfType<JsonObject>())
        {
            if (!(task[PlannedWorkProjection.SaidAsDoneKey] is JsonValue tagged && tagged.TryGetValue<bool>(out var done) && done))
            {
                continue;
            }

            if (WateringWords(OwnWords(task), ReadString(task["title"]), transcript) is not { } words)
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
        if (IsADoneWatering(ownWords))
        {
            return ownWords.Trim();
        }

        // The task has no words of its own (or they are not the watering): only a task whose TITLE is about water, and only
        // when exactly one clause of what he said is a watering he did.
        if (ownWords.Trim().Length > 0 || !title.Contains("पाणी", StringComparison.Ordinal))
        {
            return null;
        }

        var clauses = Clause().Split(transcript).Select(c => c.Trim()).Where(IsADoneWatering).ToList();
        return clauses.Count == 1 ? clauses[0] : null;
    }

    private static bool IsADoneWatering(string words) =>
        words.Contains("पाणी", StringComparison.Ordinal)
        && !FutureTenseActivityGuard.SaysNot(words) // "पाणी दिलं नाही", "पाणी देता आले नाही": no watering happened (N1)
        && FutureTenseActivityGuard.SaysDone(words)
        && !FutureTenseActivityGuard.SaysStillToDo(words)
        && !NotWateringWords.Any(w => words.Contains(w, StringComparison.OrdinalIgnoreCase));

    [GeneratedRegex(@"[,;।.!?\n]+|\s+(?:आणि|व|अन्)\s+")]
    private static partial Regex Clause();

    /// <summary>Exposed for the tests: the rule on a task's own words, its due hint, and the whole transcript.</summary>
    internal static bool IsSaidAsDone(string ownWords, string dueHint, string transcript)
    {
        // A due hint that itself names a later day ("उद्या") is future intent, whatever the other words are.
        if (FutureTenseActivityGuard.SaysStillToDo(dueHint))
        {
            return false;
        }

        // Review round 2, N1: what he says did NOT happen is never work done. "आज पाणी दिलं नाही" has the past word "दिलं" and
        // means the opposite. For a task with no words of its own, a "not" anywhere in what he said is enough to stand aside.
        var own = ownWords.Trim();
        if (FutureTenseActivityGuard.SaysNot(own.Length > 0 ? own : transcript))
        {
            return false;
        }

        // CTO ruling, round 3 (live R02 / R03): "सुतळीला सव्वाशे रुपये लागले" came back with the reminder "सुतळी खरेदी करणे", and
        // "डिझेल दहा लिटर लागलं" with "डिझेल आणणे". When NOTHING he said looks ahead and what he said is past tense, no planned
        // task can be his: every one is tagged, whatever words the model gave it.
        if (FutureTenseActivityGuard.SaysDone(transcript) && !FutureTenseActivityGuard.SaysStillToDo(transcript))
        {
            return true;
        }

        // He did look ahead somewhere: only a task whose OWN words are past tense with no sign of future is tagged.
        return own.Length > 0 && FutureTenseActivityGuard.SaysDone(own) && !FutureTenseActivityGuard.SaysStillToDo(own);
    }

    private static string OwnWords(JsonObject task)
    {
        var source = ReadString(task["sourceText"]);
        return source.Trim().Length > 0 ? source : ReadString(task["rawText"]);
    }

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s : string.Empty;
}
