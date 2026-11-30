using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: voice-flow-v2-2026-11-23 - a method, activity or detail the farmer did not say is not shown to him as said.
/// Real answer 2026-11-24: "नेहमीप्रमाणे पाणी दिलं" came back as irrigation method "Flood"; "05234 चं खत दिलं" as input method
/// "Soil"; "आज 10 जण आली होती" as labour activity "fertilizer_application". Each was the model's guess.
///
/// <para>The row's OWN <c>sourceText</c> must carry a word that supports the field, or the field is removed (the key is removed,
/// never set to null: the phone's schema reads these as optional strings). Labour: the activity stays only when the row's
/// words name a task. Irrigation / inputs: the method stays only when the row's words carry a word for that method. Everything
/// else on the row is untouched.</para>
///
/// <para><b>Round 12 (the 1,549-log test): the whole sentence counts.</b> "आज ठिबक माणिक चमनला अडीच तास आणि सुपर सोनाकाला
/// दीड तास दिलं" came back as two rows quoting "माणिक चमनला अडीच तास" and "सुपर सोनाकाला दीड तास दिलं" (G-0017): the drip
/// he said stood in neither quote, and was deleted from both. A method now stays when the row's own words OR the transcript
/// sentence those words came from carry a word for it. A method found nowhere in that sentence is removed as before.</para>
/// </summary>
internal static partial class UnsaidDetailGuard
{
    private static readonly string[] FloodWords = ["पाट", "flood"];
    private static readonly string[] DripWords = ["ठिबक", "ड्रिप", "ड्रीप", "drip"];
    private static readonly string[] SprinklerWords = ["तुषार", "स्प्रिंकलर", "sprinkler", "rain gun", "रेन गन"];
    private static readonly string[] SprayWords = ["फवार", "spray", "स्प्रे", "पंप", "pump", "मारल", "मारून"];
    private static readonly string[] DrenchWords = ["ड्रेंच", "drench", "आळवण", "आळवल"];
    private static readonly string[] SoilWords = ["जमिनीत", "मातीत", "टाकल", "टाकून", "soil", "बेसल", "basal"];
    private static readonly string[] PasteWords = ["पेस्ट", "paste", "लावल", "लावून"];
    private static readonly string[] FertigationWords = ["ठिबक", "ड्रिप", "ड्रीप", "फर्टिगेशन", "fertigation", "drip"];

    // A task word: what people DO in a vineyard. A head count alone ("आज 10 जण आली होती") names none.
    private static readonly string[] TaskWords =
    [
        "खत", "टाकल", "टाकत", "फवार", "स्प्रे", "छाट", "खुरप", "निंद", "पाणी", "पाट", "सोड",
        "तोड", "काढ", "कापणी", "कापल", "वेचणी", "बांध", "शेंडा", "मारल", "मारत", "लावल", "लावत", "लागवड",
        "नांगर", "मशागत", "भरणी", "भरल", "औषध", "पेस्ट", "डिंक", "डोळे", "फूट", "पॅकिंग", "पॅक", "धुतल", "साफ", "सफाई", "वाहतूक",
        "मळणी", "झाडल", "ठिबक", "सिंचन", "कळ्या", "विरळणी", "गिबरेलिक", "काम",
        "spray", "prun", "weed", "irrigat", "fertili", "harvest", "tying", "plant", "pack", "dig", "hoe", "thin", "trim", "cut",
        "pick", "load", "clean", "paste", "apply", "applied", "work"
    ];

    public static void Apply(JsonObject root)
    {
        var transcript = ReadString(root["fullTranscript"]);
        DropUnsaidMethods(root["irrigation"] as JsonArray, transcript);
        DropUnsaidMethods(root["inputs"] as JsonArray, transcript);
        DropUnsaidActivity(root["labour"] as JsonArray);
    }

    /// <summary>Does the row's own phrase say this method? Exposed for the tests.</summary>
    internal static bool MethodIsSupported(string method, string sourceText)
    {
        var key = method.Trim().ToLowerInvariant();
        string[] words = key switch
        {
            "flood" => FloodWords,
            "drip" => DripWords,
            "sprinkler" => SprinklerWords,
            "spray" => SprayWords,
            "drenching" or "drench" => DrenchWords,
            "soil" => SoilWords,
            "paste_manual" or "paste" => PasteWords,
            "fertigation" => FertigationWords,
            _ => [key]
        };

        return ContainsAny(sourceText, words);
    }

    /// <summary>
    /// Is this method said for THIS row: in the row's own words, or in the transcript sentence those words came from?
    /// Round 13 (review U7): with few full stops a "sentence" is most of the recording, so a method said for ANOTHER row's
    /// crop or product must not support this one. Inside the sentence the row's own clause decides first (clauses end at a
    /// mark and at "आणि"):
    /// <list type="bullet">
    /// <item>the method's word stands in the row's clause: said;</item>
    /// <item>the row's clause names a DIFFERENT method of the same kind ("द्राक्षाला पाट पाणी दिलं" against Drip, "युरिया
    /// टाकलं" against Spray): not said;</item>
    /// <item>the row's clause and the clause that holds the method are two finished statements, each with its own verb
    /// ("द्राक्षाला पाणी दिलं आणि उसाला ठिबकने दिलं"): the method belongs to the other one, not said;</item>
    /// <item>otherwise the method was said once for the whole list ("आज ठिबक माणिक चमनला अडीच तास आणि सुपर सोनाकाला दीड तास
    /// दिलं": one verb at the end): said.</item>
    /// </list>
    /// Known limit (re-review of round 13, accepted): "two finished statements" is read off a fixed verb list; it is a
    /// reading of speech, not a proof, and a method said in the second of two such clauses is taken off the first.
    /// Exposed for the tests.
    /// </summary>
    internal static bool MethodIsSaid(string method, string sourceText, string transcript)
    {
        if (MethodIsSupported(method, sourceText))
        {
            return true;
        }

        if (NamesAnotherMethod(method, sourceText) || transcript.Length == 0)
        {
            return false;
        }

        var sentence = DoneWorkPlannedTaskGuard.SentenceOf(sourceText, transcript);
        if (!MethodIsSupported(method, sentence))
        {
            return false;
        }

        var own = Squeezed(sourceText);
        var clauses = FineClause().Split(sentence).Select(c => c.Trim()).Where(c => c.Length > 0).ToList();
        var mine = clauses.FirstOrDefault(c => Squeezed(c).Contains(own, StringComparison.Ordinal)) ?? sourceText;
        if (MethodIsSupported(method, mine))
        {
            return true;
        }

        if (NamesAnotherMethod(method, mine))
        {
            return false;
        }

        var holding = clauses.Where(c => !ReferenceEquals(c, mine) && MethodIsSupported(method, c)).ToList();
        return !(FutureTenseActivityGuard.SaysDone(mine) && holding.Count > 0 && holding.All(FutureTenseActivityGuard.SaysDone));
    }

    private static readonly string[][] MethodKinds =
    [
        ["flood", "drip", "sprinkler"],
        ["spray", "drenching", "soil", "paste_manual"],
    ];

    /// <summary>Do these words name another method of the same kind (and not this one)?</summary>
    private static bool NamesAnotherMethod(string method, string words)
    {
        var key = method.Trim().ToLowerInvariant() switch { "drench" => "drenching", "paste" => "paste_manual", var other => other };
        var kind = MethodKinds.FirstOrDefault(k => k.Contains(key));
        return kind is not null && kind.Any(other => other != key && MethodIsSupported(other, words));
    }

    private static string Squeezed(string text) =>
        string.Join(' ', NotAWord().Split(text.ToLowerInvariant()).Where(t => t.Length > 0));

    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex NotAWord();

    [GeneratedRegex(@"[,;।.!?\n]+|\s+(?:आणि|व|अन्|मग)\s+")]
    private static partial Regex FineClause();

    /// <summary>Do the row's words name a task? Exposed for the tests.</summary>
    internal static bool NamesATask(string sourceText) =>
        !string.IsNullOrWhiteSpace(sourceText) && ContainsAny(sourceText, TaskWords);

    private static void DropUnsaidMethods(JsonArray? rows, string transcript)
    {
        if (rows is null)
        {
            return;
        }

        foreach (var node in rows)
        {
            if (node is not JsonObject row || !row.ContainsKey("method"))
            {
                continue;
            }

            // A row with no sourceText makes no claim about his words, so there is nothing to test it against (the
            // provenance check treats it the same way): it is left as it is.
            var said = ReadString(row["sourceText"]);
            var method = ReadString(row["method"]);
            if (said.Length > 0 && (method.Length == 0 || !MethodIsSaid(method, said, transcript)))
            {
                row.Remove("method");
            }
        }
    }

    private static void DropUnsaidActivity(JsonArray? labour)
    {
        if (labour is null)
        {
            return;
        }

        foreach (var node in labour)
        {
            if (node is JsonObject row && row.ContainsKey("activity") &&
                ReadString(row["sourceText"]).Length > 0 && !NamesATask(ReadString(row["sourceText"])))
            {
                row.Remove("activity");
            }
        }
    }

    private static bool ContainsAny(string text, string[] words) =>
        words.Any(w => text.Contains(w, StringComparison.OrdinalIgnoreCase));

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;
}
