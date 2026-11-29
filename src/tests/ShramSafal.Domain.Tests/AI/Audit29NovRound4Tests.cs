// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 4.
// Each test answers one CTO ruling on the review of round 3 (R1-R6), or the live finding of commit 68bf07949 (R12: an
// irrelevant answer that carried a planned task).
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound4Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    private static string[] Removed(JsonObject row) =>
        row[SaidAmountGuard.RemovedKey]?.AsArray().Select(n => n!.GetValue<string>()).ToArray() ?? [];

    private static string[] Reminders(JsonObject root)
    {
        using var doc = JsonDocument.Parse(root.ToJsonString());
        return PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement).Select(r => r.Title).ToArray();
    }

    private static bool Tagged(JsonObject task, string key) => task[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    // =============================================================================================== R1 a real plan keeps its reminder

    [Theory]
    // what he said; the task's own words (as the model quotes them); the task
    [InlineData("खत संपलं, DAP मागव", "DAP मागव", "खत मागवणे")] // an order to himself, next to a done clause
    [InlineData("खत संपलं, DAP मागव", "खत संपलं, DAP मागव", "खत मागवणे")] // the model quoted the whole sentence
    [InlineData("आज छाटणी झाली, सोमवारी ट्रॅक्टर येईल", "सोमवारी ट्रॅक्टर येईल", "ट्रॅक्टर येणार")]
    [InlineData("आज छाटणी झाली, सोमवारी ट्रॅक्टर येईल", "आज छाटणी झाली, सोमवारी ट्रॅक्टर येईल", "ट्रॅक्टर येणार")]
    [InlineData("आज पाणी दिलं. दोन दिवसांनी फवारणी", "दोन दिवसांनी फवारणी", "फवारणी")]
    [InlineData("आज पाणी दिलं. दोन दिवसांनी फवारणी", "आज पाणी दिलं. दोन दिवसांनी फवारणी", "फवारणी")]
    [InlineData("छाटणी झाली, मजूर बोलवा", "मजूर बोलवा", "मजूर बोलवणे")]
    [InlineData("आज फवारलं, पाऊस गेल्यावर खत", "पाऊस गेल्यावर खत", "खत देणे")]
    [InlineData("आज फवारलं, पाऊस पडेल म्हणून खत ठेवलं", "पाऊस पडेल म्हणून खत ठेवलं", "खत देणे")]
    [InlineData("आज छाटणी केली, नंतर पेस्ट लावीन", "नंतर पेस्ट लावीन", "पेस्ट लावणे")]
    public void A_plan_in_his_own_words_keeps_its_reminder_whatever_else_he_said_was_done(string words, string taskWords, string title)
    {
        Assert.Equal(DoneWorkPlannedTaskGuard.Verdict.Keep, DoneWorkPlannedTaskGuard.Judge(taskWords, string.Empty, words));

        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"{{title}}","sourceText":"{{taskWords}}"}]}""", words);

        var task = Row(root, "plannedTasks");
        Assert.False(task.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.False(task.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal([title], Reminders(root));
    }

    [Theory]
    // an invented task with no words at all
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे"}""")]
    [InlineData("डिझेल दहा लिटर लागलं", """{"title":"डिझेल आणणे","category":"procurement"}""")]
    [InlineData("आज सगळ्या प्लॉटवर सल्फर फवारलं", """{"title":"फवारणी करणे"}""")]
    [InlineData("नेहमीप्रमाणे पाणी दिलं", """{"title":"पाणी देणे","dueHint":"नेहमीप्रमाणे"}""")]
    // an empty sourceText is no words
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","sourceText":"  "}""")]
    // words he did not say
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","sourceText":"सुतळी आणायची आहे"}""")]
    [InlineData("खत संपलं", """{"title":"DAP मागवणे","dueHint":"उद्या","sourceText":"उद्या DAP मागवायचं आहे"}""")]
    // even in a recording that DOES look ahead, a task that quotes nothing is not his plan
    [InlineData("आज फवारलं, उद्या खत द्यायचं", """{"title":"पाणी देणे"}""")]
    public void A_task_that_does_not_quote_him_is_tagged_and_is_never_a_reminder(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        // Round 5 (CTO ruling S1): which of the two tags it gets depends on whether a clause of his overlaps the task (then the
        // clause decides: here always a completed past) or none does. Either way it is tagged and is no reminder.
        var row = Row(root, "plannedTasks");
        Assert.True(Tagged(row, PlannedWorkProjection.TaskWordsMissingKey) || Tagged(row, PlannedWorkProjection.SaidAsDoneKey));
        Assert.NotNull(row["title"]); // tagged, never deleted
        Assert.Empty(Reminders(root));
    }

    [Theory]
    // live R02 / R03: the model quoted the DONE sentence as the task's words
    [InlineData("सुतळीला सव्वाशे रुपये लागले", "सुतळीला सव्वाशे रुपये लागले")]
    [InlineData("डिझेल दहा लिटर लागलं", "डिझेल दहा लिटर लागलं")]
    [InlineData("आज सल्फर फवारलं, उद्या खत टाकायचं आहे", "सल्फर फवारलं")]
    [InlineData("आज ब्लोअरने फवारणी केली", "आज ब्लोअरने फवारणी केली")]
    public void A_task_whose_own_clause_is_a_completed_past_with_nothing_ahead_is_tagged_as_done(string words, string taskWords)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"काम","sourceText":"{{taskWords}}"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(Reminders(root));
    }

    [Fact]
    public void In_one_recording_the_invented_task_the_done_task_and_the_real_plan_are_told_apart()
    {
        var words = "आज सल्फर फवारलं, सुतळीला सव्वाशे रुपये लागले, सोमवारी ट्रॅक्टर येईल";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"सुतळी खरेदी करणे"},{"title":"फवारणी करणे","sourceText":"सल्फर फवारलं"},{"title":"ट्रॅक्टर येणार","sourceText":"सोमवारी ट्रॅक्टर येईल"}]}""",
            words);

        Assert.True(Tagged(Row(root, "plannedTasks", 0), PlannedWorkProjection.SaidAsDoneKey)); // found by its title in the twine clause
        Assert.True(Tagged(Row(root, "plannedTasks", 1), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal(["ट्रॅक्टर येणार"], Reminders(root));
    }

    [Fact]
    public void A_saved_content_document_does_not_project_a_task_tagged_as_not_his_words()
    {
        using var doc = JsonDocument.Parse(
            """{"plannedTasks":[{"id":"a","title":"सुतळी खरेदी करणे","taskWordsMissing":true},{"id":"b","title":"खत टाकणे","dueHint":"उद्या"},{"id":"c","title":"फवारणी","taskWordsMissing":false}]}""");

        var reminders = PlannedWorkProjection.Project(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement);

        Assert.Equal(["b", "c"], reminders.Select(r => r.ItemKey).ToArray());
    }

    [Theory]
    [InlineData("DAP मागव")]
    [InlineData("मजूर बोलवा")]
    [InlineData("सोमवारी ट्रॅक्टर येईल")]
    [InlineData("पाऊस पडेल")]
    [InlineData("मजूर येतील")]
    [InlineData("दोन दिवसांनी फवारणी")]
    [InlineData("आठवड्याने खत")]
    [InlineData("नंतर पाणी")]
    [InlineData("पाऊस गेल्यावर फवारणी")]
    [InlineData("फवारणी करीन")]
    [InlineData("खत टाकू")]
    [InlineData("उद्या खत द्यायचं")]
    public void These_words_look_ahead(string words)
    {
        Assert.True(FutureTenseActivityGuard.LooksAhead(words));
    }

    [Theory]
    [InlineData("सुतळीला सव्वाशे रुपये लागले")]
    [InlineData("डिझेल दहा लिटर लागलं")] // "डिझेल" ends like a future verb and is not one
    [InlineData("तेल आणलं, वेल बांधली")]
    [InlineData("राजूने पाणी दिलं")]
    [InlineData("दोन दिवसात छाटणी झाली")]
    [InlineData("सकाळी पाणी दिलं")] // a time of day with a past verb is when he did it
    public void These_words_do_not(string words)
    {
        Assert.False(FutureTenseActivityGuard.LooksAhead(words));
    }

    // =============================================================================================== R2 negation is read off the clause

    [Theory]
    [InlineData("आज पाणी दिलं नाही", "पाणी दिलं")] // the quoted words leave the "नाही" out
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", "पाणी देता आले")]
    [InlineData("आज छाटणी केली, पाणी दिलं नाही", "पाणी दिलं")]
    [InlineData("फवारणी झाली नव्हती", "फवारणी झाली")]
    public void Words_quoted_out_of_a_negated_clause_are_not_work_done_and_make_no_irrigation_row(string words, string taskWords)
    {
        // Round 9: a negated clause with no sign of intent is not work done AND not a plan - a task made up from it is tagged
        // "not his words" (never "said as done").
        Assert.Equal(DoneWorkPlannedTaskGuard.Verdict.WordsMissing, DoneWorkPlannedTaskGuard.Judge(taskWords, string.Empty, words));

        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"{{taskWords}}"}]}""", words);

        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(root["irrigation"]!.AsArray());
        Assert.Null(DoneWorkPlannedTaskGuard.WateringWords(taskWords, "पाणी देणे", words));
    }

    [Fact]
    public void The_same_words_in_a_clause_that_is_not_negated_are_work_done()
    {
        var words = "आज पाणी दिलं, फवारणी केली नाही";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"पाणी दिलं"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal("पाणी दिलं", Assert.Single(root["irrigation"]!.AsArray())!["sourceText"]!.GetValue<string>());
    }

    // =============================================================================================== R3 / R4 the number beside "प्रत्येकी"

    [Fact]
    public void A_row_quoting_the_head_count_and_the_wage_gives_the_wage_per_person_four_hundred()
    {
        var words = "तीन गडी होते, प्रत्येकी चारशे रुपये दिले";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते, प्रत्येकी चारशे रुपये दिले"}],"activityExpenses":[{"reason":"मजुरी","totalAmount":1200,"sourceText":"तीन गडी होते, प्रत्येकी चारशे रुपये दिले"}]}""",
            words);

        var labour = Row(root, "labour");
        Assert.Equal(400m, labour["wagePerPerson"]!.GetValue<decimal>());
        Assert.Equal(3, labour["count"]!.GetValue<int>());
        Assert.Empty(root["activityExpenses"]!.AsArray());
        Assert.DoesNotContain("1200", root.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public void A_row_quoting_the_head_count_and_tea_money_gives_the_amount_for_each_fifty()
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते"}],"activityExpenses":[{"reason":"चहा","totalAmount":150,"sourceText":"तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले"}]}""",
            words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Empty(Removed(expense));
        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson"));
        Assert.DoesNotContain("150", root.ToJsonString(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("तीन गडी होते, प्रत्येकी चारशे रुपये दिले", 400)]
    [InlineData("पाच बायका होत्या प्रत्येकी साडेतीनशे", 350)]
    [InlineData("प्रत्येकी साडे तीनशे रुपये", 350)]
    [InlineData("आठ जण आले, प्रत्येकाला चारशे पन्नास", 450)]
    [InlineData("दहा माणसं, माणशी 300", 300)]
    [InlineData("चारशे प्रत्येकी दिले, तीन गडी", 400)] // the number right before the word, when none follows it
    public void The_amount_for_each_is_the_number_beside_the_per_person_word_never_the_head_count(string words, int each)
    {
        Assert.Equal((decimal)each, SaidAmountGuard.AmountSaidForEach(words));
    }

    [Theory]
    [InlineData("तीन गडी होते, प्रत्येकी चारशे रुपये दिले", true)]
    [InlineData("पाच बायका होत्या, प्रत्येकी साडेतीनशे रुपये दिले", true)]
    [InlineData("आठ मजूर आले, प्रत्येकाला चारशे", true)]
    [InlineData("दहा जण होते माणशी तीनशे", true)]
    [InlineData("तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले", false)]
    [InlineData("तीन गडी होते, चारशे रुपये दिले", false)] // no per-person word: a sum given, not a wage each
    public void People_and_the_were_there_verb_never_block_a_wage_reading_and_another_purpose_still_does(string words, bool wage)
    {
        Assert.Equal(wage, SaidAmountGuard.ReadsAsWagePerPerson(words));
    }

    // =============================================================================================== R5 "एकाला" is one person

    [Theory]
    [InlineData("एकाला दवाखान्याला दोनशे रुपये दिले")]
    [InlineData("एकाला 200 रुपये दिले")]
    [InlineData("एकीला दोनशे दिले")]
    public void Money_given_to_one_person_is_a_total_not_an_amount_for_each(string words)
    {
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी"}],"activityExpenses":[{"reason":"खर्च","totalAmount":200,"sourceText":"{{words}}"}]}""",
            "तीन गडी होते. " + words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(200m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("amountEach"));
        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson"));
        Assert.False(SaidAmountGuard.ReadsAsWagePerPerson(words));
        Assert.Null(SaidAmountGuard.AmountSaidForEach(words));
    }

    // =============================================================================================== R6 amountEach is a said number too

    [Fact]
    public void An_amount_for_each_he_did_not_say_is_removed_and_named()
    {
        var words = "गड्यांना चहा दिला";
        var expense = Row(Normalize("""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"चहा","amountEach":50,"sourceText":"गड्यांना चहा दिला"}]}""", words), "activityExpenses");

        // Round 6: with no per-person marker the number is read as the total first; it was not said either way, so it goes.
        Assert.False(expense.ContainsKey("amountEach"));
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Equal(["totalAmount"], Removed(expense));
    }

    [Fact]
    public void An_amount_for_each_the_model_got_wrong_is_replaced_by_the_one_beside_the_per_person_word()
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले";
        var expense = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"चहा","amountEach":3,"sourceText":"तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले"}]}""", words),
            "activityExpenses");

        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>());
        Assert.Empty(Removed(expense));
    }

    // =============================================================================================== live R12: an irrelevant answer carries no rows

    private static readonly string[] Buckets =
        ["cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses", "observations", "plannedTasks"];

    [Fact]
    public void Live_R12_an_app_question_keeps_no_planned_task_and_makes_no_reminder()
    {
        var words = "ॲपमध्ये खर्च कसा टाकायचा?";
        var root = Normalize(
            """{"dayOutcome":"IRRELEVANT_INPUT","summary":"हा प्रश्न ॲपबद्दल आहे.","plannedTasks":[{"title":"ॲपमध्ये खर्च कसा टाकायचा याबद्दल मार्गदर्शन","sourceText":"ॲपमध्ये खर्च कसा टाकायचा"}]}""",
            words);

        Assert.Equal("IRRELEVANT_INPUT", root["dayOutcome"]!.GetValue<string>());
        Assert.All(Buckets, bucket => Assert.Empty(root[bucket]!.AsArray()));
        Assert.Empty(Reminders(root));
        Assert.Equal("हा प्रश्न ॲपबद्दल आहे.", root["summary"]!.GetValue<string>()); // the polite answer stays
    }

    [Fact]
    public void An_irrelevant_answer_that_is_not_flipped_carries_no_row_in_any_bucket()
    {
        var words = "हे ॲप कसं वापरायचं ते सांगा";
        var root = Normalize(
            """{"dayOutcome":"IRRELEVANT_INPUT","cropActivities":[{"title":"फवारणी","sourceText":"फवारणी केली"}],"irrigation":[{}],"labour":[{"count":2}],"inputs":[{"productName":"X"}],"machinery":[{"type":"tractor"}],"activityExpenses":[{"reason":"y"}],"observations":[{"noteType":"observation","textRaw":"ॲप"}],"plannedTasks":[{"title":"ॲप शिकणे"}]}""",
            words);

        Assert.Equal("IRRELEVANT_INPUT", root["dayOutcome"]!.GetValue<string>());
        Assert.All(Buckets, bucket => Assert.Empty(root[bucket]!.AsArray()));
    }

    [Fact]
    public void An_answer_called_irrelevant_that_holds_work_in_his_own_words_is_flipped_and_keeps_every_row()
    {
        var words = "आज उसाला पाणी दिलं, उद्या खत द्यायचं";
        var root = Normalize(
            """{"dayOutcome":"IRRELEVANT_INPUT","irrigation":[{"sourceText":"उसाला पाणी दिलं"}],"plannedTasks":[{"title":"खत देणे","dueHint":"उद्या","sourceText":"उद्या खत द्यायचं"}]}""",
            words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Single(root["irrigation"]!.AsArray());
        Assert.Equal(["खत देणे"], Reminders(root));
    }
}
