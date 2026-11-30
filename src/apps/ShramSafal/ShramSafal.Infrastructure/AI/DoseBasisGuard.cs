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
///
/// <para><b>Round 13 (review U6): a real per-litre dose must never become per-tank.</b> "Per litre" is looked for in the
/// row's words AND in the transcript sentence they came from (a row often quotes only a fragment), and it knows "प्रति
/// लिटरप्रमाणे", "लिटरसाठी", "लिटर प्रमाणे". A plain "in the tank / in the pump" ("टाकीत", "पंपात") counts as per-tank only
/// when no litre word stands in the same clause: "दोनशे लिटरच्या टाकीत बाविस्टीन एक ग्रॅम प्रति लिटरप्रमाणे टाकलं" is one
/// gram per litre. When in doubt the row is left as the model wrote it.</para>
/// <para>Known limit (re-review of round 13, accepted): with a litre word beside "टाकीत" the row is left alone, so a wrong
/// <c>dosePerLitre</c> the model wrote there ("दोनशे लिटरच्या टाकीत शंभर ग्रॅम" as 100 per litre) stays.</para>
/// </summary>
internal static partial class DoseBasisGuard
{
    private static readonly HashSet<string> PerPumpWords = new(StringComparer.Ordinal)
    {
        "पंपाला", "पंपास", "पंपामागे", "पंपामागं",
    };

    // "In the pump / in the tank": a per-pump or per-tank dose only when no litre word stands in the same clause.
    private static readonly HashSet<string> InThePumpWords = new(StringComparer.Ordinal) { "पंपात", "पंपामध्ये" };

    private static readonly HashSet<string> InTheTankWords = new(StringComparer.Ordinal)
    {
        "टाकीत", "टाकीमध्ये", "टँकमध्ये", "टॅंकमध्ये", "ड्रममध्ये", "ड्रमात",
    };

    private static readonly string[] LitreStems = ["लिटर", "लीटर", "litre", "liter", "ltr"];

    private static readonly string[] PerLitreEndings = ["ला", "स", "मागे", "मागं", "साठी", "प्रमाणे"];

    private static readonly HashSet<string> PerTankWords = new(StringComparer.Ordinal)
    {
        "टाकीला", "टाकीस", "टाकीमागे", "टाकीमागं", "टँकला", "टॅंकला", "ड्रमला",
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

        var transcript = Text(root["fullTranscript"]);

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

            // Per litre said in his words for the row, or anywhere in the sentence they came from: the dose stays as it is.
            var words = Text(row["sourceText"]);
            if (SaysPerLitre(words) || transcript.Length > 0 && SaysPerLitre(DoneWorkPlannedTaskGuard.SentenceOf(words, transcript)))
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
        var clauses = ClauseSplit().Split(words).Select(Tokens).Where(t => t.Count > 0).ToList();
        foreach (var tokens in clauses)
        {
            var litreNear = tokens.Any(IsALitreWord);
            for (var i = 0; i < tokens.Count; i++)
            {
                if (PerPumpWords.Contains(tokens[i]) || InThePumpWords.Contains(tokens[i]) && !litreNear
                    || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && (tokens[i + 1].StartsWith("पंप", StringComparison.Ordinal) || tokens[i + 1] == "pump"))
                {
                    return "pump";
                }
            }
        }

        foreach (var tokens in clauses)
        {
            var litreNear = tokens.Any(IsALitreWord);
            for (var i = 0; i < tokens.Count; i++)
            {
                if (PerTankWords.Contains(tokens[i]) || InTheTankWords.Contains(tokens[i]) && !litreNear
                    || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && (tokens[i + 1].StartsWith("टाकी", StringComparison.Ordinal) || tokens[i + 1] is "tank" or "टँक" or "ड्रम" or "drum"))
                {
                    return "tank";
                }
            }
        }

        return null;
    }

    private static bool IsALitreWord(string token) =>
        token == "l" || LitreStems.Any(stem => token.StartsWith(stem, StringComparison.Ordinal));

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
            if (PerLitreWords.Contains(tokens[i]) || PerWords.Contains(tokens[i]) && i + 1 < tokens.Count && (LitreWords.Contains(tokens[i + 1]) || IsALitreWord(tokens[i + 1])))
            {
                return true;
            }

            // "लिटरला", "लिटरमागे", "लिटरसाठी", "लिटरप्रमाणे" as one word, and "लिटर प्रमाणे" as two.
            if (LitreStems.Any(stem => tokens[i].StartsWith(stem, StringComparison.Ordinal) && tokens[i].Length > stem.Length
                    && PerLitreEndings.Any(ending => tokens[i].AsSpan(stem.Length).SequenceEqual(ending)))
                || IsALitreWord(tokens[i]) && i + 1 < tokens.Count && tokens[i + 1] is "प्रमाणे" or "मागे" or "मागं" or "साठी")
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

    [GeneratedRegex(@"[,;।!?\n]+|\.(?!\p{Nd})")]
    private static partial Regex ClauseSplit();
}
