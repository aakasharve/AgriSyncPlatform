using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.2; findings B1, C5, D1, D2) - one row contract for
/// machinery, expense and wage rows, on every provider. Live answers gave a machine as <c>{"equipment":"Tractor"}</c> one call and
/// <c>{"machineType":"Tractor","durationHours":4}</c> the next, and an expense as <c>{"expenseType","amount"}</c> or
/// <c>{"item","quantity"}</c>; every reader (ledger, task line, phone) reads <c>type</c> / <c>hoursUsed</c> and
/// <c>reason</c> / <c>totalAmount</c>, so the tractor and the money were lost.
///
/// <para><b>Rename only, and no said word is lost.</b> A drifted key is moved to its canonical name when the canonical key is not
/// already there. When BOTH are there with different values the canonical one stays and the other value is kept under
/// <c>alsoSaid</c> (review round 1, M5). Nothing is invented: an absent key stays absent.</para>
///
/// <para><b>A quantity is never money (review round 1, B2).</b> <c>amount</c> / <c>cost</c> / <c>total</c> become
/// <c>totalAmount</c> only when the row's <c>unit</c> is absent or a money word. With any other unit and no <c>quantity</c> of its
/// own ("डिझेल", 10, "लिटर") the number is that many litres: it goes to <c>quantity</c>, never to rupees.</para>
///
/// <para><b>The machine, in three keys (CTO ruling H4, 29 Nov).</b></para>
/// <list type="bullet">
/// <item><c>type</c> - only a word TODAY'S PHONE can show: tractor | tiller | harvester | drone | sprayer (the phone's
/// <c>MachineryTypeSchema</c>, less its own "unknown"). A blower on a tractor is tractor; a blower alone is sprayer; a rotavator is
/// tractor unless he named another machine. A machine that is none of these gets NO <c>type</c> (none is invented).</item>
/// <item><c>implement</c> - the exact machine word beside it: "blower", "rotavator", "hand pump", or his own word for an unknown
/// machine. An implement the model already gave is never overwritten.</item>
/// <item><c>machineKind</c> - the contract's word for the ledger: tractor | blower | sprayer | drone | rotavator | tiller |
/// harvester | other.</item>
/// </list>
/// <para>Whenever <c>type</c> is rewritten beyond its letter case, what the model wrote is kept in <c>typeSaid</c>.</para>
/// </summary>
internal static partial class RowKeyCanonicalGuard
{
    public const string AlsoSaidKey = "alsoSaid";
    public const string MachineKindKey = "machineKind";
    public const string TypeSaidKey = "typeSaid";

    /// <summary>The machine types today's phone knows how to show (its <c>MachineryTypeSchema</c> without "unknown").</summary>
    internal static readonly string[] PhoneMachineTypes = ["tractor", "tiller", "harvester", "drone", "sprayer"];

    private static readonly (string Drifted, string Canonical)[] MachineryKeys =
    [
        ("machineType", "type"), ("equipment", "type"), ("machine", "type"), ("machineryType", "type"), ("equipmentType", "type"),
        ("durationHours", "hoursUsed"), ("hours", "hoursUsed"), ("hoursRun", "hoursUsed"),
        ("fuelLitres", "fuelQuantity"), ("fuelLiters", "fuelQuantity"), ("fuelUsed", "fuelQuantity"),
        ("rent", "rentalCost"), ("rentalAmount", "rentalCost"),
    ];

    private static readonly (string Drifted, string Canonical)[] ExpenseReasonKeys =
    [
        ("expenseType", "reason"), ("item", "reason"), ("expense", "reason"), ("purpose", "reason"),
    ];

    private static readonly string[] ExpenseAmountKeys = ["amount", "cost", "total"];

    // Round 12 (the 1,549-log test: G-0075, G-0153, H-0084, H-0227): the water's source came back as "waterSource" six times;
    // the phone and the saved record read "source".
    private static readonly (string Drifted, string Canonical)[] IrrigationKeys =
    [
        ("waterSource", "source"), ("sourceOfWater", "source"),
    ];

    private static readonly (string Drifted, string Canonical)[] LabourKeys =
    [
        ("perPersonWage", "wagePerPerson"), ("wagePerHead", "wagePerPerson"), ("wageEach", "wagePerPerson"),
        ("dailyWagePerPerson", "wagePerPerson"),
    ];

    // The contract's machine words, each with the spellings a model or a farmer uses. A bare "पंप" is deliberately NOT here (CTO
    // ruling M7): with फवारणी / औषध it is a sprayer, with पाणी / मोटर it is the water motor, and only the sentence can tell. The
    // prompt asks the model to decide from the sentence; a bare "पंप" that reaches this guard as a type stays an unknown machine
    // with his word kept in implement.
    // Also read by MachineCostOnceGuard (R14 A3) to tell whether an expense's reason names the machine.
    internal static readonly (string Kind, string[] Words)[] MachineKinds =
    [
        ("tractor", ["tractor", "ट्रॅक्टर", "ट्रक्टर", "ट्रेक्टर"]),
        ("harvester", ["harvester", "हार्वेस्टर"]),
        ("rotavator", ["rotavator", "rotovator", "rotary tiller", "रोटाव्हेटर", "रोटावेटर", "रोटर"]),
        ("tiller", ["power tiller", "tiller", "पॉवर टिलर", "टिलर"]),
        ("drone", ["drone", "ड्रोन"]),
        ("sprayer", ["hand pump", "handpump", "spray pump", "knapsack", "backpack", "sprayer", "हातपंप", "हात पंप", "फवारणी पंप", "पाठीवरचा पंप", "पाठीवरच्या पंप", "स्प्रेअर"]),
        ("blower", ["blower", "ब्लोअर", "ब्लोवर", "बलोवेर", "ब्लोर"]),
    ];

    // From the tool that does the job to the machine that carries it.
    private static readonly string[] MostSpecificFirst = ["rotavator", "blower", "sprayer", "drone", "harvester", "tiller", "tractor"];

    private static readonly string[] HandPumpWords =
        ["hand pump", "handpump", "knapsack", "backpack", "हातपंप", "हात पंप", "पाठीवरचा पंप", "पाठीवरच्या पंप"];

    public static void Apply(JsonObject root)
    {
        foreach (var row in Rows(root, "machinery"))
        {
            Rename(row, MachineryKeys);
            CanonicalMachine(row);
            LowerCase(row, "ownership");
        }

        foreach (var row in Rows(root, "activityExpenses"))
        {
            Rename(row, ExpenseReasonKeys);
            CanonicalExpenseAmount(row);
        }

        foreach (var row in Rows(root, "labour"))
        {
            Rename(row, LabourKeys);
        }

        foreach (var row in Rows(root, "irrigation"))
        {
            Rename(row, IrrigationKeys);
        }
    }

    /// <summary>The contract's machine words found in what the model wrote, most important first. Exposed for the tests.</summary>
    internal static List<string> MachineKindsIn(string said)
    {
        var text = said.Trim().ToLowerInvariant();
        var found = new List<string>();
        foreach (var (kind, words) in MachineKinds)
        {
            // "rotary tiller" is a rotavator, not also a tiller.
            if (kind == "tiller" && found.Contains("rotavator") && !text.Contains("power tiller", StringComparison.Ordinal) && !text.Contains("टिलर", StringComparison.Ordinal))
            {
                continue;
            }

            if (words.Any(word => text.Contains(word, StringComparison.Ordinal)))
            {
                found.Add(kind);
            }
        }

        return found;
    }

    private static void CanonicalMachine(JsonObject row)
    {
        var said = Text(row["type"]);
        if (said.Length == 0)
        {
            // A type that is not a string (or an empty one) names no machine: the key goes, the row and his words stay.
            row.Remove("type");
            return;
        }

        var lower = said.ToLowerInvariant();
        if (lower is "other" or "unknown")
        {
            row.Remove("type");
            row[MachineKindKey] = "other";
            return;
        }

        // A second machine word the model wrote under a drifted key ({"type":"blower","equipment":"Tractor"}) is read with it.
        var besideIt = row[AlsoSaidKey] is JsonObject also
            ? string.Join(" ", MachineryKeys.Where(k => k.Canonical == "type").Select(k => Text(also[k.Drifted])).Where(t => t.Length > 0))
            : string.Empty;
        var kinds = MachineKindsIn(said + " " + besideIt);
        if (kinds.Count == 0)
        {
            // Not a machine this server knows: no type is invented; his word for it is kept.
            row.Remove("type");
            row[MachineKindKey] = "other";
            if (Text(row["implement"]).Length == 0)
            {
                row["implement"] = said;
            }
            else
            {
                row[TypeSaidKey] = said;
            }

            return;
        }

        // The machine that pulls or carries comes first: tractor, then the self-propelled ones, then what is mounted or carried.
        var kind = kinds[0] == "rotavator" && kinds.FirstOrDefault(PhoneMachineTypes.Contains) is { } carrier ? carrier : kinds[0];
        var type = kind switch
        {
            "blower" => "sprayer",   // a blower alone sprays: the phone shows it as a sprayer, and "blower" stays in implement
            "rotavator" => "tractor", // a rotavator runs on a tractor unless he named another machine (then that machine is first)
            _ => kind,
        };

        row["type"] = type;

        // The contract's word is the MOST SPECIFIC machine he said, wherever the model put it (live R13: type "tractor",
        // implement "blower" must give machineKind "blower").
        var named = kinds.Concat(MachineKindsIn(Text(row["implement"]))).ToList();
        row[MachineKindKey] = MostSpecificFirst.First(named.Contains);

        // Every other machine word he used goes beside it, never away: "Tractor with blower" keeps "blower".
        var beside = kinds.Where(k => k != type).ToList();
        if (type == "sprayer" && HandPumpWords.Any(word => lower.Contains(word, StringComparison.Ordinal)))
        {
            beside.Insert(0, "hand pump");
        }

        beside.Remove("sprayer");
        var implement = Text(row["implement"]);
        if (beside.Count > 0 && implement.Length == 0)
        {
            row["implement"] = string.Join(", ", beside.Distinct(StringComparer.Ordinal));
        }

        if (!string.Equals(lower, type, StringComparison.Ordinal))
        {
            row[TypeSaidKey] = said;
        }
    }

    private static void CanonicalExpenseAmount(JsonObject row)
    {
        // The unit speaks for the bare number only when the row has no quantity of its own.
        var hasQuantity = row["quantity"] is not null;
        var unit = Text(row["unit"]);
        var words = Text(row["sourceText"]) + " " + Text(row["notes"]);

        foreach (var key in ExpenseAmountKeys.Append("totalAmount").ToList())
        {
            if (!row.ContainsKey(key))
            {
                continue;
            }

            var value = row[key];
            if (key != "totalAmount")
            {
                row.Remove(key);
            }

            if (IsEmpty(value))
            {
                continue;
            }

            // Not money when the row's unit is not a money word; or, with no unit on the row, when his own words give this
            // very number a measure ("डिझेल दहा लिटर लागलं": 10 is litres, review round 2, N6).
            string? measure = null;
            var notMoney = !hasQuantity
                           && (unit.Length > 0
                               ? !MoneyUnit().IsMatch(unit)
                               : (measure = MeasureSaidFor(value!, words)) is not null);
            if (!notMoney)
            {
                if (key != "totalAmount")
                {
                    Put(row, "totalAmount", key, value!);
                }

                continue;
            }

            row.Remove(key);
            Put(row, "quantity", key, value!);
            if (measure is not null && unit.Length == 0)
            {
                row["unit"] = measure;
            }
        }
    }

    private static readonly string[] MeasureWords =
        ["लिटर", "लीटर", "किलो", "ग्रॅम", "ग्राम", "मिली", "क्विंटल", "टन", "पोती", "पोते", "पोत्या", "बॅग", "क्रेट", "litre", "liter", "ltr", "kg", "ml", "bag"];

    private static readonly string[] MoneyWords = ["रुपय", "रुपए", "रु", "₹", "rs", "rupee"];

    /// <summary>
    /// The measure word he said right after this number ("दहा लिटर"), or null when the number is not in his words with one, or
    /// is ALSO said as money somewhere ("दहा रुपये").
    /// </summary>
    private static string? MeasureSaidFor(JsonNode value, string words)
    {
        if (value is not JsonValue v || !(v.TryGetValue<decimal>(out var number) || v.TryGetValue<double>(out var d) && (number = (decimal)d) == number))
        {
            return null;
        }

        var tokens = SaidNumbers.Tokens(words);
        string? measure = null;
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            if (SaidNumbers.ValueOf(tokens[i]) != number)
            {
                continue;
            }

            var next = tokens[i + 1];
            if (MoneyWords.Any(w => next.StartsWith(w, StringComparison.Ordinal)))
            {
                return null;
            }

            if (MeasureWords.Any(w => next.StartsWith(w, StringComparison.Ordinal)))
            {
                measure ??= next;
            }
        }

        return measure;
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
            if (!IsEmpty(value))
            {
                Put(row, canonical, drifted, value!);
            }
        }
    }

    /// <summary>Writes <paramref name="value"/> to <paramref name="canonical"/>; when that key already holds another value, keeps this one under <c>alsoSaid</c>.</summary>
    private static void Put(JsonObject row, string canonical, string from, JsonNode value)
    {
        var detached = value.DeepClone();
        if (row[canonical] is not { } existing)
        {
            row[canonical] = detached;
            return;
        }

        if (JsonNode.DeepEquals(existing, detached))
        {
            return;
        }

        if (row[AlsoSaidKey] is not JsonObject also)
        {
            also = [];
            row[AlsoSaidKey] = also;
        }

        also[from] = detached;
    }

    private static bool IsEmpty(JsonNode? value) =>
        value is null || value is JsonValue v && v.TryGetValue<string>(out var s) && s.Trim().Length == 0;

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

    [GeneratedRegex(@"^(?:₹|rs\.?|inr|rupees?|रुपये|रुपया|रु\.?|रुपए)$", RegexOptions.IgnoreCase)]
    private static partial Regex MoneyUnit();
}
