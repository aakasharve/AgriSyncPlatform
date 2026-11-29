// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 9: observations.
// The founder: what a farmer SAW, and what he did not see, is a key part of every log. Five faults from the live run of 16
// observation sentences on the merged candidate (cand2-live-obs.json); the rows below are the model's own.
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound9Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    private static bool Tagged(JsonObject task, string key) => task[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    private static string[] Reminders(JsonObject root)
    {
        using var doc = JsonDocument.Parse(root.ToJsonString());
        return PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement).Select(r => r.Title).ToArray();
    }

    private static readonly string[] DoneBuckets = ["cropActivities", "irrigation", "inputs", "machinery", "labour", "activityExpenses"];

    private static int DoneRowCount(JsonObject root) => DoneBuckets.Sum(b => root[b] is JsonArray rows ? rows.Count : 0);

    // =============================================================================================== 1 seeing is not a disturbance

    [Theory]
    // live O01, O05, O07, O13: something seen, called "disturbance" with no disturbance in the answer
    [InlineData("आज पानांवर भुरीचे डाग दिसले", """{"noteType":"issue","textRaw":"पानांवर भुरीचे डाग दिसले","textCleaned":"पानांवर भुरीचे डाग दिसले","severity":"important","sourceText":"आज पानांवर भुरीचे डाग दिसले"}""")]
    [InlineData("पाऊस पडला, जमीन ओली आहे", """{"noteType":"observation","textRaw":"पाऊस पडला, जमीन ओली आहे","sourceText":"पाऊस पडला, जमीन ओली आहे"}""")]
    [InlineData("दोन तीन घडांवर मिलीबग दिसला", """{"noteType":"issue","textRaw":"दोन तीन घडांवर मिलीबग दिसला","sourceText":"दोन तीन घडांवर मिलीबग दिसला"}""")]
    [InlineData("मुळांजवळ वाळवी दिसली, आणि ठिबकचा पाइप फुटला आहे", """{"noteType":"issue","textRaw":"ठिबकचा पाइप फुटला आहे","sourceText":"ठिबकचा पाइप फुटला आहे"}""")]
    public void Something_he_saw_is_an_observation_on_an_ordinary_day_not_a_disturbance(string words, string observation)
    {
        var root = Normalize($$"""{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{{observation}}]}""", words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Null(root["disturbance"]);
        var note = Assert.Single(root["observations"]!.AsArray())!.AsObject(); // the observation itself is untouched
        Assert.Equal(JsonNode.Parse(observation)!["textRaw"]!.GetValue<string>(), note["textRaw"]!.GetValue<string>());
        Assert.Equal(JsonNode.Parse(observation)!["noteType"]!.GetValue<string>(), note["noteType"]!.GetValue<string>());
    }

    [Theory]
    // live X2: he says the work could NOT be done. No disturbance object came with it; his own "नाही" keeps the label.
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", """{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"issue","textRaw":"मोटर खराब असल्यामुळे पाणी देता आले नाही","sourceText":"मोटर खराब असल्यामुळे पाणी देता आले नाही"}]}""")]
    // the same with the disturbance written out
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", """{"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"PARTIAL","group":"equipment","reason":"motor_failure","note":"मोटर खराब असल्यामुळे पाणी देता आले नाही"}}""")]
    // a disturbance object with words that hold no "not": the object is enough
    [InlineData("पाऊस आला म्हणून फवारणी थांबवली", """{"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"PARTIAL","group":"weather","reason":"rain","note":"पाऊस आला म्हणून फवारणी थांबवली"}}""")]
    [InlineData("आज कामाला कोणी आलं नाही", """{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"observation","textRaw":"आज कामाला कोणी आलं नाही","sourceText":"आज कामाला कोणी आलं नाही"}]}""")]
    public void Work_he_says_did_not_happen_or_was_blocked_stays_a_disturbance(string words, string raw)
    {
        Assert.Equal("DISTURBANCE_RECORDED", Normalize(raw, words)["dayOutcome"]!.GetValue<string>());
    }

    [Fact]
    public void Nothing_seen_is_kept_as_what_he_said()
    {
        // live O08: what he did NOT see is content too.
        var words = "आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"observation","textRaw":"आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे","textCleaned":"आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे","severity":"normal","sourceText":"आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे"}]}""",
            words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Equal(words, Row(root, "observations")["textCleaned"]!.GetValue<string>());
    }

    // =============================================================================================== 2 a reminder needs a sign of intent

    [Theory]
    // live O06: a guess became "give fertilizer"
    [InlineData("काही झाडांची पानं पिवळी पडली आहेत, खत कमी पडलं असेल", """{"title":"खत देणे","category":"maintenance","sourceText":"खत कमी पडलं असेल"}""")]
    // live O16: a disease he saw became "take control measures"
    [InlineData("ऊसाच्या प्लॉटमध्ये तांबेरा दिसला", """{"title":"तांबेरा नियंत्रणासाठी उपाययोजना करणे","placeSaid":"ऊसाच्या प्लॉटमध्ये","sourceText":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}""")]
    // live X2: a broken motor became "repair the motor"
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", """{"title":"मोटर दुरुस्ती करणे","category":"maintenance","sourceText":"मोटर खराब असल्यामुळे पाणी देता आले नाही"}""")]
    // live Z3: work that did NOT happen became a task to do it
    [InlineData("खत टाकलं नाही", """{"title":"खत टाकणे","sourceText":"खत टाकलं नाही"}""")]
    // the same with no quote
    [InlineData("खत टाकलं नाही", """{"title":"खत टाकणे"}""")]
    [InlineData("आज पानांवर भुरीचे डाग दिसले", """{"title":"भुरीवर फवारणी करणे","sourceText":"पानांवर भुरीचे डाग दिसले"}""")]
    [InlineData("पाणी कमी पडतंय असं वाटतंय", """{"title":"पाणी देणे","sourceText":"पाणी कमी पडतंय असं वाटतंय"}""")]
    public void A_task_made_up_from_what_he_saw_guessed_or_did_not_do_is_tagged_and_is_no_reminder(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        var row = Row(root, "plannedTasks");
        Assert.True(Tagged(row, PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(row.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(Reminders(root));
        Assert.Equal(0, DoneRowCount(root)); // and no done row is written for it: nothing was done
    }

    [Theory]
    // the live rows of every real plan: transcript, then the task exactly as the model wrote it, then its reminder
    [InlineData("उद्या सल्फर फवारायचं आहे", """{"title":"सल्फर फवारणी करणे","dueHint":"उद्या","sourceText":"उद्या सल्फर फवारायचं आहे"}""", "सल्फर फवारणी करणे")] // Y1
    [InlineData("खत संपलं, DAP मागव", """{"title":"डीएपी मागवणे","category":"procurement","sourceText":"DAP मागव"}""", "डीएपी मागवणे")] // Y2
    [InlineData("सोमवारी ट्रॅक्टर येणार आहे, त्याआधी बांध साफ करायचा", """{"title":"बांध साफ करणे","dueHint":"सोमवारी ट्रॅक्टर येण्यापूर्वी","sourceText":"सोमवारी ट्रॅक्टर येणार आहे, त्याआधी बांध साफ करायचा"}""", "बांध साफ करणे")] // Y3
    [InlineData("दोन दिवसांनी १९:१९:१९ द्यायचं", """{"title":"१९:१९:१९ देणे","dueHint":"दोन दिवसांनी","sourceText":"दोन दिवसांनी १९:१९:१९ द्यायचं"}""", "१९:१९:१९ देणे")] // Y4
    [InlineData("आज छाटणी झाली, सोमवारी ट्रॅक्टर येईल", """{"title":"ट्रॅक्टर आणणे","dueHint":"सोमवारी","sourceText":"सोमवारी ट्रॅक्टर येईल"}""", "ट्रॅक्टर आणणे")] // Y7
    [InlineData("आज पाणी दिलं. दोन दिवसांनी फवारणी", """{"title":"फवारणी करणे","dueHint":"दोन दिवसांनी","sourceText":"दोन दिवसांनी फवारणी"}""", "फवारणी करणे")] // Y8
    [InlineData("उद्या उसाला पाणी द्यायचं आहे", """{"title":"उसाला पाणी देणे","dueHint":"उद्या","placeSaid":"उसाला","sourceText":"उद्या उसाला पाणी द्यायचं आहे"}""", "उसाला पाणी देणे")] // Y10
    [InlineData("आज पाणी दिलं. पाऊस गेला की फवारणी करू", """{"title":"फवारणी करणे","dueHint":"पाऊस गेल्यावर","sourceText":"पाऊस गेला की फवारणी करू"}""", "फवारणी करणे")] // R06
    [InlineData("आज फवारलं, उद्या खत द्यायचं", """{"title":"खत देणे","dueHint":"उद्या","sourceText":"उद्या खत द्यायचं"}""", "खत देणे")] // R14
    [InlineData("उद्या पाहायचं आहे भुरी आहे का", """{"title":"भुरी रोगाची तपासणी करणे","dueHint":"उद्या","sourceText":"उद्या पाहायचं आहे भुरी आहे का"}""", "भुरी रोगाची तपासणी करणे")] // O12
    // necessity said without a day
    [InlineData("पाणी द्यावं लागेल", """{"title":"पाणी देणे","sourceText":"पाणी द्यावं लागेल"}""", "पाणी देणे")]
    [InlineData("फवारणी करायला हवी", """{"title":"फवारणी करणे","sourceText":"फवारणी करायला हवी"}""", "फवारणी करणे")]
    [InlineData("पानांवर भुरी दिसली, फवारणी करावी", """{"title":"फवारणी करणे","sourceText":"फवारणी करावी"}""", "फवारणी करणे")]
    [InlineData("पानांवर किडे दिसले, फवारणी पाहिजे", """{"title":"कीटकनाशक फवारणी","sourceText":"फवारणी पाहिजे"}""", "कीटकनाशक फवारणी")]
    // intent carried only by the due hint, or only by a quote that is not word for word
    [InlineData("पानांवर भुरी दिसली", """{"title":"भुरीवर फवारणी","dueHint":"उद्या"}""", "भुरीवर फवारणी")]
    [InlineData("खत संपलं, उद्या डीएपी मागवायचं आहे", """{"title":"डीएपी मागवणे"}""", "डीएपी मागवणे")]
    public void Every_real_plan_keeps_its_reminder(string words, string task, string reminder)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        var row = Row(root, "plannedTasks");
        Assert.False(row.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(row.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal([reminder], Reminders(root));
    }

    [Theory]
    [InlineData("पाणी द्यावं लागेल", true)]
    [InlineData("फवारणी करायला हवी", true)]
    [InlineData("खत टाकावं", true)]
    [InlineData("फवारणी पाहिजे", true)]
    [InlineData("मजुरांची नावं लिहिली", false)] // "नावं" (names) is not a necessity
    [InlineData("दोन गावं फिरलो", false)]
    [InlineData("खत कमी पडलं असेल", false)] // a guess is not intent
    [InlineData("तांबेरा दिसला", false)]
    public void A_necessity_is_a_sign_of_intent_and_a_guess_is_not(string words, bool intent)
    {
        Assert.Equal(intent, FutureTenseActivityGuard.LooksAhead(words));
    }

    // =============================================================================================== 3 his doubt is kept

    [Theory]
    // live O11: "I feel the water is falling short" was cleaned into "the water is falling short"
    [InlineData("पाणी कमी पडतंय असं वाटतंय", "पाणी कमी पडत आहे")]
    // the O06 guess, cleaned into a fact
    [InlineData("खत कमी पडलं असेल", "खत कमी पडले आहे")]
    [InlineData("कदाचित भुरी आली आहे", "भुरी आली आहे")]
    [InlineData("बहुतेक मोटर जळली", "मोटर जळली")]
    [InlineData("पानं पिवळी पडल्यासारखी दिसतंय", "पानं पिवळी पडली आहेत")]
    public void A_cleaned_text_that_lost_his_doubt_is_put_back_to_his_own_words(string raw, string cleaned)
    {
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"{{raw}}","textCleaned":"{{cleaned}}","severity":"important","sourceText":"{{raw}}"}]}""",
            raw);

        var note = Row(root, "observations");
        Assert.Equal(raw, note["textCleaned"]!.GetValue<string>());
        Assert.Equal(raw, note["textRaw"]!.GetValue<string>());
        Assert.Equal("important", note["severity"]!.GetValue<string>()); // nothing else on the row is touched
    }

    [Theory]
    // the doubt is still there: the model's cleaning stays
    [InlineData("पाणी कमी पडतंय असं वाटतंय", "पाणी कमी पडत आहे असं वाटतंय")]
    // no doubt was said: nothing to keep
    [InlineData("पानांवर भुरीचे डाग दिसले", "पानांवर भुरीचे डाग दिसले.")]
    [InlineData("पान पिवळ पडलय", "पाने पिवळी पडली आहेत")]
    public void A_cleaned_text_that_kept_his_doubt_or_had_none_to_keep_is_left_alone(string raw, string cleaned)
    {
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"{{raw}}","textCleaned":"{{cleaned}}"}]}""",
            raw);

        Assert.Equal(cleaned, Row(root, "observations")["textCleaned"]!.GetValue<string>());
    }

    // =============================================================================================== 4 an observation is real content

    [Theory]
    [InlineData("""{"noteType":"issue","textRaw":"पानांवर भुरीचे डाग दिसले","sourceText":"आज पानांवर भुरीचे डाग दिसले"}""")]
    [InlineData("""{"noteType":"issue","textRaw":"पानांवर भुरीचे डाग दिसले"}""")] // known by its textRaw alone
    public void An_observation_in_his_own_words_keeps_an_answer_the_model_called_irrelevant(string observation)
    {
        var words = "आज पानांवर भुरीचे डाग दिसले";
        var root = Normalize($$"""{"dayOutcome":"IRRELEVANT_INPUT","observations":[{{observation}}]}""", words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Equal("पानांवर भुरीचे डाग दिसले", Assert.Single(root["observations"]!.AsArray())!["textRaw"]!.GetValue<string>());
    }

    [Fact]
    public void An_observation_that_is_not_his_words_does_not_keep_an_irrelevant_answer()
    {
        // live O14 "बागेत गेलो होतो" is correctly irrelevant; a note the model made up about it changes nothing.
        var root = Normalize(
            """{"dayOutcome":"IRRELEVANT_INPUT","observations":[{"noteType":"observation","textRaw":"बाग चांगली आहे","sourceText":"बाग चांगली आहे"}]}""",
            "बागेत गेलो होतो");

        Assert.Equal("IRRELEVANT_INPUT", root["dayOutcome"]!.GetValue<string>());
        Assert.Empty(root["observations"]!.AsArray());
    }

    // =============================================================================================== 5 an observation about another plot

    private static JsonObject Place(string raw, VoiceParseContext context, string words) =>
        JsonNode.Parse(PlaceSaidClassifier.Apply(Normalize(raw, words).ToJsonString(), context, words))!.AsObject();

    private static string? Key(JsonObject root, string bucket, string key, int index = 0) => Row(root, bucket, index)[key]?.GetValue<string>();

    [Theory]
    // live O16, as the model wrote it (placeSaid given, no sourceText) and with nothing but the words
    [InlineData("""{"noteType":"issue","textRaw":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला","textCleaned":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला","placeSaid":"ऊसाच्या प्लॉटमध्ये","severity":"important"}""")]
    [InlineData("""{"noteType":"issue","textRaw":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}""")]
    [InlineData("""{"noteType":"issue","textRaw":"तांबेरा दिसला","sourceText":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}""")]
    public void Live_O16_rust_seen_in_the_sugarcane_is_not_saved_silently_on_the_grape_plot(string observation)
    {
        var words = "ऊसाच्या प्लॉटमध्ये तांबेरा दिसला";
        var raw = $$"""{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{{observation}}],"plannedTasks":[{"title":"तांबेरा नियंत्रणासाठी उपाययोजना करणे","placeSaid":"ऊसाच्या प्लॉटमध्ये","sourceText":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}]}""";

        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Equal("ऊसाच्या प्लॉटमध्ये", Key(root, "observations", PlaceSaidClassifier.PlaceSaidKey));
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "observations", PlaceSaidClassifier.PlaceKindKey));
        Assert.Equal("ऊस प्लॉट", Key(root, "observations", PlaceSaidClassifier.TargetPlotNameKey));
        // The one signal today's phone honours: it then asks him to confirm the place instead of saving on द्राक्ष 1.
        Assert.Equal("crop-cane", root["suggestedContext"]!["cropId"]!.GetValue<string>());
        Assert.Equal("plot-cane", root["suggestedContext"]!["plotId"]!.GetValue<string>());
        Assert.Equal("otherPlaceSaid", root["suggestedContext"]!["reason"]!.GetValue<string>());
        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Empty(Reminders(root)); // and the made-up task is still no reminder
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "plannedTasks", PlaceSaidClassifier.PlaceKindKey)); // a plan's place is read too
    }

    [Fact]
    public void An_observation_about_a_crop_with_two_plots_asks_him_which_plot()
    {
        var words = "ऊसाच्या प्लॉटमध्ये तांबेरा दिसला";
        var context = Farm("द्राक्ष 1");
        context.AvailableCrops[1].Plots.Add(new PlotInfo("plot-cane-2", "खालचा", null, null)); // the live farm had two sugarcane plots

        var root = Place("""{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}]}""", context, words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "observations", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(Key(root, "observations", PlaceSaidClassifier.TargetPlotNameKey));
        Assert.Equal("otherPlaceSaid:choosePlot", root["suggestedContext"]!["reason"]!.GetValue<string>());
    }

    [Theory]
    // O09-style mixes: work on the chosen plot and a note about another one. The recording is not ONLY about the other
    // place, so it saves as before; the note carries its own place.
    [InlineData(
        "आज फवारणी केली आणि ऊसाच्या प्लॉटमध्ये तांबेरा दिसला",
        """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","sourceText":"फवारणी केली"}],"observations":[{"noteType":"issue","textRaw":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}]}""",
        PlaceSaidClassifier.OtherPlace)]
    // a note on the chosen plot beside work on another one
    [InlineData(
        "उसाला पाणी दिलं, द्राक्षात भुरी दिसली",
        """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाला पाणी दिलं"}],"observations":[{"noteType":"issue","textRaw":"द्राक्षात भुरी दिसली"}]}""",
        PlaceSaidClassifier.Chosen)]
    // live O09 itself: no place said anywhere
    [InlineData(
        "आज फवारणी केली आणि पानांवर डाग दिसले",
        """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","sourceText":"फवारणी केली"}],"observations":[{"noteType":"issue","textRaw":"पानांवर डाग दिसले","textCleaned":"पानांवर डाग दिसले","severity":"important"}]}""",
        null)]
    public void A_mix_of_work_and_a_note_in_different_places_is_not_moved_as_a_whole(string words, string raw, string? noteKind)
    {
        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Equal(noteKind, Key(root, "observations", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(root["suggestedContext"]);
    }

    [Fact]
    public void Work_and_a_note_that_both_point_at_the_same_other_plot_do_move_together()
    {
        var words = "उसाला पाणी दिलं, उसात हुमणी दिसली";
        var root = Place(
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाला पाणी दिलं"}],"observations":[{"noteType":"issue","textRaw":"उसात हुमणी दिसली"}]}""",
            Farm("द्राक्ष 1"),
            words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "irrigation", PlaceSaidClassifier.PlaceKindKey));
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "observations", PlaceSaidClassifier.PlaceKindKey));
        Assert.Equal("plot-cane", root["suggestedContext"]!["plotId"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("द्राक्षाचे घड लहान आहेत")] // a genitive before a product or a part is not a place
    [InlineData("लिंबाचा अर्क फवारल्यावर किडे कमी झाले")]
    [InlineData("आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे")] // live O08: "कुठेही" is not an all-plots word
    public void A_note_with_no_place_in_it_gets_none(string words)
    {
        var root = Place($$"""{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"observation","textRaw":"{{words}}"}]}""", Farm("द्राक्ष 1"), words);

        Assert.Null(Key(root, "observations", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(Key(root, "observations", PlaceSaidClassifier.PlaceSaidKey));
        Assert.Null(root["suggestedContext"]);
    }

    [Fact]
    public void A_plan_about_another_plot_has_its_place_read_but_never_moves_the_recording()
    {
        // live Y10: only a plan, about the sugarcane.
        var words = "उद्या उसाला पाणी द्यायचं आहे";
        var root = Place(
            """{"dayOutcome":"NO_WORK_PLANNED","plannedTasks":[{"title":"उसाला पाणी देणे","dueHint":"उद्या","placeSaid":"उसाला","sourceText":"उद्या उसाला पाणी द्यायचं आहे"}]}""",
            Farm("द्राक्ष 1"),
            words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "plannedTasks", PlaceSaidClassifier.PlaceKindKey));
        Assert.Equal("ऊस प्लॉट", Key(root, "plannedTasks", PlaceSaidClassifier.TargetPlotNameKey));
        Assert.Null(root["suggestedContext"]);
        Assert.Equal(["उसाला पाणी देणे"], Reminders(root));
    }

    [Fact]
    public void The_prompt_says_all_three_things()
    {
        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(Farm("द्राक्ष 1"));

        Assert.Contains("SEEING is not a DISTURBANCE", prompt, StringComparison.Ordinal);
        Assert.Contains("ONLY when he says work did not happen or was blocked", prompt, StringComparison.Ordinal);
        Assert.Contains("KEEP HIS DOUBT", prompt, StringComparison.Ordinal);
        Assert.Contains("A plannedTask needs HIS words of intent", prompt, StringComparison.Ordinal);
    }

    /// <summary>The audit's farm: द्राक्ष 1, 2, 3 (Grapes) and ऊस प्लॉट (Sugarcane), with the named plots chosen.</summary>
    private static VoiceParseContext Farm(params string[] chosenPlots)
    {
        var grapes = new CropInfo(
            "crop-grape",
            "Grapes",
            [
                new PlotInfo("plot-g1", "द्राक्ष 1", null, null),
                new PlotInfo("plot-g2", "द्राक्ष 2", null, null),
                new PlotInfo("plot-g3", "द्राक्ष 3", null, null),
            ]);
        var cane = new CropInfo("crop-cane", "Sugarcane", [new PlotInfo("plot-cane", "ऊस प्लॉट", null, null)]);

        var selection = new List<SelectedCropContext>();
        foreach (var crop in new[] { grapes, cane })
        {
            var picked = crop.Plots.Where(p => chosenPlots.Contains(p.Name)).ToList();
            if (picked.Count > 0)
            {
                selection.Add(new SelectedCropContext(crop.Id, crop.Name, picked.Select(p => p.Id).ToList(), picked.Select(p => p.Name).ToList()));
            }
        }

        return new VoiceParseContext(
            [grapes, cane],
            new FarmerProfileInfo([], [], [], null),
            selection.Count > 0 ? new FarmContextInfo(selection) : null,
            null,
            null);
    }
}
