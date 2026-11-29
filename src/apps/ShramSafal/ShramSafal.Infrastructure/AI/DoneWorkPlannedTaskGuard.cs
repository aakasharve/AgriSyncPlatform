using System.Text.Json.Nodes;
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
internal static class DoneWorkPlannedTaskGuard
{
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
    }

    /// <summary>Exposed for the tests: the rule on a task's own words, its due hint, and the whole transcript.</summary>
    internal static bool IsSaidAsDone(string ownWords, string dueHint, string transcript)
    {
        // A due hint that itself names a later day ("उद्या") is future intent, whatever the other words are.
        if (FutureTenseActivityGuard.SaysStillToDo(dueHint))
        {
            return false;
        }

        if (ownWords.Trim().Length > 0)
        {
            return FutureTenseActivityGuard.SaysDone(ownWords) && !FutureTenseActivityGuard.SaysStillToDo(ownWords);
        }

        // No words of its own: only when everything he said is past tense ("... फवारलं") and nothing in it looks ahead. A bare
        // order to himself ("DAP मागव") has no past word and is left alone.
        return FutureTenseActivityGuard.SaysDone(transcript) && !FutureTenseActivityGuard.SaysStillToDo(transcript);
    }

    private static string OwnWords(JsonObject task)
    {
        var source = ReadString(task["sourceText"]);
        return source.Trim().Length > 0 ? source : ReadString(task["rawText"]);
    }

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s : string.Empty;
}
