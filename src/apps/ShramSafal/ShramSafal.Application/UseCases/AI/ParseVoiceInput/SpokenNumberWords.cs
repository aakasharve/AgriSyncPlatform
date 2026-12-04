// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.5; doctrine P4)
namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// The number words a farmer says, in one place: the AI edge reads amounts with this table (<c>SaidNumbers</c>), and the
/// spoken-plan and correction checks ask whether some words hold a number at all.
/// </summary>
public static class SpokenNumberWords
{
    public static IReadOnlyDictionary<string, decimal> Values { get; } = new Dictionary<string, decimal>(StringComparer.Ordinal)
    {
        ["पाव"] = 0.25m,
        ["अर्धा"] = 0.5m,
        ["अर्धी"] = 0.5m,
        ["अर्धे"] = 0.5m,
        ["पाऊण"] = 0.75m,
        ["दीड"] = 1.5m,
        ["अडीच"] = 2.5m,
        ["सव्वा"] = 1.25m,
        ["एक"] = 1,
        ["दोन"] = 2,
        ["तीन"] = 3,
        ["चार"] = 4,
        ["पाच"] = 5,
        ["सहा"] = 6,
        ["सात"] = 7,
        ["आठ"] = 8,
        ["नऊ"] = 9,
        ["दहा"] = 10,
        ["अकरा"] = 11,
        ["बारा"] = 12,
        ["तेरा"] = 13,
        ["चौदा"] = 14,
        ["पंधरा"] = 15,
        ["सोळा"] = 16,
        ["सतरा"] = 17,
        ["अठरा"] = 18,
        ["एकोणीस"] = 19,
        ["वीस"] = 20,
        ["एकवीस"] = 21,
        ["बावीस"] = 22,
        ["तेवीस"] = 23,
        ["चोवीस"] = 24,
        ["पंचवीस"] = 25,
        ["सव्वीस"] = 26,
        ["सत्तावीस"] = 27,
        ["अठ्ठावीस"] = 28,
        ["एकोणतीस"] = 29,
        ["तीस"] = 30,
        ["एकतीस"] = 31,
        ["बत्तीस"] = 32,
        ["तेहतीस"] = 33,
        ["चौतीस"] = 34,
        ["पस्तीस"] = 35,
        ["छत्तीस"] = 36,
        ["सदतीस"] = 37,
        ["अडतीस"] = 38,
        ["एकोणचाळीस"] = 39,
        ["चाळीस"] = 40,
        ["एक्केचाळीस"] = 41,
        ["बेचाळीस"] = 42,
        ["त्रेचाळीस"] = 43,
        ["चव्वेचाळीस"] = 44,
        ["पंचेचाळीस"] = 45,
        ["सेहेचाळीस"] = 46,
        ["सत्तेचाळीस"] = 47,
        ["अठ्ठेचाळीस"] = 48,
        ["एकोणपन्नास"] = 49,
        ["पन्नास"] = 50,
        ["एक्कावन्न"] = 51,
        ["बावन्न"] = 52,
        ["त्रेपन्न"] = 53,
        ["चोपन्न"] = 54,
        ["पंचावन्न"] = 55,
        ["छप्पन्न"] = 56,
        ["सत्तावन्न"] = 57,
        ["अठ्ठावन्न"] = 58,
        ["एकोणसाठ"] = 59,
        ["साठ"] = 60,
        ["एकसष्ट"] = 61,
        ["बासष्ट"] = 62,
        ["त्रेसष्ट"] = 63,
        ["चौसष्ट"] = 64,
        ["पासष्ट"] = 65,
        ["सहासष्ट"] = 66,
        ["सदुसष्ट"] = 67,
        ["अडुसष्ट"] = 68,
        ["एकोणसत्तर"] = 69,
        ["सत्तर"] = 70,
        ["एकाहत्तर"] = 71,
        ["बाहत्तर"] = 72,
        ["त्र्याहत्तर"] = 73,
        ["चौऱ्याहत्तर"] = 74,
        ["पंचाहत्तर"] = 75,
        ["शहात्तर"] = 76,
        ["सत्त्याहत्तर"] = 77,
        ["अठ्ठ्याहत्तर"] = 78,
        ["एकोणऐंशी"] = 79,
        ["ऐंशी"] = 80,
        ["एक्क्याऐंशी"] = 81,
        ["ब्याऐंशी"] = 82,
        ["त्र्याऐंशी"] = 83,
        ["चौऱ्याऐंशी"] = 84,
        ["पंच्याऐंशी"] = 85,
        ["शहाऐंशी"] = 86,
        ["सत्त्याऐंशी"] = 87,
        ["अठ्ठ्याऐंशी"] = 88,
        ["एकोणनव्वद"] = 89,
        ["नव्वद"] = 90,
        ["एक्क्याण्णव"] = 91,
        ["ब्याण्णव"] = 92,
        ["त्र्याण्णव"] = 93,
        ["चौऱ्याण्णव"] = 94,
        ["पंच्याण्णव"] = 95,
        ["शहाण्णव"] = 96,
        ["सत्त्याण्णव"] = 97,
        ["अठ्ठ्याण्णव"] = 98,
        ["नव्व्याण्णव"] = 99,
        ["शंभर"] = 100,
        ["हजार"] = 1000,
        ["लाख"] = 100000,
        // the collective forms the farmers use for a count that is exactly that many ("तिन्ही प्लॉट", "दोघे")
        ["दोघे"] = 2,
        ["दोघं"] = 2,
        ["दोघी"] = 2,
        ["दोन्ही"] = 2,
        ["तिघे"] = 3,
        ["तिघं"] = 3,
        ["तिघी"] = 3,
        ["तिन्ही"] = 3,
        ["चौघे"] = 4,
        ["चौघं"] = 4,
        ["चौघी"] = 4,
        ["चारही"] = 4,
        ["पाचही"] = 5,
        ["one"] = 1,
        ["two"] = 2,
        ["three"] = 3,
        ["four"] = 4,
        ["five"] = 5,
        ["six"] = 6,
        ["seven"] = 7,
        ["eight"] = 8,
        ["nine"] = 9,
        ["ten"] = 10,
        ["hundred"] = 100,
        ["thousand"] = 1000,
    };

    private static readonly string[] CollectiveStems = ["दोघ", "तिघ", "चौघ"];

    private static readonly string[] Fractions = SpokenPlanWords.Folded("साडे", "सव्वा", "पावणे");

    // Forms of a number the amount table does not list: odd and spoken spellings, "one" in its other shape, a half said apart,
    // and the Hindi and English number words a mixed sentence brings. Long and short vowels need no listing ("तिन" = "तीन").
    private static readonly string[] OtherForms =
    [
        "एका", "येक", "यक", "दोण", "दोनं", "तिण", "च्यार", "पांच", "साहा", "आट", "दाहा", "शंबर", "साडे", "पावणे", "डझन",
        "दो", "छह", "छः", "छे", "नौ", "दस", "बीस", "वन", "टू", "थ्री", "फोर", "फाइव", "फाइव्ह", "सिक्स", "सेव्हन", "सेवन", "एट",
        "नाइन", "टेन", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
        "twenty", "thirty", "forty", "fifty", "dozen", "couple", "half",
    ];

    private static readonly string[] Numbers = SpokenPlanWords.Folded([.. Values.Keys, .. OtherForms]);

    private static readonly HashSet<string> Endings = new(
        SpokenPlanWords.Folded(
            "", "ही", "च", "ला", "ने", "नी", "त", "चा", "ची", "चे", "चं", "च्या", "ेक", "ाच", "ाला", "ाने", "ात", "ां", "ांना", "ांनी",
            "ांच्या", "पर्यंत", "पासून", "वाजता", "दा", "दाच", "वेळा"),
        StringComparer.Ordinal);

    /// <summary>
    /// Do these words hold a number of any kind: a figure, a number word (in any listed spelling, bare, with a short ending, with
    /// "शे" or "जण" after it) or a "दोघ / तिघ / चौघ" word? Reads wide on purpose: every caller DROPS a value when the answer is
    /// yes.
    /// </summary>
    public static bool AnyIn(string? words) => SpokenPlanWords.Of(words).Any(IsANumber);

    private static bool IsANumber(string word)
    {
        if (word.Any(char.IsDigit) || CollectiveStems.Any(s => word.StartsWith(s, StringComparison.Ordinal)))
        {
            return true;
        }

        var prefix = Fractions.FirstOrDefault(f => word.Length > f.Length && word.StartsWith(f, StringComparison.Ordinal));
        var bare = prefix is null ? word : word[prefix.Length..];
        return Numbers.Any(number => bare.StartsWith(number, StringComparison.Ordinal) && IsAnEnding(bare[number.Length..]));
    }

    private static bool IsAnEnding(string rest) =>
        Endings.Contains(rest) || rest.StartsWith("शे", StringComparison.Ordinal) || rest.StartsWith("जण", StringComparison.Ordinal);
}
