using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, round 12; the 1,549-log test, VERDICT failure 5)
/// - a dose he said PER PUMP or PER TANK is never stored as a dose per litre (doctrine P8: said and assumed are kept apart).
/// On Gemini 3.5 Flash-Lite "ग्लायफोसेट प्रत्येक पंपाला शंभर वीस ml घातलं" came back as <c>dosePerLitre: 120</c> with
/// <c>doseBasis: "tank"</c> (G-0086, also G-0061, G-0128), and elsewhere under key names no reader knows
/// (<c>dosePerPump</c> G-0031, <c>dosePerTank</c> G-0199).
///
/// <para><b>What the saved content allows.</b> An input row's dose is <c>quantity</c> + <c>unit</c>, with the "per what" in
/// <c>basisQty</c> + <c>basisUnit</c> (the ledger reads exactly these four off the row; the phone copies a
/// <c>dosePerLitre</c> into <c>quantity</c> when quantity is empty). So a per-pump dose becomes <c>quantity</c> N,
/// <c>unit</c>, <c>basisQty</c> 1, <c>basisUnit</c> "pump" (or "tank"), and <c>doseBasis</c> "per_pump" / "per_tank". When
/// the row already carries another <c>quantity</c>, that one stays and the dose is kept under its own key
/// (<c>dosePerPump</c> / <c>dosePerTank</c>). In both cases <c>dosePerLitre</c> is removed: the number is nobody's dose per
/// litre.</para>
///
/// <para><b>When.</b> A drifted <c>dosePerPump</c> / <c>dosePerTank</c> key always. A <c>dosePerLitre</c> only when his own
/// words for the row say per pump or per tank ("पंपाला", "प्रत्येक पंपाला", "टाकीला", "एका टाकीत"), or the model's own
/// <c>doseBasis</c> says so, AND his words do not say per litre ("लिटरला", "प्रति लिटर", "per litre"). Nothing is computed:
/// no dose is ever divided by a tank size.</para>
/// </summary>
internal static partial class DoseBasisGuard
{
    private static readonly HashSet<string> PerPumpWords = new(StringComparer.Ordinal)
    {
        "पंपाला", "पंपास", "पंपामागे", "पंपामागं", "पंपात", "पंपामध्ये",
    };

    private static readonly HashSet<string> PerTankWords = new(StringComparer.Ordinal)
    {
        "टाकीला", "टाकीस", "टाकीमागे", "टाकीमागं", "टाकीत", "टाकीमध्ये", "टँकला", "टँकमध्ये", "टॅंकला", "ड्रमला", "ड्रममध्ये",
    };

    private static readonly HashSet<string> PerLitreWords = new(StringComparer.Ordinal)
    {
        "लिटरला", "लीटरला", "लिटरमागे", "लिटरमागं", "लीटरमागे", "लिटरास",
    };

    private static readonly HashSet<string> LitreWords = new(StringComparer.Ordinal)
    {
        "लिटर", "लीटर", "litre", "liter", "ltr", "l",
    };

    private static readonly HashSet<string> PerWords = new(StringComparer.Ordinal) { "प्रति", "per", "दर" };

    public static void Apply(JsonObject root)
    {
        if (root["inputs"] is not JsonArray inputs)
        {
            return;
        }

        foreach (var row in inputs.OfType<JsonObject>())
        {
            foreach (var (key, basis) in new[] { ("dosePerPump", "pump"), ("dosePerTank", "tank") })
            {
                if (Number(row[key]) is { } dose)
                {
                    row.Remove(key);
                    Keep(row, dose, basis);
                }
            }

            if (Number(row["dosePerLitre"]) is not { } perLitre)
            {
                continue;
            }

            var words = Text(row["sourceText"]);
            if (SaysPerLitre(words))
            {
                continue;
            }

            if ((BasisSaid(words) ?? BasisOfLabel(Text(row["doseBasis"]))) is { } said)
            {
                row.Remove("dosePerLitre");
                Keep(row, perLitre, said);
            }
        }
    }

    /// <summary>"pump" or "tank" when his words give the dose for one pump or one tank; null otherwise. Exposed for the tests.</summary>
    internal static string? BasisSaid(string words)
    {
        var tokens = Tokens(words);
        for (var i = 0; i < tokens.Count; i++)
        {
            if (PerPumpWords.Contains(tokens[i]) || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && tokens[i + 1].StartsWith("पंप", StringComparison.Ordinal)
                || tokens[i] == "per" && i + 1 < tokens.Count && tokens[i + 1] == "pump")
            {
                return "pump";
            }
        }

        for (var i = 0; i < tokens.Count; i++)
        {
            if (PerTankWords.Contains(tokens[i])
                || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && (tokens[i + 1].StartsWith("टाकी", StringComparison.Ordinal) || tokens[i + 1] is "tank" or "टँक" or "ड्रम" or "drum"))
            {
                return "tank";
            }
        }

        return null;
    }

    /// <summary>Do his words give the dose per litre? Exposed for the tests.</summary>
    internal static bool SaysPerLitre(string words)
    {
        if (words.Contains("/l", StringComparison.OrdinalIgnoreCase) || words.Contains("/ली", StringComparison.Ordinal) || words.Contains("/लि", StringComparison.Ordinal))
        {
            return true;
        }

        var tokens = Tokens(words);
        for (var i = 0; i < tokens.Count; i++)
        {
            if (PerLitreWords.Contains(tokens[i]) || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && LitreWords.Contains(tokens[i + 1]))
            {
                return true;
            }
        }

        return false;
    }

    private static string? BasisOfLabel(string label)
    {
        var lower = label.ToLowerInvariant();
        return lower.Contains("pump", StringComparison.Ordinal) ? "pump"
            : lower.Contains("tank", StringComparison.Ordinal) ? "tank"
            : null;
    }

    private static void Keep(JsonObject row, decimal dose, string basis)
    {
        var quantity = Number(row["quantity"]);
        if (quantity is null || quantity == dose)
        {
            row["quantity"] = dose;
            if (Text(row["unit"]).Length == 0 && Text(row["doseUnit"]) is { Length: > 0 } unit)
            {
                row["unit"] = unit;
            }

            row["basisQty"] = 1;
            row["basisUnit"] = basis;
        }
        else
        {
            // Another amount he said already stands in quantity: the dose keeps its own name, never the per-litre one.
            row[basis == "pump" ? "dosePerPump" : "dosePerTank"] = dose;
        }

        row["doseBasis"] = basis == "pump" ? "per_pump" : "per_tank";
    }

    private static List<string> Tokens(string words) =>
        string.IsNullOrWhiteSpace(words)
            ? []
            : TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToList();

    private static decimal? Number(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<decimal>(out var d) ? d
        : node is JsonValue v2 && v2.TryGetValue<double>(out var f) ? (decimal)f
        : null;

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;

    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex TokenSplit();
}
