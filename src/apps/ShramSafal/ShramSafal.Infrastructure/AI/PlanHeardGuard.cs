using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (doctrine P4: never fabricate) - a spoken PLAN may carry the place, the
/// person and the headcount he said, as <c>placeWords</c>, <c>assigneeWords</c> and <c>headcount</c> on a <c>plannedTasks</c>
/// row. The model reports them; this check, which uses no model, keeps each one only when it can be tied to that task. It reads
/// the transcript alone, so it holds when nothing is picked on the screen (the plan mic sends no scope, and
/// <see cref="PlaceSaidClassifier"/> then leaves the rows as they are). No value is better than a wrong or a partial one.
///
/// <list type="bullet">
/// <item><b>Which words are the task's.</b> Its <c>sourceText</c>, when that stands word for word inside ONE sentence of the
/// transcript (the dot of an abbreviation, "नं. 2", "मि.ली.", cuts no sentence). Without such a quote, the whole recording, and
/// only when it is one sentence with no comma or other break. Words that report finished work give a plan nothing.</item>
/// <item><c>placeWords</c>, <c>assigneeWords</c>: text in the task's words, compared as the place check compares words
/// (<see cref="PlaceSaidClassifier.Normalize"/>), starting where a word starts and ending where it ends, or going on only
/// with a listed case ending or postposition: "रमेश" is found in "रमेशने", never in "रमेशराव"; "प्लॉट 1" never in "प्लॉट 12".
/// A copy that stops short of a joining, negating or nearness word beside it ("रमेश नको", "G1 प्लॉट जवळ") is widened to
/// that piece of his sentence (the widening parts of this class say which words).</item>
/// <item><c>headcount</c>: only the one plain shape. The SENTENCE the quote stands in holds exactly one number of any kind,
/// standing right before a listed people word ("चार बायका") or written with the people ("दोघांनी", "पाचजण"); no other word
/// that names people; no "no", "perhaps", "or", guess or limit; no "more"; no rate ("एकरी", "दरेक"); the number is no label
/// ("प्लॉट नंबर दोन"); the counted ones are neither joined to anyone by "आणि" nor an "of" ("दोघांच्या शेतात"). And no
/// sentence anywhere in the recording adds people or takes a count back ("आणखी दोन लागतील", "गडी पण", "नाही, पाच"). The number
/// must stand in the task's own words. Names are never counted and counts are never added.</item>
/// </list>
///
/// <para>A value that fails is taken off the row and its key is written to the row's <c>unsaidRemoved</c> list (the said-amount
/// guard's note, so "he said none" and "the server refused one" can be told apart); an empty value, or a 0, goes without a note.
/// The task itself is never removed. With no transcript nothing can be checked, so the keys go.</para>
///
/// <para><b>What a headcount cannot tell:</b> a person added by name with no "आणि" or by a people word that is not listed, a
/// second crew told in a full sentence of its own with no "more" word, or which of two tasks run together with no pause a
/// value belongs to.</para>
/// </summary>
internal static partial class PlanHeardGuard
{
    private const string HeadCountKey = "headcount";

    private const string PlaceKey = "placeWords";

    private static readonly string[] SaidTextKeys = [PlaceKey, "assigneeWords"];

    // ------------------------------------------------------------------------------------------------ words of a headcount

    // The said-amount guard's people words, and the other forms a plan is spoken with.
    private static readonly HashSet<string> PeopleWords = new(SaidAmountGuard.HeadWords, StringComparer.Ordinal)
    {
        "बाई", "बायकांनी", "महिलांनी", "महिलेला", "स्त्रिया", "पुरुषांनी", "गड्याला", "गड्याने", "गड्यांनी", "मजुर", "मजुराला",
        "मजुराने", "मजुरांनी", "मजूरांना", "मजूरांनी", "माणूस", "माणस", "माणसाला", "माणसाने", "माणसानं", "माणसांनी",
        "लोकांनी", "जणांनी", "जणींनी", "कामगाराला", "कामगारांनी", "लेबर", "लेबरला", "labour", "labours", "labor", "labourer",
        "labourers", "laborers", "worker", "workers", "people", "persons",
    };

    // "दोघांनी", "तिघांना", "चौघेच": one word that is exactly so many people.
    private static readonly (string Stem, int People)[] TogetherStems = [("दोघ", 2), ("तिघ", 3), ("चौघ", 4)];

    private static readonly HashSet<string> TogetherEndings = new(StringComparer.Ordinal)
    {
        "े", "ं", "ी", "ेच", "ंच", "ेही", "ंही", "ीही", "ांनी", "ांना", "ींनी", "ींना", "ांनीच", "ांनाच", // never "of": "दोघांच्या"
    };

    // "पाचजण", "दोघेजण", "सहाजणांनी": the number and the people word written as one.
    private static readonly string[] GluedPeopleWords = ["जणींनी", "जणींना", "जणांनी", "जणांना", "जणं", "जणी", "जण"];

    // "more people than ...": the number he said is then only a part of the crew. Compared with long and short vowels folded.
    private static readonly string[] MoreStarts = Folded(
        "आणख", "अजून", "जास्त", "ज्यादा", "जादा", "वाढीव", "वाढव", "अतिरिक्त", "डबल", "दुप्पट", "तिप्पट", "बाकी", "इतर", "उरले");

    private static readonly string[] MoreEnds = Folded("शिवाय", "व्यतिरिक्त");

    private static readonly HashSet<string> MoreWords = new(
        Folded("आणिक", "अधिक", "अधिकचे", "अधिकची", "अधिकचा", "और", "एक्स्ट्रा", "एक्सट्रा", "प्लस", "extra", "more", "additional", "plus"),
        StringComparer.Ordinal);

    // The words that join the counted ones to somebody else, and those that add a group to what was said before ("गडी पण").
    private static readonly HashSet<string> AndWords = new(StringComparer.Ordinal) { "आणि", "व", "अन", "अन्", "तसेच", "and" };

    private static readonly HashSet<string> AlsoWords = new(StringComparer.Ordinal) { "पण", "सुद्धा", "देखील", "देखिल" };

    // "दोघां च्या शेतात" written apart: the counted ones only own something.
    private static readonly HashSet<string> OfWords = new(StringComparer.Ordinal) { "चा", "ची", "चे", "चं", "च्या" };

    // A number right after one of these names a thing ("प्लॉट नंबर दोन"), it counts nobody.
    private static readonly HashSet<string> LabelWords = new(StringComparer.Ordinal)
    {
        "प्लॉट", "प्लाट", "ब्लॉक", "गट", "सर्वे", "सर्व्हे", "नंबर", "नम्बर", "नं", "क्रमांक", "क्र", "plot", "block", "survey", "number", "no",
    };

    // So many for EACH: the crew is then a multiple nobody said.
    private static readonly string[] EachStarts = ["एकरी", "हेक्टरी", "प्रत्येक", "दरेक", "एकेक", "एकेका"];

    private static readonly HashSet<string> EachWords = new(StringComparer.Ordinal) { "प्रति", "प्रती", "दर", "हर", "per", "each", "every" };

    // "एकराला चार" is four per acre.
    private static readonly HashSet<string> ToAnAreaWords = new(StringComparer.Ordinal)
    {
        "एकराला", "एकरला", "एकरास", "एकराकरिता", "हेक्टराला", "हेक्टरला", "गुंठ्याला",
    };

    private static readonly string[] UnitStems = ["एकर", "हेक्टर", "प्लॉट", "प्लाट", "झाड", "ओळ", "सरी", "वाफ", "गुंठ"];

    private const string BehindWord = "मागे"; // "झाडामागे": per tree

    private const string GluedFigures = "q"; // any letter: it only has to keep the two figures in one word

    // ------------------------------------------------------------------------------------------------ words of a place or a person

    // A pronoun is only itself, at most with an emphatic ("मीच"): "मी" is not the start of any longer word.
    private static readonly HashSet<string> Pronouns = new(Folded("मी", "तू", "तो", "ती", "ते", "हा", "ही", "हे"), StringComparer.Ordinal);

    private static readonly string[] Emphatics = ["च", "ही", "सुद्धा", "पण"];

    private static readonly Regex EmphaticOnly = new($"^{Either(Emphatics)}$", RegexOptions.CultureInvariant);

    private static readonly Regex WordGoesOn = BuildWordEndings();

    // ------------------------------------------------------------------------------------------------

    public static void Apply(JsonObject root) => Apply(root, Text(root["fullTranscript"]) ?? string.Empty);

    /// <summary>The check against <paramref name="transcript"/>, the words the server holds.</summary>
    public static void Apply(JsonObject root, string transcript)
    {
        if (root["plannedTasks"] is not JsonArray planned)
        {
            return;
        }

        var sentences = SentencesOf(transcript);
        var unsettledAnywhere = sentences.Any(s => AddsToOrTakesBackACount(s.Read));

        foreach (var task in planned.OfType<JsonObject>())
        {
            var wording = WordingOf(task, sentences);
            foreach (var key in SaidTextKeys)
            {
                CheckSaidText(task, key, wording);
            }

            var unsettled = unsettledAnywhere
                            || (wording is not null && sentences.Any(s => !ReferenceEquals(s, wording.Sentence) && OnlySpeaksOfACount(s.Read)));
            CheckHeadCount(task, unsettled ? null : wording);
        }
    }

    /// <summary>One sentence as the checks read it (abbreviation dots blanked) and as written; the two are the same length.</summary>
    private sealed record Sentence(string Read, string Written);

    private static List<Sentence> SentencesOf(string transcript)
    {
        var read = AbbreviationDots().Replace(transcript, dotted => dotted.Value.Replace('.', ' '));
        var sentences = new List<Sentence>();
        var from = 0;
        foreach (var (at, length) in SentenceMarks().Matches(read).Select(mark => (mark.Index, mark.Length)).Append((read.Length, 0)))
        {
            if (PlaceSaidClassifier.Normalize(read[from..at]).Length > 0)
            {
                sentences.Add(new Sentence(read[from..at], transcript[from..at]));
            }

            from = at + length;
        }

        return sentences;
    }

    /// <summary>The words a task's values may come from: its own words, and the sentence they stand in.</summary>
    private sealed record Wording(string Own, Sentence Sentence);

    /// <summary>Null when nothing in the recording can safely be tied to this task.</summary>
    private static Wording? WordingOf(JsonObject task, List<Sentence> sentences)
    {
        var quote = Text(task["sourceText"]) ?? string.Empty;
        var plain = PlaceSaidClassifier.Normalize(quote);
        var holding = plain.Length == 0
            ? []
            : sentences.Where(s => $" {PlaceSaidClassifier.Normalize(s.Read)} ".Contains($" {plain} ", StringComparison.Ordinal)).ToList();

        // With no usable quote only one plain sentence can be the task's: a pause may part two tasks.
        var wording = holding is [var quoted] ? new Wording(quote, quoted)
            : sentences is [var only] && !ClauseBreaks().IsMatch(only.Read) ? new Wording(only.Read, only)
            : null;

        return wording is null || FutureTenseActivityGuard.SaysWorkDone(wording.Own) ? null : wording;
    }

    private static void CheckSaidText(JsonObject task, string key, Wording? wording)
    {
        if (!task.ContainsKey(key))
        {
            return;
        }

        var value = task[key];
        var text = Text(value);
        if (value is null || (text is not null && string.IsNullOrWhiteSpace(text)))
        {
            task.Remove(key);
            return;
        }

        var said = Compared(text ?? string.Empty);
        if (said.Length == 0 || wording is null || !StandsIn(wording.Own, said) || !StandsIn(wording.Sentence.Read, said))
        {
            Refuse(task, key);
        }
        else if (Widened(wording, said, key == PlaceKey) is { } asHeSaidIt)
        {
            task[key] = asHeSaidIt;
        }
    }

    /// <summary>The words as compared, with the figures of one number kept together: "1.5", "1-2" and "1/2" are not "1".</summary>
    private static string Compared(string text) => PlaceSaidClassifier.Normalize(InsideANumber().Replace(text, GluedFigures));

    /// <summary>Do <paramref name="said"/> (as compared) stand in the text as whole words, the last one perhaps with an ending?</summary>
    private static bool StandsIn(string text, string said) => Mentions(WordsIn(text), said).Count > 0;

    private static void CheckHeadCount(JsonObject task, Wording? wording)
    {
        if (!task.ContainsKey(HeadCountKey))
        {
            return;
        }

        var value = task[HeadCountKey];
        var number = value is null ? 0m : NumberIn(value);
        if (number == 0m)
        {
            task.Remove(HeadCountKey);
        }
        else if (wording is not null && number is { } claimed && HeadCountSaid(wording) == claimed)
        {
            task[HeadCountKey] = (int)claimed;
        }
        else
        {
            Refuse(task, HeadCountKey);
        }
    }

    /// <summary>The one number a value holds: a JSON number, or a string that is a single figure or number word.</summary>
    private static decimal? NumberIn(JsonNode value) => value.GetValueKind() switch
    {
        JsonValueKind.Number => decimal.TryParse(value.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var written)
            ? written
            : null,
        JsonValueKind.String => SaidNumbers.Tokens(value.GetValue<string>()) is [var only] ? SaidNumbers.BareValueOf(only) : null,
        _ => null,
    };

    /// <summary>The headcount these words give the task, or null: the sentence's one count, standing in the task's own words.</summary>
    private static int? HeadCountSaid(Wording wording) =>
        TheOneCount(SaidNumbers.Tokens(wording.Sentence.Read)) is { } count
        && CountsIn(SaidNumbers.Tokens(wording.Own)).Any(c => c.People == count)
            ? count
            : null;

    /// <summary>The sentence's one whole count of people, when the sentence has the one plain shape and no other.</summary>
    private static int? TheOneCount(List<string> tokens)
    {
        if (CountsIn(tokens) is not [var only]
            || only.People < 1m || only.People > int.MaxValue || only.People != decimal.Truncate(only.People))
        {
            return null;
        }

        // Outside the count: no other number and nobody else named. Anywhere: no "no", "perhaps", "more" or "for each".
        var outside = tokens.Where((_, at) => at < only.Start || at > only.End);
        if (outside.Any(NumberOrPeople)
            || tokens.Any(t => SpokenPlanWords.SayNo(t) || SpokenPlanWords.SayPerhaps(t) || SaysMore(t))
            || SaysSoManyForEach(tokens))
        {
            return null;
        }

        // The words on either side, the nearest first, a pause or not.
        var before = tokens.Take(only.Start).Where(t => t != SaidNumbers.Break).Reverse().ToList();
        var after = tokens.Skip(only.End + 1).Where(t => t != SaidNumbers.Break).ToList();

        return LabelWords.Contains(At(before, 0)) || AndWords.Contains(At(before, 0))
               || AndWords.Contains(At(after, 0)) || OfWords.Contains(At(after, 0))
            ? null
            : (int)only.People;
    }

    private static bool NumberOrPeople(string token) => SpokenNumberWords.AnyIn(token) || SpokenPlanWords.NamePeople(token);

    /// <summary>
    /// Does this sentence unsettle a count said anywhere: add people ("आणखी दोन लागतील", "आणि दोन गडी", "गडी पण") or take it
    /// back ("नाही, पाच लावा", "कदाचित पाच")?
    /// </summary>
    private static bool AddsToOrTakesBackACount(string sentence)
    {
        var words = WordsOf(sentence);
        return (words.Any(SaysMore) && words.Any(NumberOrPeople))
               || (words.Count > 1 && AndWords.Contains(words[0]) && NumberOrPeople(words[1]))
               || (words.Count > 1 && NoOrPerhaps(words[0]) && words.Skip(1).Any(NumberOrPeople))
               || words.Zip(words.Skip(1)).Any(pair => SpokenPlanWords.NamePeople(pair.First) && AlsoWords.Contains(pair.Second));
    }

    /// <summary>
    /// Is this sentence nothing but a count or a "no" ("दोन गडी.", "पाच.", "नाही."): a list or a second thought that a speech
    /// engine cut off from its sentence?
    /// </summary>
    private static bool OnlySpeaksOfACount(string sentence)
    {
        var words = WordsOf(sentence);
        return words.Any(t => NumberOrPeople(t) || SpokenPlanWords.SayNo(t))
               && words.All(t => NumberOrPeople(t) || NoOrPerhaps(t) || AndWords.Contains(t) || AlsoWords.Contains(t));
    }

    private static List<string> WordsOf(string sentence) => SaidNumbers.Tokens(sentence).Where(t => t != SaidNumbers.Break).ToList();

    private static bool NoOrPerhaps(string token) => SpokenPlanWords.SayNo(token) || SpokenPlanWords.SayPerhaps(token);

    /// <summary>One mention of a number of people: the tokens it covers and the number.</summary>
    private readonly record struct Count(int Start, int End, decimal People);

    private static List<Count> CountsIn(List<string> tokens)
    {
        var found = new List<Count>();
        for (var at = 0; at < tokens.Count; at++)
        {
            // "चार बायका": the number right before the people word.
            if (at > 0 && PeopleWords.Contains(tokens[at]) && SaidNumbers.BareValueOf(tokens[at - 1]) is { } number)
            {
                Add(found, at - 1, at, number);
            }

            // "दोघांनी", "पाचजण".
            if (SoManyPeople(tokens[at]) is { } together)
            {
                Add(found, at, at, together);
            }
        }

        return found;
    }

    /// <summary>"दोघे जण" names the same people twice: one mention, from the same first token.</summary>
    private static void Add(List<Count> found, int start, int end, decimal people)
    {
        var same = found.FindIndex(c => c.Start == start);
        if (same >= 0)
        {
            found[same] = found[same] with { End = Math.Max(end, found[same].End) };
        }
        else
        {
            found.Add(new Count(start, end, people));
        }
    }

    private static bool SaysMore(string token)
    {
        var word = PlaceSaidClassifier.Normalize(token);
        return MoreWords.Contains(word)
               || MoreStarts.Any(start => word.StartsWith(start, StringComparison.Ordinal))
               || MoreEnds.Any(end => word.EndsWith(end, StringComparison.Ordinal));
    }

    private static bool SaysSoManyForEach(List<string> tokens)
    {
        var words = tokens.Where(t => t != SaidNumbers.Break).ToList();
        for (var at = 0; at < words.Count; at++)
        {
            var word = words[at];
            var previous = at > 0 ? words[at - 1] : string.Empty;
            if (EachWords.Contains(word)
                || EachStarts.Any(start => word.StartsWith(start, StringComparison.Ordinal))
                || ToAnAreaWords.Contains(word)
                || (word.EndsWith(BehindWord, StringComparison.Ordinal)
                    && UnitStems.Any(unit => (word == BehindWord ? previous : word).StartsWith(unit, StringComparison.Ordinal))))
            {
                return true;
            }
        }

        return false;
    }

    private static string At(List<string> words, int index) => index < words.Count ? words[index] : string.Empty;

    private static decimal? SoManyPeople(string token)
    {
        foreach (var (stem, people) in TogetherStems)
        {
            if (token.StartsWith(stem, StringComparison.Ordinal) && TogetherEndings.Contains(token[stem.Length..]))
            {
                return people;
            }
        }

        foreach (var people in GluedPeopleWords)
        {
            if (token.Length > people.Length && token.EndsWith(people, StringComparison.Ordinal))
            {
                return SaidNumbers.BareValueOf(token[..^people.Length]);
            }
        }

        return null;
    }

    private static void Refuse(JsonObject task, string key)
    {
        task.Remove(key);
        if (task[SaidAmountGuard.RemovedKey] is not JsonArray removed)
        {
            removed = [];
            task[SaidAmountGuard.RemovedKey] = removed;
        }

        removed.Add((JsonNode?)JsonValue.Create(key));
    }

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static string[] Folded(params string[] words) => words.Select(PlaceSaidClassifier.Normalize).ToArray();

    /// <summary>
    /// What may follow his word inside the same written word: an emphatic ("रमेशच"), or a case ending or postposition, with the
    /// vowel a noun takes before it ("विहिरीवर", "शेतातलं", "रमेशच्याकडून"). A vowel alone is no ending: "रमा" is not "रम".
    /// </summary>
    private static Regex BuildWordEndings()
    {
        var emphatic = Either(Emphatics);
        var stemVowel = Either("ा", "े", "ी", "्या", "ां", "ीं");
        var genitiveBefore = Either("च्या");
        var ending = Either(
            "ला", "ने", "नें", "नी", "ना", "चा", "ची", "चे", "चं", "च्या", "शी", "त",
            "सोबत", "बरोबर", "सह", "सकट", "साठी", "करिता", "पर्यंत", "मुळे",
            "कडे", "कडून", "कडचा", "कडची", "कडचे", "कडचं", "कडच्या", "कडील", "कडला", "कडली", "कडलं", "कडले",
            "पाशी", "पाशीचा", "पाशीची", "पाशीचे", "पाशीच्या",
            "जवळ", "जवळून", "जवळचा", "जवळची", "जवळचे", "जवळचं", "जवळच्या", "जवळील",
            "तला", "तली", "तले", "तलं", "तल्या", "तील", "तून",
            "मध्ये", "मधे", "मधला", "मधली", "मधले", "मधलं", "मधल्या", "मधील", "मधून",
            "वर", "वरचा", "वरची", "वरचे", "वरचं", "वरच्या", "वरील", "वरून",
            "खाली", "खालचा", "खालची", "खालचे", "खालच्या", "पुढे", "पुढचा", "पुढची", "पुढचे", "पुढच्या",
            "मागे", "मागचा", "मागची", "मागचे", "मागच्या", "मागील",
            "शेजारी", "शेजारचा", "शेजारची", "शेजारचे", "शेजारच्या", "लगत", "भोवती", "अलीकडे", "पलीकडे", "आत", "बाहेर");

        return new Regex($"^(?:{emphatic}|{stemVowel}?{genitiveBefore}?{ending}{emphatic}?)$", RegexOptions.CultureInvariant);
    }

    private static string Either(params string[] forms) => "(?:" + string.Join("|", Folded(forms).Select(Regex.Escape)) + ")";

    // A sentence ends at a danda, a question or exclamation mark, an ellipsis, a line break, or a full stop that is not a
    // decimal point.
    [GeneratedRegex(@"[।॥!?…\n]+|\.(?!\p{Nd})|(?<!\p{Nd})\.")]
    private static partial Regex SentenceMarks();

    // The dots that end nothing: two or more short pieces written together ("मि.ली.", "स.नं.", "एन.पी.के."), and the listed
    // abbreviations ("नं. 2", "डॉ. पाटील").
    [GeneratedRegex(
        @"(?<![\p{L}\p{M}])(?:(?:[\p{L}\p{M}]{1,4}\.){2,}|(?:नं|क्र|मि|ली|कि|ग्रॅ|ग्रा|सें|रु|डॉ|श्री|सौ|स|ग|no|ml|kg|gm|ltr|lt|rs|dr|mr|pl)\.)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AbbreviationDots();

    // Inside one sentence, what may still part two tasks: a comma or colon (not inside a figure), a semicolon, a dash set
    // apart, brackets.
    [GeneratedRegex(@"[;—–()\[\]]|(?<!\p{Nd})[,:]|[,:](?!\p{Nd})|\s-\s")]
    private static partial Regex ClauseBreaks();

    // What joins two figures into one number or label: a point, a comma or a stroke with nothing around it, or a dash.
    [GeneratedRegex(@"(?<=\p{Nd})(?:[.,/]|\s*[-–]\s*)(?=\p{Nd})")]
    private static partial Regex InsideANumber();
}
