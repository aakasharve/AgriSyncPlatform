// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (doctrine P4: never fabricate)
namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// The words that make what he said about a plan's crew, place or person unsafe to keep: a word that names people, a "no", a
/// "perhaps". Read wide on purpose: every caller DROPS a value when the answer is yes, so a word read too widely costs a value
/// and a word missed keeps a wrong one. Words are compared as <see cref="PlaceSaidClassifier.Normalize"/> writes them, so long
/// and short vowels need no listing ("पुरूष" = "पुरुष").
/// </summary>
public static class SpokenPlanWords
{
    // "बायका", "बायकांनी", "गड्याला", "माणसं", "बाप्ये", "मुलं": the start of a word that names people.
    private static readonly string[] PeopleStarts = Folded(
        "बायक", "बाया", "बायां", "बाई", "महिल", "स्त्री", "पुरुष", "पुरष", "पुरुश", "गड्य", "गडय", "मानस", "लोक", "जण", "कामगार",
        "कामकर", "कामवाल", "बाप्य", "पोर", "मुल", "आदमी", "औरत", "मर्द", "व्यक्ती", "इसम", "मंडळ", "टोळ", "मुकादम", "मुकदम",
        "ड्रायव", "डायव", "ऑपरेटर", "आपरेटर", "मिस्त्र", "गवंड", "कंत्राटदार", "गुत्तेदार", "सालदार", "नोकर", "लेबर", "लेडी", "जेंट",
        "वर्कर", "हेल्पर", "साथीदार", "तरुण", "म्हातार", "labour", "labor", "worker", "people", "person", "helper", "driver",
        "operator");

    // The same inside a longer word: "सालगडी", "शेतमजूर", "सगळेजण", "कितीजण".
    private static readonly string[] PeopleParts = Folded("गडी", "मजूर", "माणस", "माणूस", "ेजण", "वजण", "हीजण", "कीजण", "तीजण");

    private static readonly HashSet<string> PeopleWords = new(
        Folded(
            "जन", "जनं", "जनी", "जनांना", "जनांनी", "man", "men", "woman", "women", "lady", "ladies", "gent", "gents", "boy", "boys",
            "girl", "girls"),
        StringComparer.Ordinal);

    private static readonly string[] NoStarts = Folded("नाह", "नको", "नव्ह", "न्हा", "नस");

    private static readonly HashSet<string> NoWords = new(
        Folded(
            "न", "ना", "नो", "नै", "नका", "नकात", "नकं", "नगं", "नगो", "नाय", "नायत", "नाई", "नाईत", "नये", "नयेत", "रद्द", "बंद",
            "कॅन्सल", "कॅंसल", "not", "no", "never", "don", "dont", "cancel"),
        StringComparer.Ordinal);

    // A doubt, a choice, a guess, a limit or a shortfall: the number beside it is not the number of the crew.
    private static readonly string[] PerhapsStarts = Folded("कदाचित", "बहुतेक", "बहुधा", "अंदाज", "साधारण", "शक्य", "एखाद", "वाटत", "approx");

    private static readonly HashSet<string> PerhapsWords = new(
        Folded(
            "किंवा", "अथवा", "सुमारे", "जवळपास", "जवळजवळ", "आसपास", "किमान", "कमाल", "निदान", "फारतर", "जर", "तर", "लागल्यास", "कमी",
            "कमीत", "शायद", "अगर", "or", "maybe", "perhaps", "about", "if"),
        StringComparer.Ordinal);

    /// <summary>The words of a text, as compared.</summary>
    public static string[] Of(string? text) => PlaceSaidClassifier.Normalize(text).Split(' ', StringSplitOptions.RemoveEmptyEntries);

    /// <summary>Does any of these words name people, one or many?</summary>
    public static bool NamePeople(string? words) => Of(words).Any(word =>
        PeopleWords.Contains(word) || StartsWithAny(word, PeopleStarts) || PeopleParts.Any(part => word.Contains(part, StringComparison.Ordinal)));

    /// <summary>Is there a "no" in these words ("नको", "लागणार नाहीत", "बोलवू नका")?</summary>
    public static bool SayNo(string? words) => Of(words).Any(word => NoWords.Contains(word) || StartsWithAny(word, NoStarts));

    /// <summary>Is there a "perhaps", an "or", a guess or a limit in these words ("कदाचित", "किंवा", "किमान")?</summary>
    public static bool SayPerhaps(string? words) => Of(words).Any(word => PerhapsWords.Contains(word) || StartsWithAny(word, PerhapsStarts));

    internal static string[] Folded(params string[] forms) => forms.Select(PlaceSaidClassifier.Normalize).ToArray();

    private static bool StartsWithAny(string word, string[] starts) => starts.Any(start => word.StartsWith(start, StringComparison.Ordinal));
}
