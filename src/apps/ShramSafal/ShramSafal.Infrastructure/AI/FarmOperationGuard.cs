using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A2, ruling 8 option a) - a crop-work title that is not a known farm job
/// but is one letter from one (<see cref="FarmOperationWords.NearMisses"/>) is not stored as work: it becomes a question. The
/// 10:08 note's "नाती लावणे" (heard for "माती") is the case: nobody does नाती लावणे, and the day must not say he did (P4).
///
/// <para>The <c>cropActivities</c> row is removed and carried WHOLE on one <c>unclearSegments</c> item:
/// <c>{ id: "unclear_op_&lt;n&gt;", rawText: his words (or the title), reason: "unknown_vocabulary", kind: "farmOperation",
/// suggestedRephrase: the near job when there is exactly one, row: the removed row }</c>. The row keeps its id, place marks and
/// numbers, so the phone's "हो" (B9) restores it with only the title changed; a row pointing at it by
/// <c>linkedActivityId</c> is left as it is and resolves again once it is back. A labour part whose activity is that title
/// loses the activity (the part's count and words stay). A title that is known, whose first word is a work noun, or that is
/// near no known job stays a work row, as before. The server writes no Marathi sentence: the phone words the question.</para>
/// </summary>
internal static class FarmOperationGuard
{
    internal const string Kind = "farmOperation";
    internal const string Reason = "unknown_vocabulary";

    public static void Apply(JsonObject root)
    {
        if (root["cropActivities"] is not JsonArray activities)
        {
            return;
        }

        for (var i = 0; i < activities.Count; i++)
        {
            if (activities[i] is not JsonObject row)
            {
                continue;
            }

            var title = Text(row["title"]);
            if (title.Length == 0 || FarmOperationWords.IsKnown(title))
            {
                continue;
            }

            var near = FarmOperationWords.NearMisses(title);
            if (near.Count == 0)
            {
                continue;
            }

            activities.RemoveAt(i);
            i--;
            Ask(root, row, title, near);
            DropPartActivity(root["labour"] as JsonArray, title);
        }
    }

    private static void Ask(JsonObject root, JsonObject row, string title, IReadOnlyList<string> near)
    {
        if (root["unclearSegments"] is not JsonArray unclear)
        {
            unclear = [];
            root["unclearSegments"] = unclear;
        }

        var asked = unclear.OfType<JsonObject>().Count(u => Text(u["kind"]) == Kind);
        var words = Text(row["sourceText"]);
        var item = new JsonObject
        {
            ["id"] = $"unclear_op_{asked + 1}",
            ["rawText"] = words.Length > 0 ? words : title,
            ["reason"] = Reason,
            ["kind"] = Kind,
        };
        if (near.Count == 1)
        {
            item["suggestedRephrase"] = near[0];
        }

        item["row"] = row;
        unclear.Add(item);
    }

    private static void DropPartActivity(JsonArray? labour, string title)
    {
        foreach (var part in labour?.OfType<JsonObject>().Select(r => r["parts"]).OfType<JsonArray>().SelectMany(p => p.OfType<JsonObject>()) ?? [])
        {
            if (string.Equals(Text(part["activity"]), title, StringComparison.Ordinal))
            {
                part.Remove("activity");
            }
        }
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
