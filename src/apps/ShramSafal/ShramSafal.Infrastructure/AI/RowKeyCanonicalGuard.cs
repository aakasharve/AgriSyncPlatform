using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.2; findings B1, C5, D1, D2) - one row contract for
/// machinery, expense and wage rows, on every provider. Live answers gave a machine as <c>{"equipment":"Tractor"}</c> one call and
/// <c>{"machineType":"Tractor","durationHours":4}</c> the next, and an expense as <c>{"expenseType","amount"}</c> or
/// <c>{"item","quantity"}</c>; every reader (ledger, task line, phone) reads <c>type</c> / <c>hoursUsed</c> and
/// <c>reason</c> / <c>totalAmount</c>, so the tractor and the money were lost.
///
/// <para><b>Rename only.</b> A drifted key is moved to its canonical name when the canonical key is not already there; the value is
/// not changed and nothing is invented (an absent key stays absent). The machine <c>type</c> is the one value that is rewritten: it is
/// lower-cased and mapped to the contract's words (tractor | blower | sprayer | drone | rotavator | tiller | harvester | other). When
/// the word is not one of those, <c>type</c> is "other" and the word he used is kept in <c>implement</c> (or stays in
/// <c>sourceText</c> when <c>implement</c> already holds something).</para>
/// </summary>
internal static class RowKeyCanonicalGuard
{
    private static readonly (string Drifted, string Canonical)[] MachineryKeys =
    [
        ("machineType", "type"), ("equipment", "type"), ("machine", "type"), ("machineryType", "type"), ("equipmentType", "type"),
        ("durationHours", "hoursUsed"), ("hours", "hoursUsed"), ("hoursRun", "hoursUsed"),
        ("fuelLitres", "fuelQuantity"), ("fuelLiters", "fuelQuantity"), ("fuelUsed", "fuelQuantity"),
        ("rent", "rentalCost"), ("rentalAmount", "rentalCost"),
    ];

    private static readonly (string Drifted, string Canonical)[] ExpenseKeys =
    [
        ("expenseType", "reason"), ("item", "reason"), ("expense", "reason"), ("purpose", "reason"),
        ("amount", "totalAmount"), ("cost", "totalAmount"), ("total", "totalAmount"),
    ];

    private static readonly (string Drifted, string Canonical)[] LabourKeys =
    [
        ("perPersonWage", "wagePerPerson"), ("wagePerHead", "wagePerPerson"), ("wageEach", "wagePerPerson"),
        ("dailyWagePerPerson", "wagePerPerson"),
    ];

    // The contract's machine words, each with the spellings a model or a farmer uses. Longest first where one word holds another.
    private static readonly (string Type, string[] Words)[] MachineTypes =
    [
        ("sprayer", ["hand pump", "handpump", "spray pump", "knapsack", "backpack", "sprayer", "हातपंप", "हात पंप", "फवारणी पंप", "पाठीवरचा पंप", "पाठीवरच्या पंप", "स्प्रेअर"]),
        ("rotavator", ["rotavator", "rotovator", "rotary tiller", "रोटाव्हेटर", "रोटावेटर", "रोटर"]),
        ("tiller", ["power tiller", "tiller", "पॉवर टिलर", "टिलर"]),
        ("harvester", ["harvester", "हार्वेस्टर"]),
        ("tractor", ["tractor", "ट्रॅक्टर", "ट्रक्टर", "ट्रेक्टर"]),
        ("blower", ["blower", "ब्लोअर", "ब्लोवर", "बलोवेर", "ब्लोर"]),
        ("drone", ["drone", "ड्रोन"]),
    ];

    private static readonly HashSet<string> CanonicalTypes = new(StringComparer.Ordinal)
    {
        "tractor", "blower", "sprayer", "drone", "rotavator", "tiller", "harvester", "other",
    };

    private static readonly string[] HandPumpWords =
        ["hand pump", "handpump", "knapsack", "backpack", "हातपंप", "हात पंप", "पाठीवरचा पंप", "पाठीवरच्या पंप"];

    public static void Apply(JsonObject root)
    {
        foreach (var row in Rows(root, "machinery"))
        {
            Rename(row, MachineryKeys);
            CanonicalMachineType(row);
            LowerCase(row, "ownership");
        }

        foreach (var row in Rows(root, "activityExpenses"))
        {
            Rename(row, ExpenseKeys);
        }

        foreach (var row in Rows(root, "labour"))
        {
            Rename(row, LabourKeys);
        }
    }

    /// <summary>The contract's machine word for what the model wrote, or null when it is none of them. Exposed for the tests.</summary>
    internal static string? MachineTypeOf(string said)
    {
        var text = said.Trim().ToLowerInvariant();
        if (CanonicalTypes.Contains(text) && text != "other")
        {
            return text;
        }

        foreach (var (type, words) in MachineTypes)
        {
            if (words.Any(word => text.Contains(word, StringComparison.Ordinal)))
            {
                return type;
            }
        }

        return null;
    }

    private static void CanonicalMachineType(JsonObject row)
    {
        var said = Text(row["type"]);
        if (said.Length == 0)
        {
            // A type that is not a string (or an empty one) names no machine: the key goes, the row and his words stay.
            if (row.ContainsKey("type"))
            {
                row.Remove("type");
            }

            return;
        }

        var lower = said.ToLowerInvariant();
        if (lower is "other" or "unknown")
        {
            row["type"] = "other";
            return;
        }

        var type = MachineTypeOf(said);
        if (type is null)
        {
            row["type"] = "other";
            if (Text(row["implement"]).Length == 0)
            {
                row["implement"] = said;
            }

            return;
        }

        row["type"] = type;

        // "Hand pump" as the machine: the contract's type is sprayer, and the kind of sprayer he said is kept beside it.
        if (type == "sprayer" && Text(row["implement"]).Length == 0 &&
            HandPumpWords.Any(word => lower.Contains(word, StringComparison.Ordinal)))
        {
            row["implement"] = "hand pump";
        }
    }

    private static void Rename(JsonObject row, (string Drifted, string Canonical)[] map)
    {
        foreach (var (drifted, canonical) in map)
        {
            if (!row.ContainsKey(drifted))
            {
                continue;
            }

            var value = row[drifted];
            row.Remove(drifted);

            // The canonical key wins when both are there; a null or empty drifted value carries nothing to move.
            if (value is null || row[canonical] is not null || value is JsonValue v && v.TryGetValue<string>(out var s) && s.Trim().Length == 0)
            {
                continue;
            }

            row[canonical] = value;
        }
    }

    private static void LowerCase(JsonObject row, string key)
    {
        var text = Text(row[key]);
        if (text.Length > 0)
        {
            row[key] = text.ToLowerInvariant();
        }
    }

    private static IEnumerable<JsonObject> Rows(JsonObject root, string bucket) =>
        root[bucket] is JsonArray rows ? rows.OfType<JsonObject>().ToList() : [];

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
