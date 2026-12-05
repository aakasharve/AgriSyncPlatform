using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G54; doctrine P4) - the words the widening reads
/// (<see cref="Widened"/>): the ones that change who or where is meant, and the ones that may stand between them and his words.
/// Static fields here use only methods and fields of this file: the start-up order across the parts of a class is not defined.
/// </summary>
internal static partial class PlanHeardGuard
{
    private enum Beside
    {
        Company, // goes with somebody else
        LeaveOut, // all but this one
        Instead, // in place of this one
        AndSoOn, // this one and others like it
        Near, // not it, something by it
        Describing, // "the neighbouring ..."
    }

    // ------------------------------------------------------------------------------------------------ words that change the meaning

    private static readonly (Beside Kind, Regex Alone, Regex Written)[] BesideForms =
    [
        FormsOf(Beside.Company, "सोबत", "बरोबर", "सह", "सकट"),
        FormsOf(Beside.LeaveOut, "शिवाय", "सोडून", "वगळता", "वगळून", "व्यतिरिक्त"),
        FormsOf(Beside.Instead, "ऐवजी"),
        FormsOf(Beside.AndSoOn, "वगैरे", "वगेरे", "इत्यादी"),
        FormsOf(
            Beside.Near,
            "जवळ", "जवळून", "जवळपास", "आसपास", "पाशी", "शेजारी", "लगत", "भोवती", "सभोवती", "भोवताली", "पुढे", "मागे", "खाली",
            "अलीकडे", "पलीकडे", "बाहेर", "बाहेरून", "समोर", "समोरून", "बाजू", "बाजूला", "बाजूस", "बाजूने", "आजूबाजूला", "लागून"),
        FormsOf(
            Beside.Describing,
            [
                .. OfEvery(
                    "जवळ", "आसपास", "पाशी", "शेजार", "लगत", "लागून", "भोवताल", "पुढ", "माग", "खाल", "अलीकड", "पलीकड", "बाहेर", "बाजू",
                    "आजूबाजू", "समोर", "कड"),
                "जवळील", "आसपासील", "शेजारील", "पुढील", "मागील", "खालील", "अलीकडील", "पलीकडील", "बाहेरील", "समोरील", "कडील",
                "बाजूकडील",
            ]),
    ];

    private static readonly HashSet<string> JoinWords = new(
        Folded(
            "आणि", "व", "अन", "अन्", "तसेच", "तसंच", "and", "किंवा", "अथवा", "or", "आणखी", "आणखीन", "आणिक", "और", "प्लस", "plus",
            "with"),
        StringComparer.Ordinal);

    private static readonly string RangeWord = PlaceSaidClassifier.Normalize("ते"); // "प्लॉट 1 ते 3"

    // "G1 पासून G4 पर्यंत": alone, or written into the first and the last of the stretch.
    private static readonly Regex FromMark = new($"{Either("पासून")}{Either("च", "ही", "पण")}?$", RegexOptions.CultureInvariant);

    private static readonly Regex UpToMark = new($"{Either("पर्यंत")}{Either("च", "ही", "पण")}?$", RegexOptions.CultureInvariant);

    private static readonly Regex FromWritten = new(
        $"^{Either("ा", "े", "ी", "्या", "ां", "ीं")}?{Either("च्या")}?{Either("पासून")}{Either("च", "ही", "पण")}?$",
        RegexOptions.CultureInvariant);

    private static readonly HashSet<string> LeaveOutBefore = new(Folded("except", "without", "excluding"), StringComparer.Ordinal);

    private static readonly HashSet<string> NearBefore = new(
        Folded("near", "next", "beside", "behind", "opposite", "outside", "below"), StringComparer.Ordinal);

    // After a word that stands between, a "no" about the pump or the light ("बंद") is not a "no" about the man.
    private static readonly string OffWord = PlaceSaidClassifier.Normalize("बंद");

    // ------------------------------------------------------------------------------------------------ endings of the thing itself

    // Small words that may stand between his words and the word that changes them ("रमेशला पण नको", "G1 च्या जवळ").
    private static readonly HashSet<string> Particles = new(
        Folded(
            "ला", "लाच", "ने", "नं", "च", "चा", "ची", "चे", "चं", "च्या", "मध्ये", "मधे", "मधील", "वर", "वरील", "त", "तील", "ही", "पण",
            "सुद्धा", "देखील", "देखिल", "कडे", "कडून", "यांना", "यांनी", "यांच्याकडे"),
        StringComparer.Ordinal);

    // After one of these the word has its own place in the sentence: a nearness word that follows belongs to something else.
    private static readonly HashSet<string> EndingParticles = new(
        Folded("ला", "लाच", "ने", "नं", "मध्ये", "मधे", "मधील", "वर", "वरील", "त", "तील", "कडे", "कडून", "यांना", "यांनी", "यांच्याकडे"),
        StringComparer.Ordinal);

    private static readonly Regex EndsWritten = new(
        $"{Either("ला", "लाच", "ने", "नें", "नं", "नेच", "नी", "ना", "कडे", "कडून", "मध्ये", "मधे", "वर", "तला", "तली", "तले", "तलं", "तल्या", "तील", "त")}{Either("च")}?$",
        RegexOptions.CultureInvariant);

    private static readonly Regex EndsAWholeWord = new(
        $"{Either("ला", "लाच", "ने", "नं", "कडून", "मध्ये", "मधे")}$", RegexOptions.CultureInvariant);

    private static readonly string AdjoiningStem = PlaceSaidClassifier.Normalize("लागू"); // "G1 ला लागून" follows an ending too

    // ------------------------------------------------------------------------------------------------ words that may stand between

    // Of a place: what a plot or garden is called, a crop, a grape variety. Each may carry a listed ending ("बागेत", "प्लॉटच्या").
    private static readonly string[] PlaceStems = Folded(
        "प्लॉट", "प्लाट", "ब्लॉक", "बाग", "बागा", "बागायत", "शेत", "रान", "वावर", "मळा", "मळ्या", "गट", "पट्टा", "पट्ट्या", "तुकडा",
        "तुकड्या", "क्षेत्र", "जमीन", "पीक", "पिक", "विहीर", "विहिर",
        "द्राक्ष", "डाळिंब", "ऊस", "उसा", "केळी", "केळ", "कांदा", "कांद्या", "टोमॅटो", "टमाटर", "भात", "गहू", "गव्ह", "सोयाबीन", "कापूस",
        "कापस", "हळद", "आंबा", "आंब्या", "पेरू", "सीताफळ", "संत्रा", "संत्र्या", "मोसंबी", "लिंबू", "मिरची", "वांगी", "भाजी", "ज्वारी",
        "बाजरी", "मका", "हरभरा", "तूर",
        "सोनाका", "सोनाक", "थॉमसन", "माणिक", "चमन", "भगवा", "तास", "सुधाकर", "शरद",
        "plot", "block", "field", "garden", "farm", "patch", "area", "grape", "grapes", "sugarcane", "banana", "onion", "tomato",
        "pomegranate");

    private static readonly HashSet<string> PlaceDescribers = new(
        Folded(
            "नवीन", "नवा", "नवी", "नवे", "नव्या", "जुना", "जुनी", "जुने", "जुन्या", "मोठा", "मोठी", "मोठे", "मोठ्या", "लहान", "छोटा",
            "छोटी", "छोटे", "छोट्या", "पहिला", "पहिली", "पहिले", "पहिल्या", "दुसरा", "दुसरी", "दुसरे", "दुसऱ्या", "तिसरा", "तिसरी",
            "तिसरे", "तिसऱ्या", "चौथा", "चौथी", "चौथे", "चौथ्या", "वाला", "वाली", "वाले", "वाल्या", "new", "old", "big", "small",
            "first", "second", "third"),
        StringComparer.Ordinal);

    // Possessives, "this / that" and "then / also", before a person or a place.
    private static readonly HashSet<string> Pointers = new(
        Folded(
            "माझा", "माझी", "माझे", "माझ्या", "तुझा", "तुझी", "तुझे", "तुझ्या", "आमचा", "आमची", "आमचे", "आमच्या", "आपला", "आपली",
            "आपले", "आपल्या", "तुमचा", "तुमची", "तुमचे", "तुमच्या", "त्याचा", "त्याची", "त्याचे", "त्याच्या", "तिचा", "तिची", "तिचे",
            "तिच्या", "त्यांचा", "त्यांची", "त्यांचे", "त्यांच्या", "हा", "ही", "हे", "तो", "ती", "ते", "त्या", "ह्या", "या",
            "my", "our", "your", "his", "her", "their", "the", "of", "to", "also", "then", "मग", "नंतर"),
        StringComparer.Ordinal);

    // Of a person: what he is called after or before his name.
    private static readonly string[] Titles = Folded(
        "भाऊ", "भावू", "भावड्या", "भैया", "भय्या", "दादा", "काका", "काकू", "मामा", "मामी", "मावशी", "आत्या", "आजी", "आजोबा", "अण्णा",
        "आण्णा", "अप्पा", "आप्पा", "आबा", "बापू", "तात्या", "नाना", "ताई", "अक्का", "आक्का", "वहिनी", "बाई", "साहेब", "साब", "सर",
        "मॅडम", "मेडम", "शेठ", "सेठ", "पाटील", "पाटलां", "जी", "राव", "बंधू", "भाई", "महाराज", "गुरुजी", "डॉक्टर", "मिस्त्री",
        "मुकादम", "sir", "madam", "bhai", "bhau", "dada", "kaka", "tai", "saheb", "patil", "uncle", "aunty", "ji");

    private static readonly Regex TitleGoesOn = new(
        $"^{Either("ं", "ां", "ा", "े", "्या", "ीं")}?{Either("ला", "ना", "ने", "नी", "च्या", "चा", "ची", "चे", "चं", "कडे", "कडून")}?"
        + $"{Either("च", "ही", "पण", "सुद्धा")}?$",
        RegexOptions.CultureInvariant);

    private static readonly string TheirStem = PlaceSaidClassifier.Normalize("यांच"); // "यांच्या", "यांचा भाऊ"

    // "गावातला", "खालच्या": a word that only says whose, or from where.
    private static readonly string[] OwnerEndings = Folded("चा", "ची", "चे", "चं", "च्या");

    private static readonly string[] FromThereEndings = Folded("तला", "तली", "तले", "तलं", "तल्या");

    private static readonly string[] BeforeANounEndings = Folded("च्या", "तल्या"); // "वरच्या बाजूला", "शेवग्याच्या बागेजवळ"

    private static readonly string OwnerEnding = PlaceSaidClassifier.Normalize("च्या");

    private static readonly string BothWord = PlaceSaidClassifier.Normalize("दोन्ही");

    private static readonly HashSet<string> Honorifics = new(
        Folded("श्री", "श्रीमती", "सौ", "कु", "डॉ", "shri", "smt", "mr", "mrs", "ms", "dr"), StringComparer.Ordinal);

    // Words that describe the word after them, and so belong to what was joined: "आणि आणखी दोन माणसं", "आणि त्याचा भाऊ".
    private static readonly string[] DescribingStarts = Folded("माझ", "तुझ", "दुसर", "दुसऱ");

    // ------------------------------------------------------------------------------------------------ words of time and of work

    private static readonly string[] TimeNextStems = Folded("पुढ", "माग"); // "पुढच्या आठवड्यात" is next week, no place

    private static readonly string[] TimeStems = Folded(
        "आठवड", "महिन", "वर्ष", "साल", "दिवस", "दिवश", "वेळ", "बहर", "हंगाम", "सिझन", "सीझन", "टप्प", "सोमवार", "मंगळवार", "बुधवार",
        "गुरुवार", "शुक्रवार", "शनिवार", "रविवार");

    // A word of when (or "at all"): it may be passed, but then only a "no" or a "leave out" still speaks of his words.
    private static readonly HashSet<string> TimeWords = new(
        Folded(
            "उद्या", "आज", "काल", "परवा", "आता", "सध्या", "लवकर", "आधी", "पुन्हा", "रोज", "दररोज", "दिवस", "दिवशी", "वेळी",
            "वेळेस", "वेळा", "वर्षी", "वर्षात", "अजिबात", "बिलकुल", "मात्र", "नक्की", "tomorrow", "today", "yesterday", "morning",
            "evening", "afternoon", "night", "later"),
        StringComparer.Ordinal);

    private static readonly string[] TimeWordStems = Folded(
        "सकाळ", "संध्याकाळ", "सायंकाळ", "दुपार", "रात्र", "पहाट", "आठवड", "महिन", "सोमवार", "मंगळवार", "बुधवार", "गुरुवार",
        "शुक्रवार", "शनिवार", "रविवार");

    // A word of the work itself is never a surname: what follows it speaks of the work.
    private static readonly string[] WorkStems = Folded(
        "फवार", "खुरपण", "छाटण", "काढण", "तोडण", "पेरण", "लागवड", "मशागत", "नांगरण", "कोळपण", "वेचण", "विरळण", "औषध", "ट्रॅक्टर",
        "टँकर", "ड्रिप", "ठिबक", "स्प्रे", "spray", "irrigat", "weed", "prun", "harvest", "fertili");

    private static readonly HashSet<string> WorkWords = new(
        Folded(
            "पाणी", "पाण्याचा", "पाण्याची", "पाण्याचे", "पाण्याला", "खत", "खते", "खताचा", "खताची", "खताला", "काम", "कामं", "कामे",
            "कामाला", "कामावर", "कामाचं", "गवत", "तण", "पंप", "पंपावर", "मोटर", "मोटार", "लाइट", "लाईट", "वीज", "water", "work"),
        StringComparer.Ordinal);

    // ------------------------------------------------------------------------------------------------ what one word is

    private static Beside? AloneKind(string word) =>
        BesideForms.Where(forms => forms.Alone.IsMatch(word)).Select(forms => (Beside?)forms.Kind).FirstOrDefault();

    /// <summary>Such a word written into his own word: "रमेशसोबत", "G1जवळ", "रमेशशिवाय".</summary>
    private static Beside? WrittenKind(string tail) =>
        tail.Length == 0
            ? null
            : BesideForms.Where(forms => forms.Written.IsMatch(tail)).Select(forms => (Beside?)forms.Kind).FirstOrDefault();

    /// <summary>
    /// Such a word written into a word that stands beside his: "प्लॉटजवळ", "भाऊशिवाय", "यांच्यासोबत". "Leave out", "instead" and
    /// "and so on" count in any word. "Together with" counts in any word beside a person, in a place word beside a place.
    /// Nearness counts in any word beside a place, but beside a person only in a title ("विहिरीजवळ" is the well's nearness, not
    /// his), and never after a word that already has its own ending.
    /// </summary>
    private static Beside? WrittenInto(string word, bool place, bool ended)
    {
        for (var cut = 2; cut < word.Length; cut++)
        {
            if (WrittenKind(word[cut..]) is not { } kind)
            {
                continue;
            }

            var stem = word[..cut];
            var counts = kind switch
            {
                Beside.Company => !place || PlaceRest(stem) is { Length: 0 },
                Beside.Near or Beside.Describing => !ended && (place || IsTitleOrTheirs(stem)),
                _ => true,
            };
            if (counts)
            {
                return kind;
            }
        }

        return null;
    }

    /// <summary>
    /// May this word stand between his words and the word that changes them? Null: no. Otherwise whether it carries an ending of
    /// its own, after which no further word is passed.
    /// </summary>
    private static bool? Between(string word, bool place)
    {
        if (place)
        {
            if (PlaceRest(word) is { } ofPlace)
            {
                return ofPlace.Length > 0 && EndsWritten.IsMatch(ofPlace);
            }

            if (PlaceDescribers.Contains(word) || Pointers.Contains(word) || LabelWords.Contains(word) || EndsAs(word, BeforeANounEndings))
            {
                return false;
            }

            return word.Any(char.IsDigit) ? EndsWritten.IsMatch(word) : null; // "G1 G2 आणि G3"
        }

        if (TitleRest(word) is { } ofTitle)
        {
            return ofTitle.Length > 0 && EndsWritten.IsMatch(ofTitle);
        }

        if (SoManyPeople(word) is not null || word == BothWord) // "रमेश सुरेश दोघे"
        {
            return EndsWritten.IsMatch(word);
        }

        return Pointers.Contains(word) || Honorifics.Contains(word) || word.StartsWith(TheirStem, StringComparison.Ordinal)
               || EndsAs(word, OwnerEndings) || EndsAs(word, FromThereEndings)
            ? false
            : null;
    }

    /// <summary>May this unlisted word be a surname, "रमेश कुंभार"? Never a word that is known to be something else.</summary>
    private static bool MayBeASurname(string word) =>
        MayBeListed(word) && !SpokenNumberWords.AnyIn(word) && !word.Any(char.IsDigit)
        && PlaceRest(word) is not { Length: > 0 }; // "बागेत", "शेतात" say where, they name nobody

    /// <summary>May this word be one of the names or plots of a list?</summary>
    private static bool MayBeListed(string word) =>
        !Particles.Contains(word) && !JoinWords.Contains(word) && AloneKind(word) is null && !SpokenPlanWords.SayNo(word)
        && !IsTimeOrSoft(word) && !WorkWords.Contains(word) && !StartsAs(word, WorkStems);

    private static bool IsTimeOrSoft(string word) => TimeWords.Contains(word) || StartsAs(word, TimeWordStems);

    /// <summary>What a place word goes on with after its stem (empty: the stem itself), or null when it is no place word.</summary>
    private static string? PlaceRest(string word) => RestAfter(word, PlaceStems, WordGoesOn);

    private static string? TitleRest(string word) => RestAfter(word, Titles, TitleGoesOn);

    private static bool IsTitleOrTheirs(string stem) =>
        TitleRest(stem) is { Length: 0 } || stem.StartsWith(TheirStem, StringComparison.Ordinal);

    private static string? RestAfter(string word, string[] stems, Regex goesOn) =>
        stems.Where(stem => word.StartsWith(stem, StringComparison.Ordinal))
            .Select(stem => word[stem.Length..])
            .Where(rest => rest.Length == 0 || goesOn.IsMatch(rest))
            .OrderBy(rest => rest.Length)
            .FirstOrDefault();

    private static bool StartsAs(string word, string[] stems) => stems.Any(stem => word.StartsWith(stem, StringComparison.Ordinal));

    private static bool EndsAs(string word, string[] endings) =>
        endings.Any(ending => word.Length > ending.Length && word.EndsWith(ending, StringComparison.Ordinal));

    private static (Beside Kind, Regex Alone, Regex Written) FormsOf(Beside kind, params string[] forms)
    {
        var either = Either(forms);
        var emphatic = Either("च", "ही", "सुद्धा", "पण") + "?";
        return (
            kind,
            new Regex($"^{either}{emphatic}$", RegexOptions.CultureInvariant),
            new Regex($"^{Either("ा", "े", "ी", "्या", "ां", "ीं")}?{Either("च्या")}?{either}{emphatic}$", RegexOptions.CultureInvariant));
    }

    private static string[] OfEvery(params string[] stems) =>
        stems.SelectMany(stem => new[] { "चा", "ची", "चे", "चं", "च्या" }.Select(ending => stem + ending)).ToArray();
}
