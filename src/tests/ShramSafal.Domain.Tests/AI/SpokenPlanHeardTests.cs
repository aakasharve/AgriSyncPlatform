// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - a spoken PLAN carries the place, the person and the headcount he said,
// and nothing he did not say (doctrine P4). The phone reads plannedTasks[].placeWords / assigneeWords / headcount.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class SpokenPlanHeardTests
{
    private const string PlanWords = "उद्या विहिरीजवळ रमेशने चार बायका लावून खुरपणी करायची आहे";
    private static readonly string[] PlanKeys = ["placeWords", "assigneeWords", "headcount"];

    /// <summary>One planned task through the real normaliser. No plot, no crop, nothing picked: the plan mic sends none.</summary>
    private static JsonObject Plan(string transcript, string extraKeys) => PlanFrom(transcript, transcript, extraKeys);

    /// <summary>The same, with the words the task quotes (<paramref name="sourceText"/>; null = the task quotes nothing).</summary>
    private static JsonObject PlanFrom(string transcript, string? sourceText, string extraKeys)
    {
        var quote = sourceText is null ? string.Empty : $$""","sourceText":{{JsonSerializer.Serialize(sourceText)}}""";
        var raw = $$"""{"dayOutcome":"NO_WORK_PLANNED","plannedTasks":[{"title":"खुरपणी करणे","dueHint":"उद्या"{{quote}}{{extraKeys}}}]}""";
        var root = JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();
        return Assert.Single(root["plannedTasks"]!.AsArray())!.AsObject();
    }

    private static void AssertRefused(JsonObject task, string key)
    {
        Assert.False(task.ContainsKey(key), $"{key} was kept: {task[key]?.ToJsonString()}");
        Assert.Equal([key], Removed(task));
        Assert.Equal("खुरपणी करणे", Text(task, "title")); // the task is never removed
    }

    private static string? Text(JsonObject task, string key) => task[key]?.GetValue<string>();

    private static string[] Removed(JsonObject task) =>
        task["unsaidRemoved"] is JsonArray removed
            ? removed.Select(n => n!.GetValue<string>()).Order(StringComparer.Ordinal).ToArray()
            : [];

    [Fact]
    public void The_place_the_person_and_the_headcount_he_said_stay_on_the_plan()
    {
        var task = Plan(PlanWords, ""","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","headcount":4""");

        Assert.Equal("विहिरीजवळ", Text(task, "placeWords"));
        Assert.Equal("रमेश", Text(task, "assigneeWords")); // said as "रमेशने": the name begins the word he said
        Assert.Equal(4, task["headcount"]!.GetValue<int>());
        Assert.Empty(Removed(task));
    }

    [Fact]
    public void A_place_a_person_and_a_number_he_did_not_say_are_dropped_and_the_task_stays()
    {
        var task = Plan(PlanWords, ""","placeWords":"द्राक्ष 2","assigneeWords":"सुरेश","headcount":6""");

        Assert.All(PlanKeys, key => Assert.False(task.ContainsKey(key), key));
        Assert.Equal("खुरपणी करणे", Text(task, "title"));
        Assert.Equal("उद्या", Text(task, "dueHint"));
        Assert.Equal(PlanWords, Text(task, "sourceText"));
        Assert.Equal(PlanKeys.Order(StringComparer.Ordinal), Removed(task)); // the server says what it refused
    }

    [Theory]
    [InlineData("उद्या खत कमी टाकायचं आहे", "मी")] // the end of "कमी"
    [InlineData("उद्या रमेश खुरपणी करणार आहे", "मेश")] // the end of "रमेश"
    public void Letters_from_the_middle_of_a_word_are_not_his_words(string transcript, string assignee)
    {
        var task = Plan(transcript, $$""","assigneeWords":"{{assignee}}" """);

        Assert.False(task.ContainsKey("assigneeWords"));
    }

    [Fact]
    public void Names_are_never_counted_into_a_headcount()
    {
        var task = Plan("उद्या रमेश, सुरेश आणि गणेश खुरपणी करणार आहेत", ""","assigneeWords":"रमेश, सुरेश आणि गणेश","headcount":3""");

        Assert.False(task.ContainsKey("headcount"));
        Assert.Equal("रमेश, सुरेश आणि गणेश", Text(task, "assigneeWords"));
    }

    [Theory]
    [InlineData("उद्या एक माणूस पाठवायचा आहे", 1)]
    [InlineData("उद्या ५ मजूर लावायचे आहेत", 5)]
    [InlineData("उद्या 4 लेबर लावायचे आहेत", 4)]
    [InlineData("उद्या दोघांनी फवारणी करायची आहे", 2)]
    [InlineData("उद्या दोघींनी पाने काढायची आहेत", 2)]
    [InlineData("उद्या पाचजण बोलवायचे आहेत", 5)]
    [InlineData("उद्या पंचवीस लोकांना सांगायचं आहे", 25)]
    [InlineData("उद्या सहा बायकांनी पाने काढायची आहेत", 6)]
    [InlineData("उद्या 3 जणांनी छाटणी करायची आहे", 3)]
    [InlineData("उद्या दोघे जण पाठवायचे आहेत", 2)] // one count said with two words
    [InlineData("उद्या प्लॉटला दोन माणसं पाठवा", 2)] // a place beside the count is not a rate
    [InlineData("उद्या चार बायका लावून युरिया टाकायचा आहे", 4)]
    [InlineData("उद्या डॉ. पाटील यांच्याकडे चार बायका पाठवा", 4)] // the dot of an abbreviation cuts no sentence
    public void A_number_of_people_he_said_is_kept(string transcript, int heads)
    {
        var task = Plan(transcript, $$""","headcount":{{heads}}""");

        Assert.Equal(heads, task["headcount"]?.GetValue<int>());
    }

    [Theory]
    [InlineData("उद्या दोन तास पाणी द्यायचं आहे", 2)] // hours
    [InlineData("उद्या 2 नंबर प्लॉटला फवारणी करायची आहे", 2)] // a plot number
    [InlineData("उद्या चार पाच माणसं लागतील", 5)] // a range is not one number
    [InlineData("उद्या दोन-तीन गडी लागतील", 3)]
    [InlineData("उद्या दोन बायका आणि तीन गडी लागतील", 5)] // a sum nobody said
    [InlineData("उद्या माणसं लागतील", 1)] // no number at all
    [InlineData("उद्या चार माणसं लागतील", 6)] // another number
    [InlineData("उद्या चार, माणसं बघायची आहेत", 4)] // a pause stands between the number and the people
    [InlineData("उद्या सातला माणसं बोलवायची आहेत", 7)] // the hour, not seven people
    [InlineData("उद्या दोघं-तिघं लागतील", 3)] // a range in the collective words
    [InlineData("उद्या चार-पाचजण लागतील", 5)]
    public void A_number_he_did_not_say_as_people_is_not_a_headcount(string transcript, int heads)
    {
        var task = Plan(transcript, $$""","headcount":{{heads}}""");

        Assert.False(task.ContainsKey("headcount"));
        Assert.Equal(["headcount"], Removed(task));
    }

    // Review B001: a part of a crew is not the crew. Two counts in the same wording, a "more" word, or a group named with no
    // number beside the counted one leaves no headcount at all.
    [Theory]
    [InlineData("उद्या दोन बायका आणि तीन गडी लागतील", 3)]
    [InlineData("उद्या दोन बायका आणि तीन गडी लागतील", 2)]
    [InlineData("उद्या दोन बायका, तीन गडी लावा", 3)]
    [InlineData("रमेश आणि आणखी दोन माणसं", 2)]
    [InlineData("उद्या अजून चार माणसं लागतील", 4)]
    [InlineData("उद्या आणखीन दोघांनी या", 2)]
    [InlineData("उद्या चार माणसं जास्त लावायची आहेत", 4)]
    [InlineData("उद्या दोन extra labour लागतील", 2)]
    [InlineData("उद्या चार बायका आणि गडी लागतील", 4)]
    [InlineData("उद्या गडी आणि चार बायका लागतील", 4)]
    public void A_part_of_a_crew_is_not_a_headcount(string transcript, int heads) =>
        AssertRefused(Plan(transcript, $$""","headcount":{{heads}}"""), "headcount");

    // Review B002: a range said with a joining word is not a number. Nor is a number he took back.
    [Theory]
    [InlineData("उद्या चार ते पाच माणसं लागतील", 5)]
    [InlineData("उद्या चार ते पाच माणसं लागतील", 4)]
    [InlineData("उद्या चार किंवा पाच मजूर लागतील", 5)]
    [InlineData("उद्या दोघं ते तिघं लागतील", 3)]
    [InlineData("उद्या दोघं ते तिघं लागतील", 2)]
    [InlineData("उद्या चार ना पाच बायका लावा", 5)]
    [InlineData("उद्या चार, पाच माणसं लावा", 5)]
    [InlineData("उद्या चारपासून सहा माणसं लागतील", 6)]
    [InlineData("उद्या पाच मजूर किंवा सहा लावा", 5)]
    [InlineData("उद्या चार ते पाचजण लागतील", 5)]
    [InlineData("उद्या चार माणसं नाही सहा लावा", 4)]
    public void A_range_or_a_number_he_took_back_is_not_a_headcount(string transcript, int heads) =>
        AssertRefused(Plan(transcript, $$""","headcount":{{heads}}"""), "headcount");

    // Review B005: so many for each, or the number of a plot, is not the number of people.
    [Theory]
    [InlineData("उद्या एकरी चार मजूर लागतील", 4)]
    [InlineData("उद्या प्रत्येक प्लॉटला दोन माणसं पाठवा", 2)]
    [InlineData("उद्या प्लॉट नंबर दोन बायका पाठवा", 2)]
    [InlineData("उद्या प्लॉट दोन बायका पाठवा", 2)]
    [InlineData("उद्या एकराला चार माणसं लावा", 4)]
    [InlineData("उद्या एका एकराला चार माणसं लावा", 4)]
    [InlineData("उद्या झाडामागे दोन मजूर लावा", 2)]
    [InlineData("उद्या per acre दोन labour लावा", 2)]
    [InlineData("उद्या दर प्लॉटला दोन माणसं लावा", 2)]
    [InlineData("उद्या प्रत्येकी दोघांनी काम करा", 2)]
    public void A_rate_or_a_label_number_is_not_a_headcount(string transcript, int heads) =>
        AssertRefused(Plan(transcript, $$""","headcount":{{heads}}"""), "headcount");

    // The task quotes only a piece of the sentence: the words around the piece still decide (B001, B002, B005).
    [Theory]
    [InlineData("उद्या दोन बायका आणि तीन गडी लागतील", "तीन गडी लागतील", 3)]
    [InlineData("उद्या चार ते पाच माणसं लागतील", "पाच माणसं लागतील", 5)]
    [InlineData("उद्या एकरी चार मजूर लागतील", "चार मजूर लागतील", 4)]
    [InlineData("उद्या प्लॉट नंबर दोन बायका पाठवा", "दोन बायका पाठवा", 2)]
    public void A_short_quote_does_not_hide_the_words_around_the_number(string transcript, string quote, int heads) =>
        AssertRefused(PlanFrom(transcript, quote, $$""","headcount":{{heads}}"""), "headcount");

    // Re-review: only the one plain shape gives a headcount. One number in the sentence, standing with its people word; no other
    // naming of people; no "no", no "perhaps", no choice; the counted word not "of" something.
    [Theory]
    [InlineData("उद्या सातला पाच माणसं बोलवायची आहेत", 5)] // a second number, whatever it counts
    [InlineData("उद्या दोन तास पाणी आणि सात गडी लावून खुरपणी करायची आहे", 7)]
    [InlineData("उद्या दोन एकराला चार माणसं लावा", 4)]
    [InlineData("उद्या प्लॉट नंबर दोनला चार बायका पाठवा", 4)]
    [InlineData("उद्या चार बायका लावून तिन तास पाणी द्या", 4)] // an odd spelling is a number too
    [InlineData("चार बायका, गडी दोन", 4)]
    [InlineData("चार बायका, गडी दोन", 2)]
    [InlineData("चार बायका, दोन बाप्ये", 4)]
    [InlineData("दोन पुरूष आणि चार बायका", 4)]
    [InlineData("चार बायका आणि काही गडी", 4)]
    [InlineData("चार बायका, गडी पण", 4)]
    [InlineData("उद्या चार बायका लावा, सालगडी येईल", 4)]
    [InlineData("उद्या चार बायका लावा, पुरूष नंतर बघू", 4)]
    [InlineData("चार नाहीतर पाच माणसं", 4)]
    [InlineData("चार नाहीतर पाच माणसं", 5)]
    [InlineData("चार माणसं, कदाचित पाच", 4)]
    [InlineData("उद्या अंदाजे चार माणसं लागतील", 4)]
    [InlineData("उद्या चार माणसं किंवा जमतील तेवढी लावा", 4)]
    [InlineData("चार बायका बोलवू नका", 4)]
    [InlineData("चार माणसं लागणार नाहीत", 4)]
    [InlineData("उद्या चार माणसं नाय लागणार", 4)]
    [InlineData("उद्या चार बायका लावून एन.पी.के. टाकू नका", 4)] // the dots do not hide the "no" in another piece
    [InlineData("दोघांच्या शेतात", 2)]
    [InlineData("उद्या दोघांच्या शेतात काम करायचं आहे", 2)]
    [InlineData("प्लॉट नं. 2 बायका पाठवा", 2)]
    [InlineData("उद्या सर्वे क्र. 2 बायका पाठवा", 2)]
    [InlineData("दरेक प्लॉटला दोन माणसं", 2)]
    [InlineData("उद्या हर प्लॉटला दोन माणसं लावा", 2)]
    [InlineData("उद्या रमेश आणि दोन माणसं लावा", 2)] // somebody joined to the counted ones
    [InlineData("उद्या दोन माणसं आणि रमेश लावा", 2)]
    [InlineData("उद्या चार बायका लावा, बाकी रोजचेच", 4)] // "the rest" are not counted
    [InlineData("उद्या चार माणसं वाढवा", 4)]
    [InlineData("उद्या चार माणसं नगं", 4)]
    public void Only_the_one_plain_shape_gives_a_headcount(string transcript, int heads) =>
        AssertRefused(Plan(transcript, $$""","headcount":{{heads}}"""), "headcount");

    // Re-review: more people said anywhere in the recording make every count a part of the crew.
    [Theory]
    [InlineData("उद्या चार बायका लावा. आणखी दोन लागतील.")]
    [InlineData("आणखी दोन लागतील. उद्या चार बायका लावा.")]
    [InlineData("उद्या चार बायका लावा. अजून गडी लागतील.")]
    [InlineData("उद्या चार बायका लावा. आणि दोन गडी.")]
    [InlineData("उद्या चार बायका लावा. गडी पण घ्या.")]
    [InlineData("उद्या चार बायका लावा. दोन गडी.")] // a second group said on its own, as a speech engine may cut a list
    [InlineData("उद्या चार बायका लावा. पुरूष दोन.")]
    [InlineData("उद्या चार बायका लावा. नाही, पाच लावा.")] // taken back in the next sentence
    [InlineData("उद्या चार बायका लावा. कदाचित पाच लागतील.")]
    [InlineData("उद्या चार बायका लावा. नाही. पाच.")]
    public void More_people_said_elsewhere_in_the_recording_leave_no_headcount(string transcript) =>
        AssertRefused(PlanFrom(transcript, "उद्या चार बायका लावा", ""","headcount":4"""), "headcount");

    [Theory]
    [InlineData("उद्या चार बायका लावा. आणि उद्या खत आणा.")]
    [InlineData("आज दोन तास पाणी दिलं. उद्या चार बायका लावा.")]
    [InlineData("आज बाविस्टीन फवारलं, पाणी नाही दिलं. उद्या चार बायका लावा.")]
    public void Other_sentences_that_add_nobody_leave_the_headcount(string transcript) =>
        Assert.Equal(4, PlanFrom(transcript, "उद्या चार बायका लावा", ""","headcount":4""")["headcount"]?.GetValue<int>());

    [Fact]
    public void A_count_that_is_a_sentence_of_its_own_stays_for_the_task_that_quotes_it()
    {
        var task = PlanFrom("उद्या खुरपणी करायची आहे. चार बायका.", "चार बायका", ""","headcount":4""");

        Assert.Equal(4, task["headcount"]?.GetValue<int>());
    }

    [Fact]
    public void People_who_must_come_are_a_plan_not_a_report_of_work()
    {
        var task = Plan("उद्या चार माणसं आली पाहिजेत", ""","headcount":4""");

        Assert.Equal(4, task["headcount"]?.GetValue<int>());
    }

    // Re-review: with no usable quote the whole recording must be one plain sentence; a comma or any other break may part two
    // tasks, and so may finished work said with no pause at all.
    [Theory]
    [InlineData("आज सहा बायकांनी खुरपणी केली, उद्या फवारणी करायची आहे", "headcount", "6")]
    [InlineData("आज रमेशने खुरपणी केली, उद्या फवारणी करायची आहे", "assigneeWords", "\"रमेश\"")]
    [InlineData("विहिरीजवळ बघा; उद्या फवारणी करायची आहे", "placeWords", "\"विहिरीजवळ\"")]
    [InlineData("विहिरीजवळ पाणी - उद्या फवारणी करायची आहे", "placeWords", "\"विहिरीजवळ\"")]
    [InlineData("विहिरीजवळ पाणी… उद्या फवारणी करायची आहे", "placeWords", "\"विहिरीजवळ\"")]
    [InlineData("आज रमेशने खुरपणी केली उद्या फवारणी करायची आहे", "assigneeWords", "\"रमेश\"")]
    [InlineData("आज सहा बायकांनी खुरपणी केली उद्या फवारणी करायची आहे", "headcount", "6")]
    public void Without_a_usable_quote_only_one_plain_sentence_gives_a_value(string transcript, string key, string value) =>
        AssertRefused(PlanFrom(transcript, null, $$""","{{key}}":{{value}}"""), key);

    [Theory]
    [InlineData("आज सहा बायकांनी खुरपणी केली उद्या फवारणी करायची आहे", "headcount", "6")]
    [InlineData("आज रमेशने खुरपणी केली उद्या फवारणी करायची आहे", "assigneeWords", "\"रमेश\"")]
    public void A_quote_that_reports_finished_work_gives_the_plan_nothing(string transcript, string key, string value) =>
        AssertRefused(PlanFrom(transcript, transcript, $$""","{{key}}":{{value}}"""), key);

    [Theory]
    [InlineData("उद्या प्लॉट नं. 2 मध्ये फवारणी करायची आहे", "प्लॉट नं. 2")]
    [InlineData("उद्या स.नं. 12 मध्ये फवारणी करायची आहे", "स.नं. 12")]
    public void The_dot_of_an_abbreviation_does_not_cut_his_sentence(string transcript, string place)
    {
        Assert.Equal(place, Text(Plan(transcript, $$""","placeWords":"{{place}}" """), "placeWords"));
        Assert.Equal(place, Text(PlanFrom(transcript, null, $$""","placeWords":"{{place}}" """), "placeWords"));
    }

    // Review B003: the place and the person end where his word ends, or go on only with a case ending or a postposition.
    [Theory]
    [InlineData("उद्या प्लॉट 12 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    [InlineData("उद्या मिली मोजून औषध घालायचं आहे", "assigneeWords", "मी")]
    [InlineData("उद्या रामदास खुरपणी करणार आहे", "assigneeWords", "राम")]
    [InlineData("उद्या गणेशोत्सव आहे", "assigneeWords", "गणेश")]
    [InlineData("उद्या शेतकरी येणार आहे", "placeWords", "शेत")]
    [InlineData("उद्या रमा खुरपणी करणार आहे", "assigneeWords", "रम")]
    [InlineData("उद्या प्लॉट 1.5 ला फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    [InlineData("उद्या प्लॉट 1-2 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    [InlineData("उद्या प्लॉट १/२ मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    public void The_start_of_a_longer_word_or_number_is_not_his_word(string transcript, string key, string words) =>
        AssertRefused(Plan(transcript, $$""","{{key}}":"{{words}}" """), key);

    // Test app register G54: a copy that stops short of a "no", a joining word or a nearness word would let the phone pick the
    // person or the plot and mark it heard. The kept words are widened to that literal piece of what he said instead, so the phone
    // picks nothing and shows his words.
    [Theory]
    [InlineData("रमेश नको, सुरेश खुरपणी करेल", "assigneeWords", "रमेश", "रमेश नको")]
    [InlineData("विहिरीजवळ नाही, शेतात फवारणी करायची आहे", "placeWords", "विहिरीजवळ", "विहिरीजवळ नाही")]
    [InlineData("उद्या रमेशला नको सांगू", "assigneeWords", "रमेश", "रमेशला नको")]
    [InlineData("उद्या रमेशला पण नको सांगू", "assigneeWords", "रमेश", "रमेशला पण नको")]
    [InlineData("उद्या नको रमेश, तो आजारी आहे", "assigneeWords", "रमेश", "उद्या नको रमेश")]
    [InlineData("रमेश नको सुरेश लावा", "assigneeWords", "सुरेश", "रमेश नको सुरेश")] // "not Ramesh, Suresh" said with no pause
    [InlineData("उद्या रमेश सोडून सगळे या", "assigneeWords", "रमेश", "रमेश सोडून")]
    [InlineData("उद्या रमेशशिवाय काम करायचं आहे", "assigneeWords", "रमेश", "रमेशशिवाय")]
    [InlineData("उद्या रमेशऐवजी सुरेश करेल", "assigneeWords", "रमेश", "रमेशऐवजी")]
    [InlineData("उद्या रमेश ऐवजी सुरेश करेल", "assigneeWords", "रमेश", "रमेश ऐवजी सुरेश")]
    [InlineData("उद्या रमेश आणि सुरेश फवारणी करतील", "assigneeWords", "रमेश", "रमेश आणि सुरेश")]
    [InlineData("उद्या रमेश आणि सुरेश फवारणी करतील", "assigneeWords", "सुरेश", "रमेश आणि सुरेश")]
    [InlineData("उद्या रमेशने आणि सुरेशने फवारणी करायची आहे", "assigneeWords", "रमेश", "रमेशने आणि सुरेशने")]
    [InlineData("उद्या रमेश व सुरेश येतील", "assigneeWords", "रमेश", "रमेश व सुरेश")]
    [InlineData("उद्या रमेश किंवा सुरेश करेल", "assigneeWords", "रमेश", "रमेश किंवा सुरेश")]
    [InlineData("उद्या रमेश आणि सुरेश आणि गणेश करतील", "assigneeWords", "रमेश", "रमेश आणि सुरेश आणि गणेश")]
    [InlineData("उद्या रमेश, सुरेश आणि गणेश करतील", "assigneeWords", "सुरेश", "सुरेश आणि गणेश")]
    [InlineData("उद्या रमेश आणि आणखी दोन माणसं लावा", "assigneeWords", "रमेश", "रमेश आणि आणखी दोन माणसं")]
    [InlineData("उद्या रमेश आणि त्याचा भाऊ येतील", "assigneeWords", "रमेश", "रमेश आणि त्याचा भाऊ")]
    [InlineData("उद्या दोन गडी आणि रमेश लावा", "assigneeWords", "रमेश", "दोन गडी आणि रमेश")]
    [InlineData("उद्या रमेशसोबत जायचं आहे", "assigneeWords", "रमेश", "रमेशसोबत")]
    [InlineData("उद्या रमेश सोबत सुरेश जाईल", "assigneeWords", "रमेश", "रमेश सोबत सुरेश")]
    [InlineData("उद्या G1 जवळ फवारणी करायची आहे", "placeWords", "G1", "G1 जवळ")]
    [InlineData("उद्या G1जवळ फवारणी करायची आहे", "placeWords", "G1", "G1जवळ")]
    [InlineData("उद्या G1 च्या शेजारी खत टाकायचं आहे", "placeWords", "G1", "G1 च्या शेजारी")]
    [InlineData("उद्या G1 च्या बाजूला खत टाकायचं आहे", "placeWords", "G1", "G1 च्या बाजूला")]
    [InlineData("उद्या G1 शेजारच्या प्लॉटला फवारणी करायची आहे", "placeWords", "G1", "G1 शेजारच्या प्लॉटला")]
    [InlineData("उद्या बाजूच्या G1 मध्ये फवारणी करायची आहे", "placeWords", "G1", "बाजूच्या G1")]
    [InlineData("उद्या G1 आणि G2 मध्ये फवारणी करायची आहे", "placeWords", "G1", "G1 आणि G2")]
    [InlineData("उद्या प्लॉट 1 आणि प्लॉट 2 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 2", "प्लॉट 1 आणि प्लॉट 2")]
    [InlineData("उद्या प्लॉट 1 ते 3 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1", "प्लॉट 1 ते 3")]
    [InlineData("उद्या G1-G2 मध्ये फवारणी करायची आहे", "placeWords", "G1", "G1-G2")]
    [InlineData("उद्या प्लॉट नं. 2 जवळ फवारणी करायची आहे", "placeWords", "प्लॉट नं. 2", "प्लॉट नं. 2 जवळ")]
    [InlineData("उद्या विहिरीजवळ फवारणी करायची आहे", "placeWords", "विहिरी", "विहिरीजवळ")]
    [InlineData("उद्या G1 मध्ये नको, G2 मध्ये फवारणी करा", "placeWords", "G1", "G1 मध्ये नको")]
    [InlineData("उद्या G1 ला लागून असलेल्या ओळी तोडा", "placeWords", "G1", "G1 ला लागून")]
    [InlineData("उद्या विहिरीच्या बाजूच्या G1 मध्ये फवारणी करा", "placeWords", "G1", "विहिरीच्या बाजूच्या G1")]
    [InlineData("उद्या G1 & G2 मध्ये फवारणी करा", "placeWords", "G2", "G1 & G2")]
    [InlineData("tomorrow spray near G1", "placeWords", "G1", "near G1")]
    [InlineData("tomorrow spray next to G1", "placeWords", "G1", "next to G1")]
    // review B001: an ordinary word between the copied words and the word that changes them - plot and garden words
    [InlineData("उद्या G1 प्लॉट नको", "placeWords", "G1", "G1 प्लॉट नको")]
    [InlineData("उद्या G1 प्लॉट सोडून सगळीकडे फवारणी करा", "placeWords", "G1", "G1 प्लॉट सोडून")]
    [InlineData("spray everywhere except plot G1", "placeWords", "G1", "everywhere except plot G1")]
    [InlineData("उद्या G1 प्लॉटच्या जवळ फवारणी करा", "placeWords", "G1", "G1 प्लॉटच्या जवळ")]
    [InlineData("उद्या G1 प्लॉट जवळ फवारणी करा", "placeWords", "G1", "G1 प्लॉट जवळ")]
    [InlineData("उद्या G1 प्लॉटजवळ फवारणी करा", "placeWords", "G1", "G1 प्लॉटजवळ")]
    [InlineData("उद्या G1 बागेजवळ फवारणी करा", "placeWords", "G1", "G1 बागेजवळ")]
    [InlineData("उद्या G1 प्लॉटच्या बाजूला खत टाका", "placeWords", "G1", "G1 प्लॉटच्या बाजूला")]
    [InlineData("उद्या G1 प्लॉट आणि G2 मध्ये फवारणी करा", "placeWords", "G1", "G1 प्लॉट आणि G2")]
    [InlineData("उद्या G1 बाग आणि G2 मध्ये फवारणी करा", "placeWords", "G1", "G1 बाग आणि G2")]
    [InlineData("उद्या G1 आणि प्लॉट G2 मध्ये फवारणी करा", "placeWords", "G2", "G1 आणि प्लॉट G2")]
    [InlineData("उद्या G1 द्राक्ष बाग सोडून फवारणी करा", "placeWords", "G1", "G1 द्राक्ष बाग सोडून")]
    [InlineData("उद्या G1 च्या मोठ्या प्लॉटजवळ पाणी द्या", "placeWords", "G1", "G1 च्या मोठ्या प्लॉटजवळ")]
    [InlineData("उद्या बाजूच्या प्लॉट G1 मध्ये फवारणी करा", "placeWords", "G1", "बाजूच्या प्लॉट G1")]
    // - titles, a surname, possessives, यांच्या
    [InlineData("उद्या रमेश भाऊ आणि सुरेश फवारणी करतील", "assigneeWords", "रमेश", "रमेश भाऊ आणि सुरेश")]
    [InlineData("उद्या रमेश भाऊ आणि सुरेश फवारणी करतील", "assigneeWords", "सुरेश", "रमेश भाऊ आणि सुरेश")]
    [InlineData("उद्या रमेश दादा आणि सुरेश येतील", "assigneeWords", "रमेश", "रमेश दादा आणि सुरेश")]
    [InlineData("उद्या रमेश पाटील आणि सुरेश येतील", "assigneeWords", "रमेश", "रमेश पाटील आणि सुरेश")]
    [InlineData("उद्या रमेश कुंभार आणि सुरेश येतील", "assigneeWords", "रमेश", "रमेश कुंभार आणि सुरेश")]
    [InlineData("उद्या सुरेश आणि आमचा रमेश येतील", "assigneeWords", "रमेश", "सुरेश आणि आमचा रमेश")]
    [InlineData("उद्या रमेश भाऊ नको", "assigneeWords", "रमेश", "रमेश भाऊ नको")]
    [InlineData("उद्या रमेश भाऊ सोडून बाकी सगळे या", "assigneeWords", "रमेश", "रमेश भाऊ सोडून")]
    [InlineData("उद्या रमेश यांच्यासोबत जायचं आहे", "assigneeWords", "रमेश", "रमेश यांच्यासोबत")]
    [InlineData("उद्या रमेश भाऊंना नको सांगू", "assigneeWords", "रमेश", "रमेश भाऊंना नको")]
    [InlineData("उद्या रमेशला आज सकाळी नको सांगू", "assigneeWords", "रमेश", "रमेशला आज सकाळी नको")]
    [InlineData("उद्या रमेश येणार नाही", "assigneeWords", "रमेश", "रमेश येणार नाही")]
    // - a comma list that ends in a joining word
    [InlineData("उद्या रमेश, सुरेश आणि गणेश करतील", "assigneeWords", "रमेश", "रमेश, सुरेश आणि गणेश")]
    [InlineData("उद्या रमेश भाऊ, सुरेश आणि गणेश करतील", "assigneeWords", "रमेश", "रमेश भाऊ, सुरेश आणि गणेश")]
    [InlineData("उद्या G1, G2 आणि G3 मध्ये फवारणी करा", "placeWords", "G1", "G1, G2 आणि G3")]
    // - वगैरे, आणखी, आसपास, "पासून ... पर्यंत", "with"
    [InlineData("उद्या रमेश वगैरे येतील", "assigneeWords", "रमेश", "रमेश वगैरे")]
    [InlineData("उद्या G1 वगैरे सगळीकडे फवारणी करा", "placeWords", "G1", "G1 वगैरे")]
    [InlineData("उद्या रमेश आणखी सुरेश येतील", "assigneeWords", "रमेश", "रमेश आणखी सुरेश")]
    [InlineData("उद्या G1 आसपास फवारणी करा", "placeWords", "G1", "G1 आसपास")]
    [InlineData("उद्या G1 पासून G4 पर्यंत फवारणी करा", "placeWords", "G1", "G1 पासून G4 पर्यंत")]
    [InlineData("उद्या G1 पासून G4 पर्यंत फवारणी करा", "placeWords", "G4", "G1 पासून G4 पर्यंत")]
    [InlineData("उद्या G1पासून G4पर्यंत फवारणी करा", "placeWords", "G1", "G1पासून G4पर्यंत")]
    [InlineData("उद्या प्लॉट 1पासून प्लॉट 4पर्यंत फवारणी करा", "placeWords", "प्लॉट 4", "प्लॉट 1पासून प्लॉट 4पर्यंत")]
    [InlineData("उद्या रमेशपासून सुरेशपर्यंत सगळ्यांना सांगा", "assigneeWords", "रमेश", "रमेशपासून सुरेशपर्यंत")]
    [InlineData("spray G1 with G2 tomorrow", "placeWords", "G1", "G1 with G2")]
    [InlineData("tomorrow send Ramesh with Suresh", "assigneeWords", "Ramesh", "Ramesh with Suresh")]
    // - the same on the left side
    [InlineData("उद्या सुरेश आणि कुंभार रमेश येतील", "assigneeWords", "रमेश", "सुरेश आणि कुंभार रमेश")]
    [InlineData("उद्या सुरेश आणि रमेश पाटील येतील", "assigneeWords", "पाटील", "सुरेश आणि रमेश पाटील")]
    [InlineData("उद्या रमेशसोबत सुरेश जाईल", "assigneeWords", "सुरेश", "रमेशसोबत सुरेश")]
    [InlineData("उद्या विहिरीजवळच्या G1 मध्ये फवारणी करा", "placeWords", "G1", "विहिरीजवळच्या G1")]
    [InlineData("उद्या G1 आणि वरच्या G2 मध्ये फवारणी करा", "placeWords", "G2", "G1 आणि वरच्या G2")]
    [InlineData("उद्या G1 आणि मग G2 मध्ये फवारणी करा", "placeWords", "G2", "G1 आणि मग G2")]
    [InlineData("spray G1 and also G2 tomorrow", "placeWords", "G2", "G1 and also G2")]
    [InlineData("उद्या G1 च्या वरच्या बाजूला फवारणी करा", "placeWords", "G1", "G1 च्या वरच्या बाजूला")]
    [InlineData("उद्या रमेश तसंच सुरेश येतील", "assigneeWords", "रमेश", "रमेश तसंच सुरेश")]
    // register G59, fix round 3 (M5) - a list of names or labels is not gathered back across its commas
    [InlineData("उद्या रमेश, सुरेश आणि गणेश करतील", "assigneeWords", "गणेश", "सुरेश आणि गणेश")]
    [InlineData("उद्या रमेश, सुरेश, महेश आणि गणेश करतील", "assigneeWords", "गणेश", "महेश आणि गणेश")]
    [InlineData("उद्या आमचा रमेश, सुरेश आणि गणेश येतील", "assigneeWords", "गणेश", "सुरेश आणि गणेश")]
    [InlineData("उद्या G1, G2 आणि G3 मध्ये फवारणी करा", "placeWords", "G3", "G2 आणि G3")]
    public void A_copy_that_stops_short_is_widened_to_what_he_really_said(string transcript, string key, string words, string kept)
    {
        var task = Plan(transcript, $$""","{{key}}":"{{words}}" """);

        Assert.Equal(kept, Text(task, key));
        Assert.Contains(kept, transcript, StringComparison.Ordinal); // never a word he did not say, in the order he said it
        Assert.Empty(Removed(task));
    }

    [Theory]
    [InlineData("उद्या रमेशला सांगायचं आहे", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश ला बोलवायचं आहे", "assigneeWords", "रमेश")]
    [InlineData("उद्या G1 मध्ये फवारणी करायची आहे", "placeWords", "G1")]
    [InlineData("उद्या G1 वर फवारणी करायची आहे", "placeWords", "G1")]
    [InlineData("उद्या रमेशला पुढच्या आठवड्यात सांगायचं आहे", "assigneeWords", "रमेश")] // next week is a time, not a place
    [InlineData("उद्या रमेश पुढच्या आठवड्यात येईल", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेशला शेजारच्या प्लॉटवर पाठवा", "assigneeWords", "रमेश")] // he has his own ending: the neighbour is the plot
    [InlineData("tomorrow spray plot no 2", "placeWords", "2")] // "no" is the number sign here
    [InlineData("उद्या रमेश-ला सांगायचं आहे", "assigneeWords", "रमेश")] // an ending written with a hyphen joins nobody
    [InlineData("रमेश नको, सुरेश खुरपणी करेल", "assigneeWords", "सुरेश")] // the "no" is the other man's, across the comma
    [InlineData("आणि रमेश उद्या खुरपणी करेल", "assigneeWords", "रमेश")] // nothing joined to him in this sentence
    [InlineData("उद्या सुरेश ऐवजी रमेश करेल", "assigneeWords", "रमेश")]
    [InlineData("उद्या विहिरीजवळ रमेशने खुरपणी करायची आहे", "assigneeWords", "रमेश")] // "near the well" is the well's
    [InlineData("उद्या रमेश, सुरेश आणि गणेश करतील", "assigneeWords", "रमेश, सुरेश आणि गणेश")]
    // review B001: these must stay narrow
    [InlineData("उद्या रमेशला खुरपणी सांगायची आहे", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेशने फवारणी करायची", "assigneeWords", "रमेश")]
    [InlineData("उद्या G1 मध्ये फवारणी", "placeWords", "G1")]
    [InlineData("उद्या G1 वर पाणी सोड", "placeWords", "G1")]
    [InlineData("उद्या रमेशला शेजारच्या प्लॉटवर", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेशला पुढच्या आठवड्यात", "assigneeWords", "रमेश")]
    // a word of work, of time, or the pump he is to stop is not a word between
    [InlineData("उद्या रमेश फवारणी आणि खुरपणी करेल", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश आज आणि उद्या येईल", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश पंप बंद कर", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश विहिरीजवळ थांबेल", "assigneeWords", "रमेश")] // the nearness is the well's
    [InlineData("उद्या G1 प्लॉट मध्ये फवारणी करा", "placeWords", "G1")]
    [InlineData("उद्या G1 प्लॉटवर पाणी आणि खत द्या", "placeWords", "G1")]
    [InlineData("उद्या G1 मध्ये सकाळपासून संध्याकाळपर्यंत पाणी द्या", "placeWords", "G1")] // a stretch of time, not of plots
    [InlineData("रमेश, उद्या विहिरीजवळ गवत काढ", "assigneeWords", "रमेश")] // the comma only calls him
    [InlineData("उद्या G1 मध्ये, खुरपणी आणि फवारणी करा", "placeWords", "G1")] // a list of works is no list of plots
    [InlineData("उद्या रमेश भाऊ फवारणी करतील", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश काका कडे जा", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेश बागेत आणि शेतात फवारणी करेल", "assigneeWords", "रमेश")] // the gardens are joined, not he
    [InlineData("उद्या रमेशऐवजी सुरेश करेल", "assigneeWords", "सुरेश")] // he is the replacement
    [InlineData("उद्या रमेशशिवाय सुरेश करेल", "assigneeWords", "सुरेश")] // the other one is left out, not he
    [InlineData("उद्या रमेशच्या G1 मध्ये फवारणी", "placeWords", "G1")]
    public void A_plain_ending_or_a_word_that_is_somebody_elses_leaves_the_copy_as_it_is(string transcript, string key, string words)
    {
        var task = Plan(transcript, $$""","{{key}}":"{{words}}" """);

        Assert.Equal(words, Text(task, key));
        Assert.Empty(Removed(task));
    }

    [Fact]
    public void A_word_joined_outside_the_tasks_own_quote_still_widens_the_copy()
    {
        var task = PlanFrom("उद्या रमेश आणि सुरेश खुरपणी करतील", "सुरेश खुरपणी करतील", ""","assigneeWords":"सुरेश" """);

        Assert.Equal("रमेश आणि सुरेश", Text(task, "assigneeWords"));
    }

    [Theory]
    [InlineData("उद्या रमेशला सांगायचं आहे", "assigneeWords", "रमेश")]
    [InlineData("उद्या रमेशनेच करायचं आहे", "assigneeWords", "रमेश")]
    [InlineData("उद्या रामाकडून काम करून घ्यायचं आहे", "assigneeWords", "राम")]
    [InlineData("उद्या रमेशच्याकडून काम होईल", "assigneeWords", "रमेश")]
    [InlineData("उद्या मी फवारणी करणार आहे", "assigneeWords", "मी")]
    [InlineData("उद्या मीच फवारणी करणार आहे", "assigneeWords", "मी")]
    [InlineData("उद्या प्लॉट 1 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    [InlineData("उद्या प्लॉट 1ला फवारणी करायची आहे", "placeWords", "प्लॉट 1")]
    [InlineData("उद्या विहिरीवर काम आहे", "placeWords", "विहीर")]
    [InlineData("उद्या शेतातलं गवत काढायचं आहे", "placeWords", "शेत")]
    [InlineData("उद्या बागेत खत टाकायचं आहे", "placeWords", "बाग")]
    [InlineData("उद्या प्लॉट 1-2 मध्ये फवारणी करायची आहे", "placeWords", "प्लॉट 1-2")]
    [InlineData("उद्या प्लॉट १ मध्ये 2.5 लिटर फवारणी", "placeWords", "प्लॉट 1")]
    public void His_word_with_a_case_ending_or_a_postposition_is_kept(string transcript, string key, string words)
    {
        var task = Plan(transcript, $$""","{{key}}":"{{words}}" """);

        Assert.Equal(words, Text(task, key));
        Assert.Empty(Removed(task));
    }

    // Review B004: a value belongs to the task only when it stands in that task's own words.
    [Theory]
    [InlineData("आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", "उद्या खुरपणी करायची आहे", "headcount", "6")]
    [InlineData("आज रमेशने फवारणी केली. उद्या खुरपणी करायची आहे", "उद्या खुरपणी करायची आहे", "assigneeWords", "\"रमेश\"")]
    [InlineData("आज विहिरीजवळ पाणी दिलं. उद्या खुरपणी करायची आहे", "उद्या खुरपणी करायची आहे", "placeWords", "\"विहिरीजवळ\"")]
    [InlineData("आज सहा बायका होत्या, उद्या खुरपणी करायची आहे", "उद्या खुरपणी करायची आहे", "headcount", "6")] // one sentence
    [InlineData("आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", null, "headcount", "6")] // no quote, two sentences
    [InlineData("आज रमेशने फवारणी केली. उद्या खुरपणी करायची आहे", null, "assigneeWords", "\"रमेश\"")]
    [InlineData("आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", "उद्या खुरपणी करा", "headcount", "6")] // not his quote
    [InlineData("आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", "द्या खुरपणी करायची आहे", "headcount", "6")] // cut inside a word
    [InlineData("आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", "आज सहा बायका होत्या. उद्या खुरपणी करायची आहे", "headcount", "6")] // quotes everything
    public void A_value_from_other_words_does_not_go_onto_the_task(string transcript, string? quote, string key, string value) =>
        AssertRefused(PlanFrom(transcript, quote, $$""","{{key}}":{{value}}"""), key);

    [Theory]
    [InlineData("आज सल्फर फवारलं. " + PlanWords, PlanWords)] // two sentences, the task quotes its own
    [InlineData(PlanWords + ".", null)] // one sentence, no quote
    [InlineData(PlanWords, "विहिरीजवळ खुरपणी")] // one sentence, a quote that is not word for word
    public void The_values_stay_when_they_can_be_tied_to_the_task(string transcript, string? quote)
    {
        var task = PlanFrom(transcript, quote, ""","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","headcount":4""");

        Assert.Equal("विहिरीजवळ", Text(task, "placeWords"));
        Assert.Equal("रमेश", Text(task, "assigneeWords"));
        Assert.Equal(4, task["headcount"]?.GetValue<int>());
    }

    [Fact]
    public void A_decimal_point_ends_no_sentence_but_its_number_is_a_second_number()
    {
        var task = PlanFrom(
            "उद्या विहिरीजवळ 2.5 लिटर औषध घेऊन रमेशने चार बायका लावून फवारणी करायची आहे",
            null,
            ""","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","headcount":4""");

        Assert.Equal("विहिरीजवळ", Text(task, "placeWords"));
        Assert.Equal("रमेश", Text(task, "assigneeWords"));
        AssertRefused(task, "headcount");
    }

    // The plain plan as the example teaches it: the finished spraying said before the comma does not touch tomorrow's crew.
    [Fact]
    public void The_plain_plan_said_after_a_report_keeps_its_headcount()
    {
        var task = PlanFrom("आज बाविस्टीन फवारलं, उद्या चार बायका लावून युरिया टाकायचा आहे.", "उद्या चार बायका लावून युरिया टाकायचा आहे", ""","headcount":4""");

        Assert.Equal(4, task["headcount"]?.GetValue<int>());
    }

    // Review (b): the spoken order stays taught as it was; the person and the place are taught on an order of their own.
    [Fact]
    public void An_order_is_still_taught_as_an_order_and_one_order_names_a_person_and_a_place()
    {
        var order = Assert.Single(MarathiPromptData.FewShotExamples, e => e.Contains("उद्या pipe check कर.", StringComparison.Ordinal));
        Assert.Contains("\"sourceText\":\"उद्या pipe check कर\"", order, StringComparison.Ordinal);

        var named = Assert.Single(
            MarathiPromptData.FewShotExamples,
            e => e.Contains("Input: \"रमेश, उद्या विहिरीजवळ गवत काढ.\"", StringComparison.Ordinal));
        Assert.Contains("\"placeWords\":\"विहिरीजवळ\",\"assigneeWords\":\"रमेश\"", named, StringComparison.Ordinal);
    }

    // Review (a): "चार नाही, सहा" - the old four must not come back from the entry he is changing.
    [Theory]
    [InlineData("चार नाही, सहा", false)]
    [InlineData("तिन माणसं लागतील", false)]
    [InlineData("उद्या नाही, परवा", false)]
    [InlineData("परवा करायचं आहे", true)]
    public async Task On_a_correction_the_old_headcount_comes_back_only_when_he_said_no_number(string spoken, bool restored)
    {
        const string answer =
            """{"dayOutcome":"NO_WORK_PLANNED","fieldConfidences":{},"confidence":0.9,"plannedTasks":[{"id":"t1","title":"खुरपणी करणे","unsaidRemoved":["headcount"]}]}""";
        var rig = VsRig.Create(
            transcriber: new VsTranscriber((_, _, _) => Task.FromResult(VsTranscriber.Words(spoken))),
            sarvam: new VsProvider(AiProviderType.Sarvam, answer: (call, _) => Task.FromResult(new VoiceParseCanonicalResult
            {
                Success = true,
                OverallConfidence = 0.9m,
                NormalizedJson = answer,
#pragma warning disable CS0618 // the field the shipped sorters fill with the text they were given, and the handler reads
                RawTranscript = call.Text,
#pragma warning restore CS0618
            })));
        var world = ParseWorld.Create(rig);
        const string context =
            """{"availableCrops":[],"profile":{"motors":[],"waterResources":[],"machineries":[]},"correctionOf":{"plannedTasks":[{"id":"t1","title":"खुरपणी करणे","headcount":4}]}}""";

        var result = await world.Handler.HandleAsync(world.AudioCommand(context));

        Assert.True(result.IsSuccess, result.IsSuccess ? null : result.Error.Description);
        var task = result.Value!.ParsedLog.GetProperty("plannedTasks")[0];
        Assert.Equal(restored, task.TryGetProperty("headcount", out var heads));
        if (restored)
        {
            Assert.Equal(4, heads.GetInt32());
        }
    }

    // (a) in every way a number is said: the old headcount stays off, while an old amount still comes back as before.
    [Theory]
    [InlineData("तेरा नाही", false)]
    [InlineData("सोळा लावा", false)]
    [InlineData("२ लावा", false)]
    [InlineData("2 नाही", false)]
    [InlineData("दोघांनी नाही", false)]
    [InlineData("पाचजण येतील", false)]
    [InlineData("साडेतीन नाही", false)]
    [InlineData("पंचवीस लावा", false)]
    [InlineData("बावन्न लावा", false)]
    [InlineData("दीडशे नाही", false)]
    [InlineData("चारशे नाही", false)]
    [InlineData("five नाही", false)]
    [InlineData("", false)] // his words are not known
    [InlineData("तिन लावा", false)] // an odd spelling
    [InlineData("गडी येतील", false)] // he is speaking about people
    [InlineData("विहिरीजवळ नाही, शेतात", false)] // he is saying "no"
    [InlineData("विहिरीजवळ फवारणी करा", true)]
    [InlineData("एकत्र या, आठवण करा, सातारा रस्ता", true)] // words that only start like a number
    public void An_old_headcount_is_put_back_only_when_the_correction_holds_no_number(string words, bool restored)
    {
        using var entry = JsonDocument.Parse("""{"plannedTasks":[{"id":"t1","headcount":4,"cost":250}]}""");

        var root = JsonNode.Parse(CorrectionKeptAmounts.Restore(
            """{"plannedTasks":[{"id":"t1","unsaidRemoved":["headcount","cost"]}]}""", entry.RootElement, words))!;

        var task = root["plannedTasks"]![0]!.AsObject();
        Assert.Equal(restored, task.ContainsKey("headcount"));
        Assert.Equal(250, task["cost"]!.GetValue<int>());
        Assert.Equal(restored ? [] : ["headcount"], Removed(task));
    }

    // Re-review: an old value of any of the three plan keys comes back only when his correction is known and cannot be about it.
    [Theory]
    [InlineData("headcount", "4", "तिन माणसं लागतील", false)]
    [InlineData("assigneeWords", "\"रमेश\"", "रमेश नको, सुरेशराव करतील", false)]
    [InlineData("assigneeWords", "\"रमेश\"", "रमेशलाच सांगा", false)] // he speaks of the old one
    [InlineData("assigneeWords", "\"रमेश\"", "गडी येतील", false)]
    [InlineData("assigneeWords", "\"रमेश\"", "दोन दिवसांनी करा", false)]
    [InlineData("assigneeWords", "\"रमेश\"", "", false)]
    [InlineData("assigneeWords", "\"रमेश\"", null, false)]
    [InlineData("assigneeWords", "\"रमेश\"", "उद्या फवारणी करा", true)]
    [InlineData("placeWords", "\"विहिरीजवळ\"", "विहिरीजवळच करा", false)]
    [InlineData("placeWords", "\"विहिरीजवळ\"", "विहिरीकडे करा", false)] // the same word with another ending
    [InlineData("placeWords", "\"विहिरीजवळ\"", "तिथे नको", false)]
    [InlineData("placeWords", "\"विहिरीजवळ\"", "उद्या फवारणी करा", true)]
    [InlineData("headcount", "4", "उद्या फवारणी करा", true)]
    public void An_old_plan_value_is_put_back_only_when_the_correction_cannot_be_about_it(string key, string old, string? words, bool restored)
    {
        using var entry = JsonDocument.Parse($$"""{"plannedTasks":[{"id":"t1","{{key}}":{{old}}}]}""");

        var root = JsonNode.Parse(CorrectionKeptAmounts.Restore(
            $$"""{"plannedTasks":[{"id":"t1","unsaidRemoved":["{{key}}"]}]}""", entry.RootElement, words))!;

        var task = root["plannedTasks"]![0]!.AsObject();
        Assert.Equal(restored, task.ContainsKey(key));
        Assert.Equal(restored ? [] : [key], Removed(task));
    }

    [Theory]
    [InlineData(""","headcount":"4" """)]
    [InlineData(""","headcount":"४" """)]
    [InlineData(""","headcount":4.0""")]
    public void A_said_headcount_written_another_way_is_stored_as_a_whole_number(string extraKeys)
    {
        var task = Plan(PlanWords, extraKeys);

        Assert.Equal("4", task["headcount"]!.ToJsonString());
    }

    [Theory]
    [InlineData(""","headcount":0""")]
    [InlineData(""","headcount":4.5""")]
    [InlineData(""","headcount":-4""")]
    [InlineData(""","headcount":"चार पाच" """)]
    [InlineData(""","headcount":[4]""")]
    [InlineData(""","headcount":true""")]
    [InlineData(""","headcount":null""")]
    public void A_headcount_that_is_not_a_whole_number_of_people_is_dropped(string extraKeys)
    {
        var task = Plan(PlanWords, extraKeys);

        Assert.False(task.ContainsKey("headcount"));
        Assert.Equal("खुरपणी करणे", Text(task, "title"));
    }

    [Theory]
    [InlineData(""","placeWords":"","assigneeWords":"  " """)]
    [InlineData(""","placeWords":["विहिरीजवळ"],"assigneeWords":{"name":"रमेश"}""")]
    [InlineData(""","placeWords":null,"assigneeWords":4""")]
    [InlineData(""","placeWords":"...","assigneeWords":"," """)]
    public void Words_that_are_empty_or_not_text_are_dropped(string extraKeys)
    {
        var task = Plan(PlanWords, extraKeys);

        Assert.False(task.ContainsKey("placeWords"));
        Assert.False(task.ContainsKey("assigneeWords"));
        Assert.Equal("खुरपणी करणे", Text(task, "title"));
    }

    [Fact]
    public void With_no_transcript_nothing_can_be_checked_so_the_three_keys_go_and_the_task_stays()
    {
        var root = JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            """{"dayOutcome":"NO_WORK_PLANNED","plannedTasks":[{"title":"खुरपणी करणे","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","headcount":4}]}"""))!.AsObject();

        var task = Assert.Single(root["plannedTasks"]!.AsArray())!.AsObject();
        Assert.All(PlanKeys, key => Assert.False(task.ContainsKey(key), key));
        Assert.Equal("खुरपणी करणे", Text(task, "title"));
    }

    [Fact]
    public void A_phone_number_inside_the_new_words_is_hidden_like_every_other_text()
    {
        const string words = "उद्या रमेश 9876543210 ला बोलवायचं आहे";

        var task = Plan(words, ""","assigneeWords":"रमेश 9876543210" """);

        Assert.StartsWith("रमेश", Text(task, "assigneeWords"), StringComparison.Ordinal);
        Assert.DoesNotContain("9876543210", Text(task, "assigneeWords"), StringComparison.Ordinal);
    }

    [Fact]
    public void Erasure_takes_the_place_and_the_person_with_the_rest_of_his_words_and_keeps_the_number()
    {
        var stripped = LogContentDocument.StripWords(
            """{"schema":1,"plannedTasks":[{"id":"t1","title":"खुरपणी","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","headcount":4}]}""");

        using var document = JsonDocument.Parse(stripped);
        var task = document.RootElement.GetProperty("plannedTasks")[0];
        Assert.False(task.TryGetProperty("placeWords", out _));
        Assert.False(task.TryGetProperty("assigneeWords", out _));
        Assert.Equal(4, task.GetProperty("headcount").GetInt32());
        Assert.Equal("खुरपणी", task.GetProperty("title").GetString());
    }

    [Fact]
    public void The_prompt_asks_for_the_three_keys_and_forbids_counting_names()
    {
        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), null, null, null));
        var flat = Regex.Replace(prompt, @"\s+", " ");

        Assert.Contains(
            "A plannedTasks entry MAY also carry placeWords (the words he said for WHERE), assigneeWords (the words he said "
            + "for WHO is to do it) and headcount (the NUMBER of people he said). Copy his words exactly. Omit a key he did "
            + "not say. NEVER count names into headcount; never guess a place, a person or a number.",
            flat,
            StringComparison.Ordinal);
        Assert.Contains("""{"title","dueHint","sourceText","placeWords","assigneeWords","headcount"}""", prompt, StringComparison.Ordinal);
        // The attendance rule is an open founder question and is not this change.
        Assert.Contains("count: how many people were named (three names => 3)", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void The_examples_teach_all_three_keys_and_the_guard_keeps_every_one_they_teach()
    {
        var taught = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var example in MarathiPromptData.FewShotExamples)
        {
            var input = example.Split('\n')[0].Trim()["Input: \"".Length..^1];
            var output = example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim();
            var written = TaughtKeys(JsonNode.Parse(output)!.AsObject());
            if (written.Count == 0)
            {
                continue;
            }

            var kept = TaughtKeys(JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(output, serverTranscript: input))!.AsObject());

            Assert.Equal(written, kept);
            taught.UnionWith(written.Select(w => w.Key));
        }

        Assert.Equal(["assigneeWords", "headcount", "placeWords"], taught);
    }

    private static List<(string Key, string Value)> TaughtKeys(JsonObject root) =>
        (root["plannedTasks"] as JsonArray ?? [])
        .OfType<JsonObject>()
        .SelectMany(task => PlanKeys.Where(task.ContainsKey).Select(key => (key, task[key]!.ToJsonString())))
        .ToList();
}
