using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.UseCases.Logs.Content;

namespace ShramSafal.Infrastructure.AI;

/// <summary>
/// PLR lane AI-PARSE-FIX - a future task is not work done. The founder's real log (2026-11-20 23:08) said "... खालच्या पानांवर थोडी
/// भुरी दिसत आहे, त्यासाठी उद्या board तयार करायचा आहे आणि खुरपणी पण करायची आहे" (weeding is still to be done) and the model stored
/// weeding BOTH as a plannedTask and as a COMPLETED <c>cropActivities</c> row, so the day counted work nobody had done yet.
///
/// <para>When an activity's OWN words (its <c>sourceText</c>, the phrase the model says it extracted it from) are future tense and carry
/// no past-tense execution word, the item is tagged <see cref="PlannedOnlyMarker.Key"/> = true, and its <c>status</c> is set to
/// <c>pending</c> (a value every phone already parses) when the model gave none. Tagged, never deleted and never moved: a mechanical
/// check must not destroy what the model extracted (the provenance rule). A model's own explicit <c>status</c> is kept as it is.</para>
///
/// <para><b>Deliberately conservative.</b> A sentence that has BOTH a future form and a past execution word is left alone: "आज घड
/// बांधायचं काम झालं आणि शेंडा मारला" has "बांधायचं" (a future-looking form meaning "the work of tying") and "झालं" / "मारला", and it is work
/// done. An infinitive form ("...यचं", "...यची") counts as future only when "आहे" or "असेल" follows it (or it is the contracted "...यचंय"),
/// so a noun-like use is not read as intent. No future word, or any past word, means no tag: the guard only ever says "this is still to
/// do" when his words say so and nothing in them says it was done.</para>
/// </summary>
internal static partial class FutureTenseActivityGuard
{
    public static void Apply(JsonObject root)
    {
        if (root["cropActivities"] is not JsonArray activities)
        {
            return;
        }

        foreach (var node in activities)
        {
            if (node is not JsonObject activity ||
                activity[PlannedOnlyMarker.Key] is JsonValue existing && existing.TryGetValue<bool>(out var already) && already)
            {
                continue;
            }

            if (!IsFutureOnly(ReadString(activity["sourceText"])))
            {
                continue;
            }

            activity[PlannedOnlyMarker.Key] = true;
            if (ReadString(activity["status"]).Trim().Length == 0)
            {
                activity["status"] = "pending";
            }
        }
    }

    /// <summary>His words speak of work still to be done, and say nothing was done.</summary>
    internal static bool IsFutureOnly(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();
        return HasFutureForm(tokens, words) && !HasPastForm(tokens);
    }

    private static bool HasFutureForm(string[] tokens, string words)
    {
        for (var i = 0; i < tokens.Length; i++)
        {
            var token = tokens[i];
            if (FutureWords.Contains(token))
            {
                return true;
            }

            // "करायची आहे", "करायचं आहे", "करायचा आहे": the obligation form followed by "आहे" / "असेल". Without it the form is not read as intent.
            if (ObligationSuffixes.Any(suffix => token.EndsWith(suffix, StringComparison.Ordinal)) && i + 1 < tokens.Length && ObligationAuxiliaries.Contains(tokens[i + 1]))
            {
                return true;
            }

            // The contracted "करायचंय", "करायचीय": the auxiliary is inside the word.
            if (ContractedObligationSuffixes.Any(suffix => token.EndsWith(suffix, StringComparison.Ordinal)))
            {
                return true;
            }
        }

        return EnglishFuturePhrase().IsMatch(words);
    }

    private static bool HasPastForm(string[] tokens) => tokens.Any(PastWords.Contains);

    /// <summary>Do these words carry a past-tense execution word ("दिलं", "फवारलं", "झालं")? Used by <see cref="DoneWorkPlannedTaskGuard"/>.</summary>
    internal static bool SaysDone(string words) =>
        !string.IsNullOrWhiteSpace(words)
        && TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).Any(t => PastWords.Contains(t) || MoreDoneWords.Contains(t));

    /// <summary>
    /// Do these words say something did NOT happen ("पाणी दिलं नाही", "देता आले नाही", "झालं नव्हतं", "नको")? Review round 2, N1:
    /// a negated clause is never work done, whatever past-tense verb stands in it.
    /// </summary>
    /// <summary>
    /// Do these words say that WORK did not happen, or that PEOPLE did not come? A "not" that stands right after a work or
    /// coming verb: "पाणी दिलं नाही", "पाणी देता आले नाही", "काम झालं नाही", "मजूर आले नाहीत", "फवारणी झाली नव्हती". A "not" after a
    /// seeing or feeling verb ("रोग दिसला नाही", "फरक वाटला नाही", "जाणवलं नाही") says what he did not SEE - good news, never
    /// blocked work (CTO ruling, round 10) - and so does a "not" after any other word.
    /// </summary>
    internal static bool SaysWorkDidNotHappen(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        // Emphatic "-च" is dropped first: "आलेच नाहीत" is "आले नाहीत".
        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0)
            .Select(t => t.Length > 3 && t.EndsWith('च') ? t[..^1] : t).ToArray();
        for (var i = 0; i < tokens.Length; i++)
        {
            // "काम बंद होतं", "फवारणी बंद": work that was stopped. "फवारणी राहिली": work that was left undone.
            if (i > 0 && IsWorkNoun(tokens[i - 1]) && (tokens[i] == "बंद" || LeftUndoneWords.Contains(tokens[i])))
            {
                return true;
            }

            if (!NotWords.Contains(tokens[i]))
            {
                continue;
            }

            // The verb the "not" belongs to: right before it ("दिलं नाही"), or right after it ("नाही झाली").
            foreach (var at in new[] { i - 1, i + 1 })
            {
                if (at < 0 || at >= tokens.Length)
                {
                    continue;
                }

                var verb = tokens[at];
                if (SeeingWords.Contains(verb))
                {
                    continue;
                }

                // "देऊ शकलो नाही": could not.
                if (CouldWords.Contains(verb))
                {
                    return true;
                }

                if (!PastWords.Contains(verb) && !MoreDoneWords.Contains(verb))
                {
                    continue;
                }

                // What stands before the verb decides whose "not" it is.
                var before = at == i + 1 ? (i > 0 ? tokens[i - 1] : string.Empty) : (at > 0 ? tokens[at - 1] : string.Empty);

                // Weather that did not come is not work that did not happen: "पाऊस आला नाही", "पाऊस नाही झाला".
                if (WeatherWords.Contains(before))
                {
                    continue;
                }

                // A coming verb counts for PEOPLE not coming ("मजूर आले नाहीत", "कोणी आलं नाही") and for work he could not
                // do ("देता आले नाही"); nothing else that "did not come" is blocked work.
                if (ComingVerbs.Contains(verb)
                    && !(before.EndsWith("ता", StringComparison.Ordinal) || tokens.Any(t => PeopleWords.Any(p => t.StartsWith(p, StringComparison.Ordinal)))))
                {
                    continue;
                }

                return true;
            }
        }

        return false;
    }

    private static readonly HashSet<string> LeftUndoneWords = new(StringComparer.Ordinal)
    {
        "राहिली", "राहिलं", "राहिला", "राहिले", "राहिल्या", "थांबली", "थांबलं", "थांबला", "थांबवली", "थांबवलं", "थांबवला",
    };

    private static readonly HashSet<string> CouldWords = new(StringComparer.Ordinal)
    {
        "शकलो", "शकले", "शकला", "शकली", "शकलं", "शकलोत", "जमलं", "जमले", "जमला", "जमली",
    };

    private static readonly HashSet<string> ComingVerbs = new(StringComparer.Ordinal)
    {
        "आला", "आली", "आलं", "आले", "आल्या", "गेला", "गेली", "गेलं", "गेले",
    };

    private static readonly HashSet<string> WeatherWords = new(StringComparer.Ordinal)
    {
        "पाऊस", "पावसाळा", "वारा", "ऊन", "थंडी", "धुकं", "धुके", "दव", "गारपीट", "गारा", "ढग", "वादळ",
    };

    private static readonly string[] PeopleWords =
        ["मजूर", "मजुर", "गडी", "गड्या", "बायका", "बाया", "माणसं", "माणसे", "माणूस", "लोक", "कोणी", "कामगार", "जण", "ड्रायव्हर", "मुकादम"];

    private static readonly HashSet<string> SeeingWords = new(StringComparer.Ordinal)
    {
        "दिसला", "दिसलं", "दिसली", "दिसले", "दिसल्या", "वाटला", "वाटलं", "वाटली", "वाटले", "जाणवला", "जाणवलं", "जाणवली", "जाणवले",
        "आढळला", "आढळलं", "आढळली", "आढळले", "सापडला", "सापडलं", "सापडली", "सापडले",
    };

    internal static bool SaysNot(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        // Round 12 (G-0018: "डीएपी चोवीस नाय पंचवीस किलो टाकलं"): a "not" between two numbers corrects the number he just
        // said ("twenty-four, no, twenty-five"). It does not say the work did not happen.
        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();
        for (var i = 0; i < tokens.Length; i++)
        {
            if (NotWords.Contains(tokens[i])
                && !(i > 0 && i + 1 < tokens.Length && SaidNumbers.ValueOf(tokens[i - 1]) is not null && SaidNumbers.ValueOf(tokens[i + 1]) is not null))
            {
                return true;
            }
        }

        return false;
    }

    // "परवा" is the day after tomorrow AND the day before yesterday; "काल" is yesterday (and, in some speech, tomorrow).
    private static readonly HashSet<string> DayWordsThatCanBePast = new(StringComparer.Ordinal)
    {
        "परवा", "परवाच", "परवाला", "काल", "कालच",
    };

    /// <summary>
    /// CTO ruling, round 12 (G-0061): a day word that can be past, in a clause that says the work was done ("परवा माणिक
    /// चमनला फवारणी केली"), tells WHEN he did it. It is never a due date. Exposed for the tests.
    /// </summary>
    internal static bool IsThePastDayOfDoneWork(string dayWords, string clause)
    {
        if (string.IsNullOrWhiteSpace(dayWords) || string.IsNullOrWhiteSpace(clause))
        {
            return false;
        }

        var days = TokenSplit().Split(dayWords.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();
        return days.Length > 0 && days.All(DayWordsThatCanBePast.Contains)
               && TokenSplit().Split(clause.ToLowerInvariant()).Any(days.Contains)
               && SaysWorkDone(clause);
    }

    /// <summary>
    /// Do these words carry ANY sign of work still to come? Wider than <see cref="IsFutureOnly"/> on purpose: the obligation form
    /// counts with or without "आहे" ("उद्या खत टाकायचे", "फवारणी करायची राहिली"), and so do the plain later-day words. Used where a
    /// wrong "no" would hide a real plan.
    /// </summary>
    internal static bool SaysStillToDo(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();

        // Round 12 (G-0061, G-0018): next to a completed work verb, "परवा" is the day he DID it. It is read out of the words
        // before they are searched for a sign of work to come; any other sign in them ("... उद्या परत करायची") still counts.
        if (tokens.Any(DayWordsThatCanBePast.Contains) && SaysWorkDone(words))
        {
            tokens = tokens.Where(t => !DayWordsThatCanBePast.Contains(t)).ToArray();
            words = string.Join(' ', tokens);
        }

        return HasFutureForm(tokens, words)
               || tokens.Any(t => LaterWords.Contains(t)
                                  || ConditionalWords.Contains(t)
                                  || WillVerbs.Contains(t)
                                  || LetUsVerbs.Contains(t)
                                  || ObligationSuffixes.Any(suffix => t.EndsWith(suffix, StringComparison.Ordinal))
                                  || ContractedObligationSuffixes.Any(suffix => t.EndsWith(suffix, StringComparison.Ordinal))
                                  || WillSuffixes.Any(suffix => t.Length > suffix.Length + 1 && t.EndsWith(suffix, StringComparison.Ordinal)));
    }

    private static string ReadString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s : string.Empty;

    // Words and suffixes are matched on whole tokens (letters, combining marks and digits), never on \b: .NET's \w leaves out the
    // Devanagari vowel signs, so a word boundary would cut a Marathi word in the middle.
    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex TokenSplit();

    [GeneratedRegex(@"\b(?:need to|needs to|have to|has to|going to|will)\b", RegexOptions.IgnoreCase)]
    private static partial Regex EnglishFuturePhrase();

    private static readonly HashSet<string> FutureWords = new(StringComparer.Ordinal)
    {
        // the prompt's own future words (AiPromptBuilder: "करायचं/द्यायचं/आणायचं/पाहिजे/उद्या") that stand on their own
        "उद्या", "पाहिजे", "पाहिजेत", "हवं", "हवे", "हवी", "हवा", "लागेल", "लागतील", "करणार", "करणारे",
        "tomorrow", "tmrw", "gonna",
    };

    /// <summary>
    /// CTO ruling, round 4 (R1): does this clause look AHEAD in any way? Wider again than <see cref="SaysStillToDo"/>, and used
    /// only to decide that a planned task which quotes him must NOT be tagged as done. Beyond the future and obligation forms it
    /// counts an order to himself or to a worker ("DAP मागव", "मजूर बोलवा"), a third-person future ("ट्रॅक्टर येईल", "पाऊस पडेल"), and
    /// a day or time still to come ("सोमवारी", "दोन दिवसांनी", "नंतर", "पाऊस गेल्यावर"). A wrong "yes" here only keeps a reminder.
    /// </summary>
    internal static bool LooksAhead(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        if (SaysStillToDo(words))
        {
            return true;
        }

        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();
        if (tokens.Any(t => Orders.Contains(t)
                            || ComingTimes.Contains(t)
                            || IsNecessityForm(t)
                            || t.Length > 5 && t.EndsWith("ल्यावर", StringComparison.Ordinal)
                            || IsThirdPersonFuture(t)))
        {
            return true;
        }

        // A date or a time of day with NO past word is a plan (review of rounds 7-10, T4): "पंधरा तारखेला छाटणी", "संध्याकाळी
        // फवारणी", "रात्री पाणी". With a past word it is when he did it: "सकाळी पाणी दिलं".
        return tokens.Any(t => DatesAndTimesOfDay.Contains(t)) && !tokens.Any(TellsWhatHappenedOrIs);
    }

    /// <summary>
    /// A word that makes the clause a report, not a plan: a past word, a seeing word, a verb of what the crop or the weather
    /// did ("पडला", "फुटली", "सुकलं"), or "is / are" ("रात्री थंडी आहे"). Used only to decide that a date or time of day is NOT a
    /// sign of intent. A fixed list, never a word ending: "-ला" is also "to" ("उसाला", "तारखेला").
    /// </summary>
    private static bool TellsWhatHappenedOrIs(string token) =>
        PastWords.Contains(token) || MoreDoneWords.Contains(token) || SeeingWords.Contains(token) || StateWords.Contains(token)
        || HappenedToTheCropWords.Contains(token);

    private static readonly HashSet<string> StateWords = new(StringComparer.Ordinal) { "आहे", "आहेत", "असते", "असतो", "असतं" };

    private static readonly HashSet<string> HappenedToTheCropWords = new(StringComparer.Ordinal)
    {
        "पडला", "पडली", "पडलं", "पडले", "पडल्या", "वाढला", "वाढली", "वाढलं", "वाढले", "सुकला", "सुकली", "सुकलं", "सुकले",
        "फुटला", "फुटली", "फुटलं", "फुटले", "तडकला", "तडकली", "तडकलं", "तडकले", "साचला", "साचली", "साचलं", "गळला", "गळली",
        "गळलं", "गळले", "जळला", "जळली", "जळलं", "जळले", "उगवला", "उगवली", "उगवलं", "फुलला", "फुलली", "फुललं", "थांबला", "थांबली",
        "थांबलं", "कमी", "जास्त",
    };

    private static readonly HashSet<string> DatesAndTimesOfDay = new(StringComparer.Ordinal)
    {
        "तारखेला", "तारखेस", "तारखेपर्यंत", "तारखेनंतर", "तारीख", "संध्याकाळी", "सायंकाळी", "रात्री", "सकाळी", "दुपारी", "पहाटे",
    };

    /// <summary>
    /// Does this clause say WORK was done? A work verb in the past ("पाणी दिलं", "सल्फर फवारलं", "तण काढलं"), or a work noun
    /// that "happened" ("फवारणी झाली", "छाटणी झाली", "काम झालं"). Narrower than <see cref="SaysDone"/> on purpose (review of rounds
    /// 7-10, T1): "भुरी आली", "थंडी जास्त होती", "फूट चांगली आली आहे", "सव्वाशे रुपये लागले" are past tense and are NOT work - a task
    /// made up from them is not "work he said was done", and no done row may be written for it.
    /// </summary>
    internal static bool SaysWorkDone(string words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return false;
        }

        var tokens = TokenSplit().Split(words.ToLowerInvariant()).Where(t => t.Length > 0).ToArray();
        for (var i = 0; i < tokens.Length; i++)
        {
            if (WorkVerbs.Contains(tokens[i]) || i > 0 && HappenedWords.Contains(tokens[i]) && IsWorkNoun(tokens[i - 1]))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>"फवारणी", "छाटणी", "खुरपणी", "बांधणी" (the -णी nouns of doing) and the few others: a name for work.</summary>
    internal static bool IsWorkNoun(string token) =>
        token.Length >= 4 && token.EndsWith("णी", StringComparison.Ordinal) && token != "पाणी" || OtherWorkNouns.Contains(token);

    private static readonly HashSet<string> OtherWorkNouns = new(StringComparer.Ordinal)
    {
        "काम", "कामं", "लागवड", "मशागत", "सिंचन", "ड्रेंचिंग", "स्प्रे", "थिनिंग", "डिपिंग", "पेस्टिंग", "गर्डलिंग", "तोडा",
    };

    private static readonly HashSet<string> HappenedWords = new(StringComparer.Ordinal)
    {
        "झाली", "झालं", "झाला", "झाले", "झाल्या", "उरकली", "उरकलं", "उरकला", "उरकले", "संपली", "संपलं", "संपला",
    };

    // The verbs of doing farm work, past tense, every gender and number. NOT here: आला / आली (came), झाली alone (happened),
    // होती (was), गेली (went), लागले (was needed), संपलं (ran out) - those also tell what he saw.
    private static readonly HashSet<string> WorkVerbs = new(StringComparer.Ordinal)
    {
        "केले", "केली", "केलं", "केला", "केल्या", "दिले", "दिली", "दिलं", "दिला", "दिल्या", "दिलेत",
        "मारले", "मारली", "मारलं", "मारला", "मारल्या", "टाकले", "टाकली", "टाकलं", "टाकला", "टाकल्या",
        "लावले", "लावली", "लावलं", "लावला", "लावल्या", "काढले", "काढली", "काढलं", "काढला", "काढल्या",
        "फवारले", "फवारली", "फवारलं", "फवारला", "फवारल्या", "छाटले", "छाटली", "छाटलं", "छाटला",
        "भरले", "भरली", "भरलं", "भरला", "सोडले", "सोडली", "सोडलं", "सोडला", "धरले", "धरली", "धरलं", "धरला",
        "बांधले", "बांधली", "बांधलं", "बांधला", "कापले", "कापली", "कापलं", "कापला", "तोडले", "तोडली", "तोडलं", "तोडला",
        "खुरपले", "खुरपलं", "खुरपली", "नांगरले", "नांगरलं", "नांगरली", "पेरले", "पेरलं", "पेरली", "पेरला",
        "वापरले", "वापरली", "वापरलं", "वापरला", "उरकले", "उरकलं", "उरकली", "उरकला", "घेतले", "घेतली", "घेतलं", "घेतला",
        "did", "done", "completed", "finished", "applied", "sprayed",
    };

    /// <summary>
    /// "येईल", "होईल", "पडेल", "येतील", "करतील": he / it / they will. A FIXED list of verb forms, never "any word ending in
    /// -ेल / -ईल / -तील" (review round 4, S4): a product ("इथरेल", "डिझेल") and a place word ("बागेतील") end the same way.
    /// </summary>
    private static bool IsThirdPersonFuture(string token) => ThirdPersonFutures.Contains(token);

    /// <summary>
    /// "द्यावं (लागेल)", "करावं", "टाकावी", "करायला (हवी)": it ought to be done (round 9). Words of five letters and more, so "नावं"
    /// (names) and "गावं" (villages) are not read as a necessity. "पाहिजे", "हवं", "लागेल" are already future words.
    /// </summary>
    private static bool IsNecessityForm(string token) =>
        token.Length >= 5 && NecessitySuffixes.Any(suffix => token.EndsWith(suffix, StringComparison.Ordinal));

    private static readonly string[] NecessitySuffixes = ["ावं", "ावे", "ावी", "ावा", "ाव्या", "ावेत", "ायला"];

    private static readonly HashSet<string> ThirdPersonFutures = new(StringComparer.Ordinal)
    {
        "येईल", "येतील", "होईल", "होतील", "जाईल", "जातील", "देईल", "देतील", "घेईल", "घेतील", "नेईल", "नेतील",
        "करेल", "करील", "करतील", "पडेल", "पडतील", "मिळेल", "मिळतील", "लागेल", "लागतील", "आणेल", "आणतील", "टाकेल", "टाकतील",
        "फवारेल", "फवारतील", "मारेल", "मारतील", "लावेल", "लावतील", "काढेल", "काढतील", "सोडेल", "सोडतील", "संपेल", "संपतील",
        "थांबेल", "निघेल", "पोहोचेल", "पोचेल", "चालेल", "वाढेल", "सुकेल", "पिकेल", "फुटेल", "उघडेल", "भरेल", "बसेल", "सांगेल",
        "पाठवेल", "पाठवतील", "बोलवेल", "होणार", "येणार",
    };

    // An order: the bare verb and its polite form. "कर" and "दे" are also ordinary words; counting them only keeps a reminder.
    private static readonly HashSet<string> Orders = new(StringComparer.Ordinal)
    {
        "मागव", "मागवा", "आण", "आणा", "बोलव", "बोलवा", "बोलाव", "बोलवा", "कर", "करा", "दे", "द्या", "टाक", "टाका", "लाव", "लावा",
        "मार", "मारा", "फवार", "घे", "घ्या", "सोड", "सोडा", "काढ", "काढा", "बांध", "बांधा", "भर", "भरा", "पाठव", "पाठवा", "ठेव",
        "ठेवा", "बघ", "बघा", "सांग", "सांगा", "विचार", "विचारा",
    };

    private static readonly HashSet<string> ComingTimes = new(StringComparer.Ordinal)
    {
        "सोमवारी", "मंगळवारी", "बुधवारी", "गुरुवारी", "शुक्रवारी", "शनिवारी", "रविवारी", "सोमवार", "मंगळवार", "बुधवार", "गुरुवार",
        "शुक्रवार", "शनिवार", "रविवार", "दिवसांनी", "आठवड्याने", "महिन्याने", "नंतर", "पुढे",
    };

    private static readonly HashSet<string> LaterWords = new(StringComparer.Ordinal)
    {
        "परवा", "नंतर", "पुढच्या", "पुढील", "येत्या", "बाकी", "राहिलं", "राहिले", "राहिली", "राहिला", "लागणार", "आणायचं", "आणायचे",
        "later", "next", "pending",
    };

    // "जर ..." opens a condition. Deliberately NOT here (review round 2, N5): "की" (it also means "or" and "that"; a real
    // condition ends in a verb the lists below already know: "पाऊस गेला की फवारणी करू"), and "दिवसात" / "दिवसांनी" / "झाल्यावर",
    // which stand just as often in a sentence about work done ("दोन दिवसात छाटणी झाली").
    private static readonly HashSet<string> ConditionalWords = new(StringComparer.Ordinal)
    {
        "जर", "if",
    };

    private static readonly HashSet<string> NotWords = new(StringComparer.Ordinal)
    {
        "नाही", "नाहीत", "नाहीये", "नाय", "नव्हतं", "नव्हते", "नव्हता", "नव्हती", "नव्हत्या", "नको", "नकोत", "नये",
        "not", "no", "didn't", "never",
    };

    // Past-tense words the done-work reading needs beyond the execution verbs above: money and material that "went" or "was
    // needed" ("सव्वाशे रुपये लागले", "डिझेल दहा लिटर लागलं"), and more of the everyday verbs. Used by SaysDone only, so the older
    // future-task guard for crop activities reads exactly what it read before.
    private static readonly HashSet<string> MoreDoneWords = new(StringComparer.Ordinal)
    {
        "लागले", "लागलं", "लागली", "लागला", "आणले", "आणलं", "आणली", "आणला", "आणल्या", "मारल्या", "टाकल्या", "फवारल्या", "दिलेत",
        "भरले", "भरलं", "भरली", "भरला", "मिळाले", "मिळालं", "मिळाली", "संपले", "संपलं", "संपली", "संपला", "तोडले", "तोडलं", "तोडली",
        "विकले", "विकलं", "विकली", "विकला", "पाठवले", "पाठवलं", "छाटले", "छाटलं", "छाटली", "नांगरले", "नांगरलं", "खुरपले", "खुरपलं",
        "पेरले", "पेरलं", "पेरली", "पेरला", "चाललं",
    };

    // "करीन", "देईन": I will. And "करतो", "टाकते": the present said for what he is about to do. Whole words only: a suffix
    // rule would catch "जमीन", "मशीन", "होते".
    private static readonly HashSet<string> WillVerbs = new(StringComparer.Ordinal)
    {
        "करीन", "टाकीन", "देईन", "घेईन", "मारीन", "फवारीन", "लावीन", "आणीन", "सोडीन", "बघीन", "पाहीन", "येईन", "जाईन", "बोलवीन",
        "करतो", "करते", "करतोय", "करतेय", "टाकतो", "टाकते", "देतो", "देते", "मारतो", "मारते", "फवारतो", "फवारते", "लावतो", "लावते",
        "घेतो", "घेते", "आणतो", "आणते", "सोडतो", "सोडते", "बघतो", "बघते", "पाहतो", "पाहते", "बोलवतो", "बोलवते",
    };

    // "करू", "टाकू", "देऊ", "घेऊ": let us / we will. A fixed list of verbs, never "any word ending in ू" (review round 2, N5): a
    // name ends the same way (राजू, बाळू, बापू, पिंटू), and so do चालू, सुरू, लिंबू, गहू.
    private static readonly HashSet<string> LetUsVerbs = new(StringComparer.Ordinal)
    {
        "करू", "करूया", "टाकू", "देऊ", "घेऊ", "मारू", "फवारू", "लावू", "आणू", "सोडू", "बघू", "पाहू", "काढू", "बांधू", "छाटू", "भरू",
        "बोलवू", "बोलावू", "मागवू", "मागवूया", "खुरपू", "तोडू", "नेऊ", "येऊ", "जाऊ", "ठेवू", "पाठवू", "विकू", "कापू", "धुवू", "नांगरू", "उरकू",
    };

    // "करणार", "टाकणार", "देणार": the plain future. Checked as a word ending, on words longer than the ending itself.
    private static readonly string[] WillSuffixes = ["णार", "णारे", "णारा", "णारी"];

    private static readonly string[] ObligationSuffixes = ["ायचं", "ायचे", "ायची", "ायचा", "ायच्या"];

    private static readonly string[] ContractedObligationSuffixes = ["ायचंय", "ायचेय", "ायचीय", "ायचाय"];

    private static readonly HashSet<string> ObligationAuxiliaries = new(StringComparer.Ordinal)
    {
        "आहे", "आहेत", "असेल", "असतील",
    };

    // Common execution verbs, past tense, every gender and number the farmers' sentences use. "होतं" is here on purpose: "करायचं
    // होतं" is an intention that is already over, which this guard does not call "still to do".
    private static readonly HashSet<string> PastWords = new(StringComparer.Ordinal)
    {
        "केले", "केली", "केलं", "केला", "केल्या", "झाले", "झाली", "झालं", "झाला", "झाल्या",
        "दिले", "दिली", "दिलं", "दिला", "दिल्या", "वापरले", "वापरली", "वापरलं", "वापरला",
        "मारले", "मारली", "मारलं", "मारला", "टाकले", "टाकली", "टाकलं", "टाकला", "सोडले", "सोडली", "सोडलं", "सोडला",
        "फवारले", "फवारली", "फवारलं", "फवारला", "लावले", "लावली", "लावलं", "लावला", "बांधले", "बांधली", "बांधलं", "बांधला",
        "कापले", "कापली", "कापलं", "कापला", "काढले", "काढली", "काढलं", "काढला", "घेतले", "घेतली", "घेतलं", "घेतला",
        "चालले", "चालली", "चालला", "गेले", "गेली", "गेलं", "गेला", "आले", "आली", "आलं", "आला",
        "होते", "होती", "होतं", "होता", "उरकले", "उरकलं", "उरकली", "उरकला",
        "did", "done", "completed", "finished", "was", "were", "had", "applied", "sprayed",
    };
}
