using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, round 12; the 1,549-log test, VERDICT failure 1)
/// - buying, bringing, sending, a bill, a recommendation or advice is NOT an application. On Gemini 3.5 Flash-Lite
/// "सर तुमचं युरिया पाठवलं आहे, बिल 4200" (G-0078, G-0231), "तुमचा माल गाडीत टाकला, युरिया होतं, बिल ..." (G-0172) and
/// "दुकानातून इमिडाक्लोप्रिड आणलं" (G-0282) each came back with an <c>inputs</c> row, which the app shows and stores as that
/// product applied to the crop.
///
/// <para><b>The check.</b> An <c>inputs</c> row is removed when his words for it hold a buying / delivery / bill / advice word
/// and no application verb ("फवारलं", "टाकलं", "मारलं", "सोडलं", "घातलं", "वापरलं", "दिलं" ...) stands in those words or in
/// the sentence they came from. A row whose own words hold no such word is removed only when its sentence does AND nothing
/// in the whole recording says anything was applied (the dealer's call: "... युरिया होतं, बिल ..."). A
/// <c>cropActivities</c> row is removed only for advice ("... फवारण्याची शिफारस केली आहे"): "ट्रॅक्टर भाड्याने आणला,
/// रोटाव्हेटर, तीन तास" is real work.</para>
///
/// <para><b>What counts as applied.</b> "दिलं" and "भरलं" mean "applied" and also "paid": they count only in a clause with
/// no money word ("अठराशे रुपये दिले" is a payment). "गाडीत टाकला" is loading, not applying. A negated clause
/// ("मी आत्ता काही फवारलेलं नाही") applies nothing.</para>
///
/// <para><b>Nothing he said is lost.</b> The removed row's words are kept as an observation in his own words, marked
/// <see cref="FromRemovedRowKey"/>, unless an observation or an expense of the same answer already carries them. With no
/// transcript, or a row with no words of its own, nothing is checked and nothing is removed.</para>
/// </summary>
internal static partial class BoughtNotAppliedGuard
{
    /// <summary>The mark on an observation written from a removed row: the bucket the row stood in.</summary>
    public const string FromRemovedRowKey = "fromRowNotApplied";

    private static readonly string[] BuyStems =
    [
        "आणल", "पाठवल", "खरेदी", "विकत", "मागवल", "पोहोचल", "पोहोचव", "पोचवल", "पोचल", "उधारी", "दुकानातून", "दुकानातनं",
        "bought", "purchased", "delivered", "dispatched", "invoice",
    ];

    // Whole words: "बिलकुल" is not a bill.
    private static readonly HashSet<string> BillWords = new(StringComparer.Ordinal)
    {
        "बिल", "बिलं", "बिले", "बिलाचे", "बिलाचं", "बिलात", "पावती", "bill",
    };

    private static readonly string[] StrictAdviceStems = ["शिफारस", "सल्ला", "सल्ल्या", "recommend", "advis"];

    private static readonly string[] ToldStems = ["सांगितल", "सुचवल"];

    private static readonly HashSet<string> VehicleWords = new(StringComparer.Ordinal)
    {
        "गाडीत", "गाडीमध्ये", "ट्रॉलीत", "ट्रॉलीमध्ये", "टेम्पोत", "टेम्पोमध्ये", "ट्रकात", "ट्रकमध्ये", "पिकअपमध्ये",
    };

    private static readonly string[] ApplyStems =
    [
        "फवारल", "फवारून", "टाकल", "मारल", "सोडल", "घातल", "वापरल", "शिंपडल", "ओतल", "मिसळल", "पसरल", "फेकल", "लावल",
        "sprayed", "applied",
    ];

    // "दिलं" (gave to the crop, or paid) and "भरलं" (filled, or paid the bill): applied only where no money is spoken of.
    private static readonly string[] GiveStems = ["दिल", "भरल"];

    private static readonly HashSet<string> SprayNouns = new(StringComparer.Ordinal)
    {
        "फवारणी", "स्प्रे", "spray", "ड्रेंचिंग", "आळवणी", "drenching",
    };

    private static readonly string[] DidStems = ["केल", "झाल", "उरकल"];

    private static readonly HashSet<string> NotWords = new(StringComparer.Ordinal)
    {
        "नाही", "नाहीत", "नाहीये", "नाय", "नव्हतं", "नव्हते", "नव्हता", "नव्हती", "नको", "not", "no", "didn't", "never",
    };

    public static void Apply(JsonObject root)
    {
        var transcript = Text(root["fullTranscript"]);
        if (transcript.Length == 0)
        {
            return;
        }

        RemoveFrom(root, "inputs", transcript, adviceOnly: false);
        RemoveFrom(root, "cropActivities", transcript, adviceOnly: true);
    }

    /// <summary>
    /// Do these words speak of advice (a recommendation, a consultant's word) and of nothing being applied? Used by the
    /// planned-task guard too: a recommended spray is something still to do, never "work he said was done".
    /// Exposed for the tests.
    /// </summary>
    internal static bool IsAdviceAndNothingApplied(string words) =>
        Tokens(words).Any(t => StartsWithAny(t, StrictAdviceStems)) && !SaysApplied(words);

    /// <summary>Do these words hold a buying, delivery, bill or advice word? Exposed for the tests.</summary>
    internal static bool SaysBoughtSentOrAdvised(string words)
    {
        var tokens = Tokens(words);
        for (var i = 0; i < tokens.Count; i++)
        {
            var token = tokens[i];
            if (StartsWithAny(token, BuyStems) || BillWords.Contains(token) || StartsWithAny(token, StrictAdviceStems)
                || StartsWithAny(token, ToldStems) || IsLoadedOnAVehicle(tokens, i))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>Do these words say something was applied (sprayed, put, given to the crop)? Read clause by clause. Exposed for the tests.</summary>
    internal static bool SaysApplied(string words)
    {
        foreach (var clause in Clause().Split(words))
        {
            var tokens = Tokens(clause);
            if (tokens.Count == 0 || tokens.Any(NotWords.Contains) && !IsANumberCorrection(tokens))
            {
                continue;
            }

            var money = tokens.Any(IsMoneyWord);
            for (var i = 0; i < tokens.Count; i++)
            {
                var token = tokens[i];
                if (StartsWithAny(token, ApplyStems) && !IsLoadedOnAVehicle(tokens, i))
                {
                    return true;
                }

                if (!money && StartsWithAny(token, GiveStems))
                {
                    return true;
                }

                // "फवारणी केली", "spray केलं", "फवारणी पूर्ण झाली".
                if (SprayNouns.Contains(token) && tokens.Skip(i + 1).Take(2).Any(t => StartsWithAny(t, DidStems)))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static void RemoveFrom(JsonObject root, string bucket, string transcript, bool adviceOnly)
    {
        if (root[bucket] is not JsonArray rows)
        {
            return;
        }

        for (var i = rows.Count - 1; i >= 0; i--)
        {
            if (rows[i] is not JsonObject row)
            {
                continue;
            }

            var own = Text(row["sourceText"]);
            if (own.Length == 0 || !IsNotAnApplication(own, transcript, adviceOnly))
            {
                continue;
            }

            rows.RemoveAt(i);
            KeepAsObservation(root, own, bucket);
        }
    }

    /// <summary>The whole rule on one row's words. Exposed for the tests.</summary>
    internal static bool IsNotAnApplication(string own, string transcript, bool adviceOnly)
    {
        if (adviceOnly)
        {
            return IsAdviceAndNothingApplied(own);
        }

        if (SaysApplied(own))
        {
            return false;
        }

        var sentence = DoneWorkPlannedTaskGuard.SentenceOf(own, transcript);
        if (SaysBoughtSentOrAdvised(own))
        {
            return !SaysApplied(sentence);
        }

        // His words for the row name no purchase themselves ("युरिया होतं"): only when the sentence does, and the whole
        // recording applies nothing.
        return SaysBoughtSentOrAdvised(sentence) && !SaysApplied(sentence) && !SaysApplied(transcript);
    }

    private static void KeepAsObservation(JsonObject root, string words, string bucket)
    {
        var plain = Plain(words);
        bool Holds(JsonObject row, params string[] keys) =>
            keys.Select(k => Plain(Text(row[k]))).Any(t => t.Length > 0 && (t.Contains(plain, StringComparison.Ordinal) || plain.Contains(t, StringComparison.Ordinal) && t.Length * 2 >= plain.Length));

        if (root["observations"] is JsonArray notes && notes.OfType<JsonObject>().Any(n => Holds(n, "sourceText", "textRaw"))
            || root["activityExpenses"] is JsonArray expenses && expenses.OfType<JsonObject>().Any(e => Holds(e, "sourceText")))
        {
            return;
        }

        if (root["observations"] is not JsonArray observations)
        {
            observations = [];
            root["observations"] = observations;
        }

        observations.Add(new JsonObject
        {
            ["noteType"] = "observation",
            ["textRaw"] = words,
            ["textCleaned"] = words,
            ["severity"] = "normal",
            ["sourceText"] = words,
            [FromRemovedRowKey] = bucket,
        });
    }

    private static bool IsLoadedOnAVehicle(List<string> tokens, int at) =>
        at > 0 && tokens[at].StartsWith("टाकल", StringComparison.Ordinal) && VehicleWords.Contains(tokens[at - 1]);

    // "चोवीस नाय पंचवीस किलो टाकलं": a "not" between two numbers corrects the number, it does not deny the work.
    private static bool IsANumberCorrection(List<string> tokens)
    {
        for (var i = 0; i < tokens.Count; i++)
        {
            if (NotWords.Contains(tokens[i])
                && !(i > 0 && i + 1 < tokens.Count && SaidNumbers.ValueOf(tokens[i - 1]) is not null && SaidNumbers.ValueOf(tokens[i + 1]) is not null))
            {
                return false;
            }
        }

        return true;
    }

    private static bool IsMoneyWord(string token) =>
        token.StartsWith("रुपय", StringComparison.Ordinal) || token.StartsWith("पैस", StringComparison.Ordinal)
        || BillWords.Contains(token) || token is "रुपए" or "रु" or "rs" or "rupees" or "उधारी" or "जमा";

    private static bool StartsWithAny(string token, string[] stems) =>
        stems.Any(stem => token.StartsWith(stem, StringComparison.Ordinal));

    private static List<string> Tokens(string words) =>
        string.IsNullOrWhiteSpace(words)
            ? []
            : TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToList();

    private static string Plain(string text)
    {
        var builder = new StringBuilder(text.Length);
        foreach (var token in Tokens(text))
        {
            if (builder.Length > 0)
            {
                builder.Append(' ');
            }

            builder.Append(token);
        }

        return builder.ToString();
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;

    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}']+")]
    private static partial Regex TokenSplit();

    [GeneratedRegex(@"[,;।!?\n]+|\.(?!\p{Nd})")]
    private static partial Regex Clause();
}
