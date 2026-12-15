using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (15 Dec founder check on the PC; doctrine P4, P7). Founder: "1000 रुपये
/// ट्रॅक्टरला गेले is use of machinery". Money he spent on a machine today ("ट्रॅक्टरचे ₹1000 गेले") means the machine worked today,
/// so the day's यंत्र part must show it; the sorter wrote only the expense line and the saved screen said "यंत्र — सांगितलं नाही".
///
/// <para>For each expense row whose OWN WORDS (<c>sourceText</c>) name a machine (<see cref="RowKeyCanonicalGuard.MachineKinds"/>)
/// and carry no repair / instalment / purchase word, and no machine row of that kind exists, one machine row is added:
/// <c>type</c> = that kind, <c>sourceText</c> = his words, and nothing else. No amount, hours or hire/fuel split is written on it
/// (P4: nothing he did not say); the money stays once, on the expense line (P7). A machine word only in the model's
/// <c>reason</c> and not in his words adds nothing. With no transcript it does nothing.</para>
/// </summary>
internal static class MachineFromExpenseGuard
{
    // Money for the machine that is not the machine working today: a repair, an instalment or loan, insurance, buying it.
    private static readonly string[] NotUseWords =
    [
        "दुरुस्त", "रिपेअर", "रिपेयर", "repair", "सर्व्हिस", "सर्विस", "service", "हप्ता", "हप्त्या", "emi", "कर्ज", "loan",
        "विमा", "insurance", "पासिंग", "विकत", "खरेदी", "नवीन",
    ];

    public static void Apply(JsonObject root)
    {
        var transcript = Text(root["fullTranscript"]);
        if (transcript.Length == 0 || root["activityExpenses"] is not JsonArray expenses)
        {
            return;
        }

        if (root["machinery"] is not JsonArray machinery)
        {
            machinery = [];
            root["machinery"] = machinery;
        }

        var kindsPresent = machinery.OfType<JsonObject>()
            .Select(m => Text(m["type"]).ToLowerInvariant())
            .Where(k => k.Length > 0)
            .ToHashSet(StringComparer.Ordinal);

        foreach (var expense in expenses.OfType<JsonObject>().ToList())
        {
            var words = Text(expense["sourceText"]);
            if (words.Length == 0 || !transcript.Contains(words, StringComparison.Ordinal))
            {
                continue;
            }

            var lower = words.ToLowerInvariant();
            if (NotUseWords.Any(w => lower.Contains(w, StringComparison.Ordinal)))
            {
                continue;
            }

            foreach (var kind in RowKeyCanonicalGuard.MachineKindsIn(words))
            {
                if (!kindsPresent.Add(kind))
                {
                    continue;
                }

                var row = new JsonObject { ["type"] = kind, ["sourceText"] = words };
                if (expense["provenanceVerified"] is JsonValue verified && verified.TryGetValue<bool>(out var v))
                {
                    row["provenanceVerified"] = v;
                }

                machinery.Add(row);
            }
        }
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
