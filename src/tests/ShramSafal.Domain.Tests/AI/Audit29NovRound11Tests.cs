// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 11.
// The review of rounds 7 to 10: T1 (an observation must never become a work row), T2 (an observation with no place word must
// not cancel the other-plot stop), T3 (a blocked day must not be missed), T4 (a plan with a date or a time keeps its
// reminder), T5 (a due hint must be his words), T6 (no second watering row).
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound11Tests
{
    private static readonly string[] DoneBuckets = ["cropActivities", "irrigation", "inputs", "machinery", "labour", "activityExpenses"];

    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    private static bool Tagged(JsonObject task, string key) => task[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    private static int DoneRowCount(JsonObject root) => DoneBuckets.Sum(b => root[b] is JsonArray rows ? rows.Count : 0);

    private static string[] Reminders(JsonObject root)
    {
        using var doc = JsonDocument.Parse(root.ToJsonString());
        return PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement).Select(r => r.Title).ToArray();
    }

    // =============================================================================================== T1 what he saw never becomes work

    [Theory]
    // what he said (something he SAW, in the past tense); the follow-up task the model made up from it
    [InlineData("पानांवर भुरी आली", """{"title":"भुरीवर फवारणी करणे","sourceText":"पानांवर भुरी आली"}""")]
    [InlineData("पानांवर भुरी आली", """{"title":"भुरीवर फवारणी करणे"}""")]
    [InlineData("आज थंडी जास्त होती", """{"title":"थंडीपासून बागेचे संरक्षण करणे","sourceText":"आज थंडी जास्त होती"}""")]
    [InlineData("आज थंडी जास्त होती", """{"title":"थंडीपासून बागेचे संरक्षण करणे"}""")]
    [InlineData("नवीन फूट चांगली आली आहे", """{"title":"फूट बांधणे","sourceText":"नवीन फूट चांगली आली आहे"}""")]
    [InlineData("नवीन फूट चांगली आली आहे", """{"title":"नवीन फूट बांधणे"}""")]
    // more of the same kind: it ran out, it was needed, it went, it fell
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","sourceText":"सुतळीला सव्वाशे रुपये लागले"}""")]
    [InlineData("डिझेल दहा लिटर लागलं", """{"title":"डिझेल आणणे"}""")]
    [InlineData("खत संपलं", """{"title":"खत आणणे","sourceText":"खत संपलं"}""")]
    [InlineData("रात्री पाऊस पडला", """{"title":"पावसानंतर फवारणी करणे","sourceText":"रात्री पाऊस पडला"}""")]
    public void A_task_made_up_from_something_he_saw_gives_the_observation_only_no_work_row_and_no_reminder(string words, string task)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"observation","textRaw":"{{words}}","sourceText":"{{words}}"}],"plannedTasks":[{{task}}]}""";

        var root = Normalize(raw, words);

        var row = Row(root, "plannedTasks");
        Assert.True(Tagged(row, PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(row.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(Reminders(root));
        Assert.Empty(root["cropActivities"]!.AsArray()); // what he saw is not written as work he did
        Assert.Equal(0, DoneRowCount(root));
        Assert.Equal(words, Assert.Single(root["observations"]!.AsArray())!["textRaw"]!.GetValue<string>());
    }

    [Theory]
    // the same three, when the model wrote NO observation row: still no work row (the clause holds no work verb)
    [InlineData("पानांवर भुरी आली", "भुरीवर फवारणी करणे")]
    [InlineData("आज थंडी जास्त होती", "थंडीपासून संरक्षण करणे")]
    [InlineData("नवीन फूट चांगली आली आहे", "फूट बांधणे")]
    public void Without_an_observation_row_a_clause_with_no_work_verb_is_still_not_work(string words, string title)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"{{title}}","sourceText":"{{words}}"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal(0, DoneRowCount(root));
        Assert.Empty(Reminders(root));
    }

    [Fact]
    public void A_clause_an_observation_stands_for_is_not_done_work_even_with_a_work_verb_in_it()
    {
        // "the leaves burnt where the fertilizer was put": he reports damage; the model filed it as an issue AND made up a task.
        var words = "खत टाकलं तिथे पानं जळली";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"खत टाकलं तिथे पानं जळली"}],"plannedTasks":[{"title":"खत टाकणे","sourceText":"खत टाकलं तिथे पानं जळली"}]}""",
            words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal(0, DoneRowCount(root));
    }

    [Theory]
    [InlineData("पाणी दिलं", true)]
    [InlineData("सल्फर फवारलं", true)]
    [InlineData("बागेतील तण काढलं", true)]
    [InlineData("फवारणी झाली", true)]
    [InlineData("आज छाटणी झाली", true)]
    [InlineData("खुरपणी उरकली", true)]
    [InlineData("काम झालं", true)]
    [InlineData("पानांवर भुरी आली", false)]
    [InlineData("आज थंडी जास्त होती", false)]
    [InlineData("नवीन फूट चांगली आली आहे", false)]
    [InlineData("सुतळीला सव्वाशे रुपये लागले", false)]
    [InlineData("खत संपलं", false)]
    [InlineData("मजूर गेले", false)]
    [InlineData("भुरी झाली", false)] // "happened" after something that is not work
    [InlineData("पाणी झालं", false)]
    public void What_counts_as_work_done(string words, bool work)
    {
        Assert.Equal(work, FutureTenseActivityGuard.SaysWorkDone(words));
    }

    [Fact]
    public void Real_done_work_misfiled_as_a_task_is_still_tagged_and_since_round_12_gets_no_row()
    {
        // Round 12 (CTO ruling after the 1,549-log test): the tag and the reminder suppression stay; the server writes no
        // done row from a task any more (9 of 10 such rows on real Gemini answers were wrong). Only a watering keeps its row.
        var words = "खत टाकलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"खत देणे"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(root["cropActivities"]!.AsArray());
    }

    // =============================================================================================== T2 an unplaced note is neutral

    private static JsonObject Place(string raw, VoiceParseContext context, string words) =>
        JsonNode.Parse(PlaceSaidClassifier.Apply(Normalize(raw, words).ToJsonString(), context, words))!.AsObject();

    [Fact]
    public void A_note_with_no_place_word_does_not_cancel_the_stop_for_work_on_another_plot()
    {
        var words = "उसाला पाणी दिलं, पानं पिवळी दिसतायत";
        var root = Place(
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाला पाणी दिलं"}],"observations":[{"noteType":"issue","textRaw":"पानं पिवळी दिसतायत","sourceText":"पानं पिवळी दिसतायत"}]}""",
            Farm("द्राक्ष 1"),
            words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Row(root, "irrigation")[PlaceSaidClassifier.PlaceKindKey]!.GetValue<string>());
        Assert.Null(Row(root, "observations")[PlaceSaidClassifier.PlaceKindKey]); // the note itself names no place
        Assert.Equal("plot-cane", root["suggestedContext"]!["plotId"]!.GetValue<string>()); // and the recording is still stopped
        Assert.Equal("otherPlaceSaid", root["suggestedContext"]!["reason"]!.GetValue<string>());
    }

    [Fact]
    public void Live_O16_an_observation_only_recording_about_the_sugarcane_is_still_stopped()
    {
        var words = "ऊसाच्या प्लॉटमध्ये तांबेरा दिसला";
        var root = Place(
            """{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"issue","textRaw":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला","placeSaid":"ऊसाच्या प्लॉटमध्ये","severity":"important"}],"plannedTasks":[{"title":"तांबेरा नियंत्रणासाठी उपाययोजना करणे","placeSaid":"ऊसाच्या प्लॉटमध्ये","sourceText":"ऊसाच्या प्लॉटमध्ये तांबेरा दिसला"}]}""",
            Farm("द्राक्ष 1"),
            words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Row(root, "observations")[PlaceSaidClassifier.PlaceKindKey]!.GetValue<string>());
        Assert.Equal("plot-cane", root["suggestedContext"]!["plotId"]!.GetValue<string>());
        Assert.Equal(0, DoneRowCount(root));
        Assert.Empty(Reminders(root));
    }

    [Theory]
    // a PLACED note that points at the chosen plot still blocks a whole-recording move
    [InlineData("उसाला पाणी दिलं, द्राक्षात भुरी दिसली", """{"noteType":"issue","textRaw":"द्राक्षात भुरी दिसली"}""")]
    // only notes, none of them placed: nothing points anywhere
    [InlineData("पानं पिवळी दिसतायत", null)]
    public void A_placed_note_on_the_chosen_plot_still_blocks_the_move_and_unplaced_notes_alone_move_nothing(string words, string? placedNote)
    {
        var raw = placedNote is null
            ? """{"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"पानं पिवळी दिसतायत"}]}"""
            : $$"""{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाला पाणी दिलं"}],"observations":[{{placedNote}}]}""";

        Assert.Null(Place(raw, Farm("द्राक्ष 1"), words)["suggestedContext"]);
    }

    // =============================================================================================== T3 a blocked day is not missed

    private static string Labelled(string words) =>
        Normalize($$"""{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"observation","textRaw":"{{words}}","sourceText":"{{words}}"}]}""", words)["dayOutcome"]!.GetValue<string>();

    [Theory]
    [InlineData("फवारणी नाही झाली")] // the "not" before the verb
    [InlineData("पाणी देऊ शकलो नाही")] // could not
    [InlineData("मजूर आलेच नाहीत")] // emphatic
    [InlineData("काम बंद होतं")] // work was stopped
    [InlineData("फवारणी राहिली")] // work was left undone
    [InlineData("आज पाऊस आला म्हणून फवारणी नाही केली")]
    [InlineData("गडी नाही आले")]
    public void A_blocked_day_keeps_its_label_however_he_says_it(string words)
    {
        Assert.True(FutureTenseActivityGuard.SaysWorkDidNotHappen(words));
        Assert.Equal("DISTURBANCE_RECORDED", Labelled(words));
    }

    [Theory]
    [InlineData("पाऊस आला नाही")] // weather that did not come is not blocked work
    [InlineData("पाऊस नाही आला")]
    [InlineData("आज थंडी पडली नाही")]
    [InlineData("पाणी बंद केलं")] // "बंद" after something that is not work: he turned the water off
    public void Weather_that_did_not_come_is_not_blocked_work(string words)
    {
        Assert.False(FutureTenseActivityGuard.SaysWorkDidNotHappen(words));
        Assert.Equal("WORK_RECORDED", Labelled(words));
    }

    // =============================================================================================== T4 a date or a time of day

    [Theory]
    [InlineData("पंधरा तारखेला छाटणी", """{"title":"छाटणी करणे","sourceText":"पंधरा तारखेला छाटणी"}""", "छाटणी करणे")]
    [InlineData("पंधरा तारखेला छाटणी", """{"title":"छाटणी करणे"}""", "छाटणी करणे")]
    [InlineData("संध्याकाळी फवारणी", """{"title":"फवारणी करणे","sourceText":"संध्याकाळी फवारणी"}""", "फवारणी करणे")]
    [InlineData("रात्री पाणी", """{"title":"पाणी देणे","sourceText":"रात्री पाणी"}""", "पाणी देणे")]
    [InlineData("आज छाटणी केली, संध्याकाळी फवारणी", """{"title":"फवारणी करणे","sourceText":"संध्याकाळी फवारणी"}""", "फवारणी करणे")]
    [InlineData("रात्री उसाला पाणी", """{"title":"उसाला पाणी देणे"}""", "उसाला पाणी देणे")] // "उसाला" is "to the cane", not a past verb
    public void A_plan_with_a_date_or_a_time_of_day_and_no_past_word_keeps_its_reminder(string words, string task, string reminder)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        var row = Row(root, "plannedTasks");
        Assert.False(row.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(row.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal([reminder], Reminders(root));
    }

    [Fact]
    public void A_time_of_day_with_a_past_verb_is_when_he_did_it()
    {
        var words = "सकाळी पाणी दिलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"सकाळी पाणी दिलं"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(Reminders(root));
        Assert.Equal("सकाळी पाणी दिलं", Assert.Single(root["irrigation"]!.AsArray())!["sourceText"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("पंधरा तारखेला छाटणी", true)]
    [InlineData("संध्याकाळी फवारणी", true)]
    [InlineData("रात्री पाणी", true)]
    [InlineData("सकाळी पाणी दिलं", false)]
    [InlineData("रात्री पाऊस पडला", false)] // what the weather did
    [InlineData("सकाळी दव पडलं होतं", false)]
    [InlineData("सकाळी धुकं दिसलं", false)]
    [InlineData("रात्री थंडी आहे", false)] // a state, not a plan
    public void A_date_or_time_is_a_sign_of_intent_only_when_the_clause_reports_nothing(string words, bool intent)
    {
        Assert.Equal(intent, FutureTenseActivityGuard.LooksAhead(words));
    }

    // =============================================================================================== T5 a due hint must be his words

    [Theory]
    // a task the model made up, with a "tomorrow" the farmer never said, over a transcript that only looks back
    [InlineData("पानांवर भुरी दिसली", """{"title":"भुरीवर फवारणी","dueHint":"उद्या"}""")]
    [InlineData("खत संपलं", """{"title":"खत आणणे","dueHint":"उद्या","sourceText":"खत संपलं"}""")]
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","dueHint":"परवा"}""")]
    public void A_due_hint_the_model_wrote_does_not_make_a_made_up_task_a_plan(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Empty(Reminders(root));
        Assert.Equal(0, DoneRowCount(root));
    }

    [Theory]
    [InlineData("पानांवर भुरी दिसली, उद्या फवारणी", """{"title":"भुरीवर फवारणी","dueHint":"उद्या"}""")] // the "उद्या" is his
    [InlineData("आज पाणी दिलं. पाऊस गेला की फवारणी करू", """{"title":"फवारणी करणे","dueHint":"पाऊस गेल्यावर","sourceText":"पाऊस गेला की फवारणी करू"}""")] // live R06: the hint is reworded, the clause carries the intent
    public void A_due_hint_he_said_or_a_clause_with_intent_keeps_the_reminder(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Single(Reminders(root));
    }

    // =============================================================================================== T6 no second watering row

    [Theory]
    // one watering said; the answer already holds an irrigation row that quotes nothing, or quotes it another way
    [InlineData("""{"source":"विहीर"}""")]
    [InlineData("""{"sourceText":"पाणी"}""")]
    [InlineData("""{"notes":"सकाळी"}""")]
    public void One_watering_said_and_one_irrigation_row_there_no_second_row_is_written(string irrigationRow)
    {
        var words = "आज विहिरीचं पाणी दिलं";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","irrigation":[{{irrigationRow}}],"plannedTasks":[{"title":"पाणी देणे","sourceText":"आज विहिरीचं पाणी दिलं"}]}""",
            words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Single(root["irrigation"]!.AsArray());
        Assert.Empty(root["cropActivities"]!.AsArray());
    }

    [Fact]
    public void Two_waterings_said_and_a_row_for_only_one_the_other_still_gets_its_row()
    {
        var words = "सकाळी द्राक्षाला पाणी दिलं, संध्याकाळी उसाला पाणी दिलं";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"सकाळी द्राक्षाला पाणी दिलं"}],"plannedTasks":[{"title":"उसाला पाणी देणे","sourceText":"संध्याकाळी उसाला पाणी दिलं"}]}""",
            words);

        Assert.Equal(
            ["सकाळी द्राक्षाला पाणी दिलं", "संध्याकाळी उसाला पाणी दिलं"],
            root["irrigation"]!.AsArray().Select(r => r!["sourceText"]!.GetValue<string>()).ToArray());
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
