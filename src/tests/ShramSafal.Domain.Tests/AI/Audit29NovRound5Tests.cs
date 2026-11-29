// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 5.
// Each test answers one CTO ruling on the review of round 4: S1 (a real plan keeps its reminder when the model's quote is
// missing or inexact), S2 (a correction does not kill a reminder), S4 (future verbs are a fixed list), S7 (the amount for
// each is money).
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound5Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    private static string[] Reminders(JsonObject root)
    {
        using var doc = JsonDocument.Parse(root.ToJsonString());
        return PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement).Select(r => r.Title).ToArray();
    }

    private static bool Tagged(JsonObject task, string key) => task[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    // =============================================================================================== S1 a real plan keeps its reminder

    [Theory]
    // what he said; the task as the model wrote it; the reminder
    // the live T7 shape: no sourceText at all
    [InlineData("उद्या सल्फर फवारायचं आहे", """{"title":"सल्फर फवारणे","dueHint":"उद्या","category":"maintenance"}""", "सल्फर फवारणे")]
    // the same with its exact quote
    [InlineData("उद्या सल्फर फवारायचं आहे", """{"title":"सल्फर फवारणे","dueHint":"उद्या","sourceText":"उद्या सल्फर फवारायचं आहे"}""", "सल्फर फवारणे")]
    // a digit written for the number word he said
    [InlineData("उद्या दोन पोती खत टाकायचं आहे", """{"title":"खत टाकणे","sourceText":"उद्या 2 पोती खत टाकायचं आहे"}""", "खत टाकणे")]
    // two fragments of the sentence joined
    [InlineData("उद्या सकाळी लवकर खत टाकायचं आहे", """{"title":"खत टाकणे","sourceText":"उद्या ... खत टाकायचं"}""", "खत टाकणे")]
    [InlineData("उद्या सकाळी लवकर खत टाकायचं आहे", """{"title":"खत टाकणे","sourceText":"उद्या खत टाकायचं"}""", "खत टाकणे")]
    // a paraphrased quote
    [InlineData("खत संपलं, उद्या डीएपी मागवायचं आहे", """{"title":"डीएपी मागवणे","sourceText":"उद्या डीएपी मागवणार"}""", "डीएपी मागवणे")]
    // no quote, in a recording that also reports done work: the task finds ITS clause, not the done one
    [InlineData("आज सल्फर फवारलं, उद्या खुरपणी करायची आहे", """{"title":"खुरपणी करणे"}""", "खुरपणी करणे")]
    [InlineData("आज छाटणी झाली, सोमवारी ट्रॅक्टर येईल", """{"title":"ट्रॅक्टर येणार"}""", "ट्रॅक्टर येणार")]
    public void A_real_plan_keeps_its_reminder_when_the_quote_is_missing_or_inexact(string words, string task, string title)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        var row = Row(root, "plannedTasks");
        Assert.False(row.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(row.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal([title], Reminders(root));
    }

    [Theory]
    // live R02 / R03: a past-only transcript, a task the model made up about it
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे"}""")]
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","dueHint":"","sourceText":"सुतळीला सव्वाशे रुपये लागले"}""")]
    [InlineData("सुतळीला सव्वाशे रुपये लागले", """{"title":"सुतळी खरेदी करणे","sourceText":"सुतळी आणायची आहे"}""")]
    [InlineData("डिझेल दहा लिटर लागलं", """{"title":"डिझेल आणणे","category":"procurement"}""")]
    [InlineData("डिझेल दहा लिटर लागलं", """{"title":"डिझेल आणणे","sourceText":"डिझेल दहा लिटर लागलं"}""")]
    [InlineData("आज सगळ्या प्लॉटवर सल्फर फवारलं", """{"title":"फवारणी करणे"}""")]
    [InlineData("नेहमीप्रमाणे पाणी दिलं", """{"title":"पाणी देणे","dueHint":"नेहमीप्रमाणे"}""")]
    public void A_task_made_up_over_a_past_only_transcript_stays_dropped(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        // Its clause is found (by quote or by overlap) and holds nothing ahead, so it is no reminder: tagged "said as done" when
        // the clause holds a work verb, "not his words" when it does not (round 11: "... रुपये लागले" is not work).
        var planned = Row(root, "plannedTasks");
        Assert.True(Tagged(planned, PlannedWorkProjection.SaidAsDoneKey) || Tagged(planned, PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Empty(Reminders(root));
    }

    [Theory]
    // nothing he said has anything to do with the task
    [InlineData("आज फवारलं, उद्या खत द्यायचं", """{"title":"पाणी देणे"}""")]
    [InlineData("खत संपलं", """{"title":"ट्रॅक्टर बोलवणे","sourceText":"उद्या ट्रॅक्टर बोलवायचा आहे"}""")]
    [InlineData("आज आठ मजूर होते", """{"title":"काम करणे"}""")] // a title of stop words only names no work
    public void Only_a_task_that_overlaps_no_clause_at_all_is_tagged_as_not_his_words(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Empty(Reminders(root));
    }

    [Theory]
    // the task's words; the transcript; the clause it resolves to
    [InlineData("सल्फर फवारणे", "आज पाणी दिलं, उद्या सल्फर फवारायचं आहे", "उद्या सल्फर फवारायचं आहे")]
    [InlineData("खत टाकणे उद्या 2 पोती खत टाकायचं आहे", "आज छाटणी केली. उद्या दोन पोती खत टाकायचं आहे", "उद्या दोन पोती खत टाकायचं आहे")]
    [InlineData("सुतळी खरेदी करणे", "आज छाटणी केली, सुतळीला सव्वाशे रुपये लागले", "सुतळीला सव्वाशे रुपये लागले")]
    [InlineData("पाणी देणे", "आज फवारलं, उद्या खत द्यायचं", null)]
    [InlineData("काम करणे", "आज आठ मजूर होते", null)]
    public void The_clause_with_the_best_word_overlap_is_the_task_s_clause(string taskWords, string transcript, string? clause)
    {
        Assert.Equal(clause, DoneWorkPlannedTaskGuard.BestOverlappingClause(taskWords, transcript));
    }

    // =============================================================================================== S2 a correction does not kill a reminder

    private const string EntryWithReminder = """
        {"inputs":[{"id":"p1","productName":"युरिया","rawProductName":"युरिया","method":"Soil","sourceText":"युरिया टाकला"}],
         "plannedTasks":[{"id":"t1","title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचं आहे"}]}
        """;

    private static JsonObject Correct(string answer, string entryJson, string words)
    {
        using var entry = JsonDocument.Parse(entryJson);
        var corrected = CorrectionGuard.Apply(Normalize(answer, words).ToJsonString(), entry.RootElement, words);
        var restored = CorrectionKeptAmounts.Restore(corrected, entry.RootElement);
        return JsonNode.Parse(CorrectionKeptAmounts.KeepEntryReminders(restored, entry.RootElement))!.AsObject();
    }

    [Fact]
    public void Correcting_a_log_that_has_a_reminder_keeps_the_reminder()
    {
        // He changes the product. The answer repeats the entry, reminder included; today's words do not hold the reminder.
        var words = "युरिया नाही, डीएपी";
        var answer = """
            {"dayOutcome":"WORK_RECORDED",
             "inputs":[{"id":"p1","productName":"DAP","rawProductName":"डीएपी","method":"Soil","sourceText":"युरिया टाकला"}],
             "plannedTasks":[{"id":"t1","title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचं आहे"},
                             {"title":"पाणी देणे"}]}
            """;

        // Before the fix: the AI edge tags the entry's own reminder, because "उद्या खत टाकायचं आहे" is not in today's words.
        Assert.True(Tagged(Row(Normalize(answer, words), "plannedTasks"), PlannedWorkProjection.TaskWordsMissingKey));

        var root = Correct(answer, EntryWithReminder, words);

        var kept = root["plannedTasks"]!.AsArray().OfType<JsonObject>().Single(t => t["id"]?.GetValue<string>() == "t1");
        Assert.False(kept.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Contains("खत टाकणे", Reminders(root));
        // A task the correction itself adds is not in the entry: it goes through the normal rules, and this one is nobody's words.
        Assert.DoesNotContain("पाणी देणे", Reminders(root));
    }

    [Fact]
    public void Changing_the_day_of_a_planned_task_keeps_the_task_with_its_new_day()
    {
        var words = "उद्या नाही, परवा";
        var answer = """
            {"dayOutcome":"NO_WORK_PLANNED",
             "plannedTasks":[{"id":"t1","title":"खत टाकणे","dueHint":"परवा","sourceText":"उद्या खत टाकायचं आहे"}]}
            """;

        var root = Correct(answer, EntryWithReminder, words);

        var task = root["plannedTasks"]!.AsArray().OfType<JsonObject>().Single(t => t["id"]?.GetValue<string>() == "t1");
        Assert.False(task.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.False(task.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal("परवा", task["dueHint"]!.GetValue<string>());
        Assert.Equal(["खत टाकणे"], Reminders(root));
    }

    [Fact]
    public void The_untag_alone_touches_only_a_task_that_is_in_the_entry()
    {
        using var entry = JsonDocument.Parse(EntryWithReminder);
        var answer = """{"plannedTasks":[{"id":"t1","title":"खत टाकणे","taskWordsMissing":true},{"title":"खत टाकणे","taskWordsMissing":true,"saidAsDone":true},{"title":"पाणी देणे","taskWordsMissing":true}]}""";

        var tasks = JsonNode.Parse(CorrectionKeptAmounts.KeepEntryReminders(answer, entry.RootElement))!["plannedTasks"]!.AsArray();

        Assert.False(tasks[0]!.AsObject().ContainsKey(PlannedWorkProjection.TaskWordsMissingKey)); // the same id
        Assert.False(tasks[1]!.AsObject().ContainsKey(PlannedWorkProjection.TaskWordsMissingKey)); // the same title
        // Round 7 (final review, M1): an entry task is not re-judged by EITHER rule; it ends with the tags it had in the entry (none).
        Assert.False(tasks[1]!.AsObject().ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.True(tasks[2]![PlannedWorkProjection.TaskWordsMissingKey]!.GetValue<bool>()); // not in the entry: stays
    }

    // =============================================================================================== S4 future verbs are a fixed list

    [Theory]
    [InlineData("इथरेल फवारलं")] // a product that ends like a future verb
    [InlineData("बागेतील तण काढलं")] // a place word that ends like one
    [InlineData("डिझेल भरलं, इथरेल फवारलं")]
    [InlineData("शेतातील पाणी काढलं, मोबाईल वरून मजूर बोलवले")]
    public void A_done_clause_with_a_word_that_only_ends_like_a_future_verb_stays_tagged_as_done(string words)
    {
        Assert.False(FutureTenseActivityGuard.LooksAhead(words));

        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"काम","sourceText":"{{words}}"}]}""", words);

        Assert.True(Tagged(Row(root, "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(Reminders(root));
    }

    [Theory]
    [InlineData("सोमवारी ट्रॅक्टर येईल")]
    [InlineData("मजूर येतील")]
    [InlineData("पाऊस पडेल")]
    [InlineData("खत मिळेल")]
    [InlineData("छाटणी होईल")]
    [InlineData("तो फवारणी करेल")]
    public void A_listed_future_verb_still_looks_ahead(string words)
    {
        Assert.True(FutureTenseActivityGuard.LooksAhead(words));
    }

    // =============================================================================================== S7 the amount for each is money

    [Fact]
    public void Two_teas_each_and_twenty_rupees_does_not_give_an_amount_for_each_of_two()
    {
        var words = "प्रत्येकी दोन चहा दिले, वीस रुपये";
        Assert.Null(SaidAmountGuard.AmountSaidForEach(words));

        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी"}],"activityExpenses":[{"reason":"चहा","totalAmount":20,"sourceText":"प्रत्येकी दोन चहा दिले, वीस रुपये"}]}""",
            "तीन गडी होते. " + words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.False(expense.ContainsKey("amountEach"));
        Assert.Equal(20m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson"));
    }

    [Theory]
    [InlineData("प्रत्येकी चारशे रुपये दिले", 400)]
    [InlineData("प्रत्येकी चारशे", 400)]
    [InlineData("प्रत्येकी चारशे दिले", 400)]
    [InlineData("प्रत्येकी पन्नास रुपये चहाला दिले", 50)]
    [InlineData("माणशी 300 रु", 300)]
    [InlineData("चारशे रुपये प्रत्येकी दिले", 400)]
    public void A_number_beside_the_per_person_word_that_is_money_is_the_amount_for_each(string words, int each)
    {
        Assert.Equal((decimal)each, SaidAmountGuard.AmountSaidForEach(words));
    }

    [Theory]
    [InlineData("प्रत्येकी दोन चहा दिले")]
    [InlineData("प्रत्येकी तीन पोती उचलली")]
    [InlineData("प्रत्येकाला दोन वडापाव")]
    public void A_number_of_things_beside_the_per_person_word_is_not(string words)
    {
        Assert.Null(SaidAmountGuard.AmountSaidForEach(words));
    }
}
