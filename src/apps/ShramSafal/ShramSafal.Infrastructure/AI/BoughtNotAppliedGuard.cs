using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1, rounds 12 and 13; the 1,549-log test, VERDICT
/// failure 1) - buying, bringing, sending, a bill, a recommendation or advice is NOT an application. On Gemini 3.5 Flash-Lite
/// "सर तुमचं युरिया पाठवलं आहे, बिल 4200" (G-0078, G-0231), "तुमचा माल गाडीत टाकला, युरिया होतं, बिल ..." (G-0172) and
/// "दुकानातून इमिडाक्लोप्रिड आणलं" (G-0282) each came back with an <c>inputs</c> row, which the app shows and stores as that
/// product applied to the crop.
///
/// <para><b>The rule of evidence (CTO ruling, round 13).</b> This guard removes something the model read out of his words, so
/// it acts only on CLEAR evidence. When a sentence can be read both ways the row is KEPT: a wrongly kept row is the lesser
/// harm, and a real application or real work done must never be removed.</para>
///
/// <para><b>The check.</b> An <c>inputs</c> row is removed when his words for it hold a buying / delivery / bill / advice word
/// and nothing in those words, or in the sentence they came from, says anything was applied. A row whose own words hold no
/// such word is removed only when its sentence does AND nothing in the whole recording says anything was applied (the dealer's
/// call: "... युरिया होतं, बिल ..."). A <c>cropActivities</c> row is removed only when the ONE thing its words say was done
/// is the recommendation itself ("... फवारण्याची शिफारस केली आहे"): any other finished work verb in it ("सल्ल्याने छाटणी
/// केली") keeps the row, and "सल्लागार" is a person, not advice (review round 12, U1).</para>
///
/// <para><b>What counts as applied (review round 12, U2).</b> A finished or a joining form of an application verb ("टाकलं",
/// "टाकून घेतलं", "पसरवलं", "फवारलं"), or a spray noun that was done or taken ("फवारणी केली", "फवारणी घेतली"). "दिलं" and
/// "भरलं" mean "applied" and also "paid": they count unless money stands right before them ("अठराशे रुपये दिले", "बिल
/// दिलं"); "द्राक्षाला दिला" counts whatever money was spoken of earlier in the same breath. "गाडीत टाकला" is loading. A
/// negated clause ("मी आत्ता काही फवारलेलं नाही") applies nothing.</para>
///
/// <para><b>Nothing he said is lost.</b> Money he said on the removed row (<c>cost</c> / <c>totalCost</c>, never the per-unit <c>price</c>; only
/// a number the said-amount guard left there) becomes an <c>activityExpenses</c> line with that amount and his words, marked
/// <see cref="FromRemovedRowKey"/>, unless an expense of the answer already holds that amount (review round 12, U4).
/// Otherwise the row's words are kept as an observation in his own words, with the same mark, unless an observation or an
/// expense already carries them. With no transcript, or a row with no words of its own, nothing is checked or removed.</para>
///
/// <para>Known limits (re-review of round 13, accepted): the applied verbs are a list, so an application said with a verb
/// that is not on it, beside a buy word, still leaves <c>inputs</c> (its words and its said cost are kept). And "told to
/// put it" with no finished verb ("साहेबांनी युरिया टाकायला सांगितलं") is read as advice, not as work he then did.</para>
/// </summary>
internal static partial class BoughtNotAppliedGuard
{
    /// <summary>The mark on an observation or expense written from a removed row: the bucket the row stood in.</summary>
    public const string FromRemovedRowKey = "fromRowNotApplied";

    // "पोहोचलो" (I arrived) is NOT here (U2): only the sending forms are a delivery.
    private static readonly string[] BuyStems =
    [
        "आणल", "पाठवल", "खरेदी", "विकत", "मागवल", "पोहोचव", "पोचवल", "उधारी", "दुकानातून", "दुकानातनं",
        "bought", "purchased", "delivered", "dispatched", "invoice",
    ];

    // Whole words: "बिलकुल" is not a bill.
    private static readonly HashSet<string> BillWords = new(StringComparer.Ordinal)
    {
        "बिल", "बिलं", "बिले", "बिलाचे", "बिलाचं", "बिलात", "पावती", "bill",
    };

    // The advice itself, as a noun. NOT "सल्लागार" (the consultant), and not "सल्ल्याने" / "शिफारशीनुसार" (on advice: the
    // work in that sentence was done).
    private static readonly HashSet<string> AdviceNouns = new(StringComparer.Ordinal)
    {
        "शिफारस", "शिफारसी", "सल्ला", "recommendation", "advice",
    };

    private static readonly string[] AdviceVerbStems = ["recommended", "advised"];

    // What may follow the advice noun when the advice is the thing that happened: "शिफारस केली", "सल्ला दिला", "शिफारस आहे".
    private static readonly string[] AdviceGivenStems = ["केल", "दिल", "मिळाल", "आहे", "होत", "आल"];

    private static readonly string[] ToldStems = ["सांगितल", "सुचवल"];

    private static readonly HashSet<string> VehicleWords = new(StringComparer.Ordinal)
    {
        "गाडीत", "गाडीमध्ये", "ट्रॉलीत", "ट्रॉलीमध्ये", "टेम्पोत", "टेम्पोमध्ये", "ट्रकात", "ट्रकमध्ये", "पिकअपमध्ये",
    };

    // Finished forms ("टाकलं") and joining forms ("टाकून घेतलं", "पसरवून दिलं"): each says the product went on the crop.
    private static readonly string[] ApplyStems =
    [
        "फवारल", "फवारून", "टाकल", "टाकून", "मारल", "मारून", "सोडल", "सोडून", "घातल", "घालून", "वापरल", "वापरून", "शिंपडल",
        "शिंपडून", "ओतल", "ओतून", "मिसळल", "मिसळून", "पसरल", "पसरव", "पसरून", "फेकल", "फेकून", "लावल", "लावून", "पेरल",
        "शिंपल", "sprayed", "applied", "spread",
    ];

    // "दिलं" (gave to the crop, or paid) and "भरलं" (filled, or paid the bill).
    private static readonly string[] GiveStems = ["दिल", "भरल"];

    private static readonly HashSet<string> SprayNouns = new(StringComparer.Ordinal)
    {
        "फवारणी", "स्प्रे", "spray", "ड्रेंचिंग", "आळवणी", "drenching", "फर्टिगेशन", "धुरळणी",
    };

    private static readonly string[] DidStems = ["केल", "झाल", "उरकल", "घेतल", "मारल", "दिल", "पूर्ण", "करून", "घेऊन"];

    private static readonly HashSet<string> NotWords = new(StringComparer.Ordinal)
    {
        "नाही", "नाहीत", "नाहीये", "नाय", "नव्हतं", "नव्हते", "नव्हता", "नव्हती", "नको", "not", "no", "didn't", "never",
    };

    // A TOTAL he paid. NOT "price" (re-review of round 13, V3): a price is per unit ("बाराशे रुपये पोतं, दोन पोती") and is
    // never written as a total; it stays in his words, which are kept as the observation.
    private static readonly string[] CostKeys = ["cost", "totalCost"];

    private static readonly string[] AmountKeys = ["totalAmount", "amountEach", "rate"];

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
    /// Is the ONE thing these words say was done the advice itself ("ट्रायकोडर्मा फवारण्याची शिफारस केली आहे")? True only when
    /// the advice noun stands with its own verb, and nothing else in the words says work was done or a product applied:
    /// "सल्ल्याने छाटणी केली", "शिफारशीनुसार खुरपणी केली", "सल्लागाराच्या सांगण्यावरून छाटणी केली" are all work DONE.
    /// Used by the planned-task guard too: a recommended spray is still to do. Exposed for the tests.
    /// </summary>
    internal static bool IsAdviceAndNothingApplied(string words)
    {
        var tokens = Tokens(words);
        var rest = new List<string>(tokens.Count);
        var advice = false;
        for (var i = 0; i < tokens.Count; i++)
        {
            if (StartsWithAny(tokens[i], AdviceVerbStems))
            {
                advice = true;
                continue;
            }

            if (AdviceNouns.Contains(tokens[i]) && (i + 1 == tokens.Count || StartsWithAny(tokens[i + 1], AdviceGivenStems)))
            {
                advice = true;
                i++; // the advice and its own verb are read out together: "शिफारस केली" is not "work he did"
                continue;
            }

            rest.Add(tokens[i]);
        }

        if (!advice)
        {
            return false;
        }

        var others = string.Join(' ', rest);
        return !SaysApplied(others) && !FutureTenseActivityGuard.SaysWorkDone(others);
    }

    /// <summary>Do these words hold a buying, delivery, bill or advice word? Exposed for the tests.</summary>
    internal static bool SaysBoughtSentOrAdvised(string words)
    {
        var tokens = Tokens(words);
        for (var i = 0; i < tokens.Count; i++)
        {
            var token = tokens[i];
            if (StartsWithAny(token, BuyStems) || BillWords.Contains(token) || AdviceNouns.Contains(token)
                || StartsWithAny(token, AdviceVerbStems) || StartsWithAny(token, ToldStems) || IsLoadedOnAVehicle(tokens, i))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Do these words say something was applied (sprayed, put, spread, given to the crop)? Read clause by clause; a clause
    /// also ends at "आणि" / "मग", because speech often comes with no commas. Wide on purpose: a "yes" keeps a row.
    /// Exposed for the tests.
    /// </summary>
    internal static bool SaysApplied(string words)
    {
        foreach (var clause in Clause().Split(words))
        {
            var tokens = Tokens(clause);
            if (tokens.Count == 0 || tokens.Any(NotWords.Contains) && !IsANumberCorrection(tokens))
            {
                continue;
            }

            for (var i = 0; i < tokens.Count; i++)
            {
                var token = tokens[i];
                if (StartsWithAny(token, ApplyStems) && !IsLoadedOnAVehicle(tokens, i))
                {
                    return true;
                }

                // "दिलं": applied, unless money stands right before it ("अठराशे रुपये दिले", "बिल दिलं", "पैसे भरले").
                if (StartsWithAny(token, GiveStems) && !(i > 0 && (IsMoneyWord(tokens[i - 1]) || SaidNumbers.ValueOf(tokens[i - 1]) is not null)))
                {
                    return true;
                }

                // "फवारणी केली", "spray केलं", "फवारणी पूर्ण झाली", "एम-45 ची फवारणी घेतली".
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
            if (!KeepTheMoneyHeSaid(root, row, own, bucket))
            {
                KeepAsObservation(root, own, bucket);
            }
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

    /// <summary>
    /// Review round 12, U4: "दुकानातून युरिया आणलं, बाराशे रुपये" came back as an input row with <c>cost</c> 1200; removing the
    /// row lost the twelve hundred. The amount on the row (already checked against what he said by the said-amount guard,
    /// which runs first) becomes ONE expense line: his product word as the reason, that amount, his words. Returns true when
    /// the money is on an expense line, written here or already there.
    /// </summary>
    private static bool KeepTheMoneyHeSaid(JsonObject root, JsonObject removed, string words, string bucket)
    {
        var amount = CostKeys.Select(k => Number(removed[k])).FirstOrDefault(n => n is > 0m);
        if (amount is null)
        {
            return false;
        }

        if (root["activityExpenses"] is not JsonArray expenses)
        {
            expenses = [];
            root["activityExpenses"] = expenses;
        }

        // Already on an expense line, as its total, its amount for each, or its rate: no second line for the same money.
        if (expenses.OfType<JsonObject>().Any(e => AmountKeys.Any(key => Number(e[key]) == amount)))
        {
            return true;
        }

        var reason = Text(removed["rawProductName"]) is { Length: > 0 } said ? said : Text(removed["productName"]);
        var expense = new JsonObject();
        if (reason.Length > 0)
        {
            expense["reason"] = reason;
        }

        expense["totalAmount"] = amount.Value;
        expense["sourceText"] = words;
        expense[FromRemovedRowKey] = bucket;
        expenses.Add(expense);
        return true;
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
        at > 0 && tokens[at].StartsWith("टाक", StringComparison.Ordinal) && VehicleWords.Contains(tokens[at - 1]);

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

    private static decimal? Number(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<decimal>(out var d) ? d
        : node is JsonValue v2 && v2.TryGetValue<double>(out var f) ? (decimal)f
        : null;

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;

    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}']+")]
    private static partial Regex TokenSplit();

    // A clause ends at a mark, and at a joining word (speech-to-text often gives no commas).
    [GeneratedRegex(@"[,;।!?\n]+|\.(?!\p{Nd})|\s+(?:आणि|अन्|मग|नंतर)\s+")]
    private static partial Regex Clause();
}
