using System.Globalization;
using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.5; findings B7, C6, D2; doctrine P4, P7) - a number
/// on the record is a number the farmer said. Live answers: "तीन गडी होते, प्रत्येकी चारशे रुपये दिले" came back as an expense of
/// <c>1200</c> with the note "(३ गडी x ४०० रुपये)" and no wage on the labour row; "दोन टाक्या मारल्या, एक टाकी चारशे लिटरची" came back
/// as <c>carrierVolume: 800</c>. Both are the model's own multiplication, stored as if he had said them.
///
/// <para><b>1. A wage said per person lives on the labour row.</b> An expense row whose own words carry a per-person word
/// ("प्रत्येकी", "एकाला", "माणशी") and exactly one said number, next to exactly one labour row, is the workers' wage: that said number
/// becomes the labour row's <c>wagePerPerson</c> (only when the row has none) and the expense row is removed, so the same wage is
/// not on the record twice. Nothing is multiplied anywhere.</para>
///
/// <para><b>2. A money amount or machine figure that was not said is removed.</b> The transcript's numbers are read by
/// <see cref="SaidNumbers"/> (digits in either script, and number words). A money key (or a machine's hours / fuel) whose value is
/// not among them is taken off the row and its name is written to the row's <c>unsaidRemoved</c> list, so a reader can tell "he
/// said none" from "the server refused one". The row, his words and every said value stay. With no transcript there is nothing to
/// check against and nothing is removed.</para>
///
/// <para><b>3. Tank size and tank count stay apart.</b> A spray's <c>carrierVolume</c> that was not said but is exactly
/// (said count) x (said size) is unfolded: <c>carrierVolume</c> becomes the size he said for one tank, <c>tankCount</c> the count,
/// and <c>carrierVolumeBasis</c> "perTank". A carrier volume that cannot be explained that way is left as it is (this guard only
/// undoes a multiplication it can prove).</para>
/// </summary>
internal static class SaidAmountGuard
{
    public const string RemovedKey = "unsaidRemoved";

    private static readonly (string Bucket, string[] Keys)[] CheckedKeys =
    [
        ("activityExpenses", ["totalAmount"]),
        ("labour", ["wagePerPerson", "totalCost", "totalWage", "wage"]),
        ("machinery", ["rentalCost", "fuelCost", "hoursUsed", "fuelQuantity"]),
        ("inputs", ["cost", "totalCost", "price", "unitPrice"]),
    ];

    private static readonly string[] PerPersonWords =
    [
        "प्रत्येकी", "प्रत्येकाला", "प्रत्येकास", "प्रत्येकीला", "एकाला", "एकीला", "माणशी", "दरडोई", "डोक्याला",
        "per person", "per head", "each",
    ];

    private static readonly string[] LitreWords = ["लिटर", "लीटर", "litre", "liter", "ltr"];

    public static void Apply(JsonObject root)
    {
        var transcript = Text(root["fullTranscript"]);
        if (transcript.Length == 0)
        {
            return;
        }

        var said = SaidNumbers.In(transcript);
        MoveWageSaidPerPerson(root, said);
        RemoveUnsaid(root, said);
        UnfoldTanks(root, said, transcript);
    }

    private static void MoveWageSaidPerPerson(JsonObject root, HashSet<decimal> said)
    {
        if (root["activityExpenses"] is not JsonArray expenses || root["labour"] is not JsonArray labour)
        {
            return;
        }

        var workers = labour.OfType<JsonObject>().ToList();
        if (workers.Count != 1)
        {
            // Two groups of workers: which one the wage belongs to is not this guard's to decide.
            return;
        }

        var row = workers[0];
        for (var i = expenses.Count - 1; i >= 0; i--)
        {
            if (expenses[i] is not JsonObject expense)
            {
                continue;
            }

            var words = Text(expense["sourceText"]);
            if (words.Length == 0 || !PerPersonWords.Any(w => words.Contains(w, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            // His own words for this row must carry exactly one amount: that is the wage for one person.
            var amounts = SaidNumbers.In(words).Where(n => n >= 10m).ToList();
            if (amounts.Count != 1)
            {
                continue;
            }

            var wage = amounts[0];
            // A wage already on the row counts only when he said that number; a multiplied one is replaced by the said one.
            var existing = Number(row["wagePerPerson"]);
            if (existing is null || !SaidNumbers.Holds(said, existing.Value))
            {
                row["wagePerPerson"] = wage;
                row["wageSourceText"] = words;
            }
            else if (existing != wage)
            {
                continue;
            }

            expenses.RemoveAt(i);
        }
    }

    private static void RemoveUnsaid(JsonObject root, HashSet<decimal> said)
    {
        foreach (var (bucket, keys) in CheckedKeys)
        {
            if (root[bucket] is not JsonArray rows)
            {
                continue;
            }

            foreach (var row in rows.OfType<JsonObject>())
            {
                foreach (var key in keys)
                {
                    if (!row.ContainsKey(key))
                    {
                        continue;
                    }

                    if (row[key] is null)
                    {
                        // A null is "not said" written the wrong way: the phone reads these as optional numbers, which reject null.
                        row.Remove(key);
                        continue;
                    }

                    if (Number(row[key]) is { } value && value != 0m && !SaidNumbers.Holds(said, value))
                    {
                        row.Remove(key);
                        NoteRemoved(row, key);
                    }
                }
            }
        }
    }

    private static void UnfoldTanks(JsonObject root, HashSet<decimal> said, string transcript)
    {
        if (root["inputs"] is not JsonArray inputs)
        {
            return;
        }

        foreach (var row in inputs.OfType<JsonObject>())
        {
            if (Number(row["carrierVolume"]) is not { } volume || volume <= 0m || SaidNumbers.Holds(said, volume) ||
                Number(row["tankCount"]) is not null)
            {
                continue;
            }

            if (TankSplit(said, volume, transcript) is not { } split)
            {
                continue;
            }

            row["carrierVolume"] = split.Size;
            row["tankCount"] = split.Count;
            row["carrierVolumeBasis"] = "perTank";
        }
    }

    /// <summary>
    /// The one way <paramref name="volume"/> is (a said whole count) x (a said size). Null when there is none, or more than one
    /// that the transcript's own litre word does not settle.
    /// </summary>
    internal static (decimal Count, decimal Size)? TankSplit(HashSet<decimal> said, decimal volume, string transcript)
    {
        var splits = new List<(decimal Count, decimal Size)>();
        foreach (var count in said)
        {
            if (count < 2m || count > 50m || count != decimal.Truncate(count))
            {
                continue;
            }

            var size = volume / count;
            if (size > count && said.Contains(size) && count * size == volume)
            {
                splits.Add((count, size));
            }
        }

        if (splits.Count == 1)
        {
            return splits[0];
        }

        // More than one reading: keep the one whose size he said right before a litre word.
        var beforeLitre = splits.Where(s => SaidBeforeLitre(transcript, s.Size)).ToList();
        return beforeLitre.Count == 1 ? beforeLitre[0] : null;
    }

    private static bool SaidBeforeLitre(string transcript, decimal size)
    {
        var tokens = SaidNumbers.Tokens(transcript);
        for (var i = 0; i + 1 < tokens.Count; i++)
        {
            if (SaidNumbers.ValueOf(tokens[i]) == size && LitreWords.Any(w => tokens[i + 1].StartsWith(w, StringComparison.Ordinal)))
            {
                return true;
            }
        }

        return false;
    }

    private static void NoteRemoved(JsonObject row, string key)
    {
        if (row[RemovedKey] is not JsonArray removed)
        {
            removed = [];
            row[RemovedKey] = removed;
        }

        removed.Add(key);
    }

    private static decimal? Number(JsonNode? node)
    {
        if (node is not JsonValue value)
        {
            return null;
        }

        if (value.TryGetValue<decimal>(out var m))
        {
            return m;
        }

        if (value.TryGetValue<double>(out var d))
        {
            return (decimal)d;
        }

        return value.TryGetValue<string>(out var s) &&
               decimal.TryParse(s.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
