using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A3; doctrine P4) - one amount he said once is ONE money line.
/// "tractor-चे ₹1000 झाले" must never be ₹1000 on the tractor's <c>rentalCost</c> AND ₹1000 as an <c>activityExpenses</c> row: the
/// day would then hold ₹2000 he never spent.
///
/// <para>The guard acts only when all three hold:</para>
/// <list type="bullet">
/// <item>a machine's <c>rentalCost</c> or <c>fuelCost</c> and exactly one expense row's <c>totalAmount</c> hold the same amount;</item>
/// <item>the two rows' <c>sourceText</c> overlap (one holds the other, or they cover the same stretch of the transcript), or the
///   expense's <c>reason</c> names that machine (its type's words, <see cref="RowKeyCanonicalGuard.MachineKinds"/>, or its
///   implement);</item>
/// <item>that amount was said exactly once (<see cref="SaidNumbers.TimesSaid"/>). Said twice, both lines are his.</item>
/// </list>
/// <para>Then the machine keeps the cost only when its own words carry the word for that cost: a hire word (भाडे, भाड्याने) for
/// <c>rentalCost</c>, a fuel word (डिझेल, पेट्रोल, इंधन) for <c>fuelCost</c>; the expense row is removed. Otherwise the cost key is
/// removed from the machine row and the expense row keeps the amount. The machine row itself always stays (the machine was
/// used). It never adds, moves or changes an amount, and with no transcript it does nothing.</para>
/// </summary>
internal static class MachineCostOnceGuard
{
    // Word starts, matched against the words of the machine row's own text (lower-case): "भाड" is भाडे, भाडं, भाड्याने, भाड्याचे.
    private static readonly string[] HireWords = ["भाड", "rent", "hire", "bhad"];

    // NOT a bare "तेल" (merge-gate ruling, A3 review): "निंबोळी तेल" / "फवारणीचं तेल" is spray oil, and the expense row in his own
    // words must keep it. MarathiPromptData's "diesel" vocab row keeps तेल; that is the prompt's vocabulary, a different job.
    private static readonly string[] FuelWords = ["डिझेल", "डीझेल", "डिझल", "पेट्रोल", "इंधन", "diesel", "petrol", "fuel"];

    private static readonly (string Key, string[] Words)[] CostKeys =
    [
        ("rentalCost", HireWords),
        ("fuelCost", FuelWords),
    ];

    public static void Apply(JsonObject root)
    {
        var transcript = Text(root["fullTranscript"]);
        if (transcript.Length == 0 || root["machinery"] is not JsonArray machinery || root["activityExpenses"] is not JsonArray expenses)
        {
            return;
        }

        foreach (var machine in machinery.OfType<JsonObject>())
        {
            foreach (var (key, words) in CostKeys)
            {
                if (Number(machine[key]) is not { } amount || amount <= 0m)
                {
                    continue;
                }

                var tied = expenses.OfType<JsonObject>()
                    .Where(e => Number(e["totalAmount"]) == amount && (Overlap(machine, e, transcript) || NamesMachine(e, machine)))
                    .ToList();
                if (tied.Count != 1 || SaidNumbers.TimesSaid(transcript, amount) != 1)
                {
                    continue;
                }

                if (Carries(Text(machine["sourceText"]), words))
                {
                    expenses.Remove(tied[0]);
                }
                else
                {
                    machine.Remove(key);
                }
            }
        }
    }

    private static bool Overlap(JsonObject machine, JsonObject expense, string transcript)
    {
        var a = Text(machine["sourceText"]);
        var b = Text(expense["sourceText"]);
        if (a.Length == 0 || b.Length == 0)
        {
            return false;
        }

        if (a.Contains(b, StringComparison.Ordinal) || b.Contains(a, StringComparison.Ordinal))
        {
            return true;
        }

        var at = transcript.IndexOf(a, StringComparison.Ordinal);
        var bt = transcript.IndexOf(b, StringComparison.Ordinal);
        return at >= 0 && bt >= 0 && at < bt + b.Length && bt < at + a.Length;
    }

    private static bool NamesMachine(JsonObject expense, JsonObject machine)
    {
        var reason = Text(expense["reason"]);
        if (reason.Length == 0)
        {
            return false;
        }

        var kinds = new[] { Text(machine["type"]), Text(machine["machineKind"]) }
            .Where(k => k.Length > 0)
            .Select(k => k.ToLowerInvariant())
            .ToHashSet(StringComparer.Ordinal);
        var names = RowKeyCanonicalGuard.MachineKinds
            .Where(m => kinds.Contains(m.Kind))
            .SelectMany(m => m.Words)
            .Concat(kinds.Where(k => k != "other"))
            .Append(Text(machine["implement"]))
            .Where(w => w.Length >= 2);

        return names.Any(w => reason.Contains(w, StringComparison.OrdinalIgnoreCase));
    }

    private static bool Carries(string text, string[] words) =>
        SaidNumbers.Tokens(text).Any(token => words.Any(w => token.StartsWith(w, StringComparison.Ordinal)));

    private static decimal? Number(JsonNode? node)
    {
        if (node is not JsonValue value)
        {
            return null;
        }

        if (value.GetValueKind() == JsonValueKind.String)
        {
            return value.TryGetValue<string>(out var s)
                && decimal.TryParse(s, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed) ? parsed : null;
        }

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

        return value.TryGetValue<double>(out var f) ? (decimal)f : null;
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
