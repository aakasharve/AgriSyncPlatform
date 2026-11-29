// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 7.
// The two conditions of the final review: M1 (a correction must not re-judge a reminder the entry already had) and M2 (a
// fragment quote must not turn "fifty each" into a total of fifty).
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound7Tests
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

    /// <summary>The whole correction path, as the handler runs it.</summary>
    private static JsonObject Correct(string answer, string entryJson, string words)
    {
        using var entry = JsonDocument.Parse(entryJson);
        var corrected = CorrectionGuard.Apply(Normalize(answer, words).ToJsonString(), entry.RootElement, words);
        var restored = CorrectionKeptAmounts.Restore(corrected, entry.RootElement);
        return JsonNode.Parse(CorrectionKeptAmounts.KeepEntryReminders(restored, entry.RootElement))!.AsObject();
    }

    // =============================================================================================== M1 a correction does not re-judge an old reminder

    private const string EntryWithUreaTask = """
        {"inputs":[{"id":"p1","productName":"DAP","rawProductName":"डीएपी","method":"Soil","sourceText":"डीएपी टाकलं"}],
         "plannedTasks":[{"id":"t1","title":"युरिया टाकणे","sourceText":"युरिया टाकायचा आहे"}]}
        """;

    [Fact]
    public void The_reviewer_s_case_a_correction_in_the_past_tense_does_not_tag_the_entry_s_reminder_as_done()
    {
        // He corrects the product of a saved log. The old reminder "युरिया टाकणे" shares words with the correction, and the
        // correction is past tense ("टाकलं होतं").
        var words = "खत टाकलं होतं, युरिया";
        var answer = """
            {"dayOutcome":"WORK_RECORDED",
             "inputs":[{"id":"p1","productName":"Urea","rawProductName":"युरिया","method":"Soil","sourceText":"डीएपी टाकलं"}],
             "plannedTasks":[{"id":"t1","title":"युरिया टाकणे","sourceText":"युरिया टाकायचा आहे"}]}
            """;

        // The fault: judged on its own, the AI edge reads the old task against the correction's words and calls it done.
        Assert.True(Tagged(Row(Normalize(answer, words), "plannedTasks"), PlannedWorkProjection.SaidAsDoneKey));

        var root = Correct(answer, EntryWithUreaTask, words);

        var task = root["plannedTasks"]!.AsArray().OfType<JsonObject>().Single(t => t["id"]?.GetValue<string>() == "t1");
        Assert.False(task.ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.False(task.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal(["युरिया टाकणे"], Reminders(root));
    }

    [Theory]
    // the tags the AI edge put on the answer's task now; the tags the task had in the entry
    [InlineData(true, false, false, false)]
    [InlineData(false, true, false, false)]
    [InlineData(true, true, false, false)]
    [InlineData(false, false, false, false)]
    // a task that WAS tagged in the entry keeps exactly that tag, whatever the correction made of it
    [InlineData(false, false, true, false)]
    [InlineData(false, true, true, false)]
    [InlineData(true, false, false, true)]
    [InlineData(true, true, true, true)]
    public void An_entry_task_ends_with_exactly_the_tags_it_had_in_the_entry(bool doneNow, bool missingNow, bool doneBefore, bool missingBefore)
    {
        static string Tags(bool done, bool missing) =>
            (done ? ""","saidAsDone":true""" : string.Empty) + (missing ? ""","taskWordsMissing":true""" : string.Empty);

        using var entry = JsonDocument.Parse($$"""{"plannedTasks":[{"id":"t1","title":"युरिया टाकणे"{{Tags(doneBefore, missingBefore)}}}]}""");
        var answer = $$"""{"plannedTasks":[{"id":"t1","title":"युरिया टाकणे"{{Tags(doneNow, missingNow)}}}]}""";

        var task = JsonNode.Parse(CorrectionKeptAmounts.KeepEntryReminders(answer, entry.RootElement))!["plannedTasks"]![0]!.AsObject();

        Assert.Equal(doneBefore, Tagged(task, PlannedWorkProjection.SaidAsDoneKey));
        Assert.Equal(missingBefore, Tagged(task, PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal(doneBefore, task.ContainsKey(PlannedWorkProjection.SaidAsDoneKey)); // lifted means gone, not "false"
        Assert.Equal(missingBefore, task.ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
    }

    [Fact]
    public void A_task_the_correction_itself_adds_still_goes_through_the_normal_rules()
    {
        var words = "खत टाकलं होतं, युरिया";
        var answer = """
            {"dayOutcome":"WORK_RECORDED",
             "plannedTasks":[{"id":"t1","title":"युरिया टाकणे","sourceText":"युरिया टाकायचा आहे"},
                             {"title":"खत टाकणे","sourceText":"खत टाकलं होतं"},
                             {"title":"पाणी देणे"}]}
            """;

        var root = Correct(answer, EntryWithUreaTask, words);

        var tasks = root["plannedTasks"]!.AsArray().OfType<JsonObject>().ToList();
        var added = tasks.Single(t => t["title"]?.GetValue<string>() == "खत टाकणे");
        Assert.True(Tagged(added, PlannedWorkProjection.SaidAsDoneKey)); // his own past words: not a plan
        var invented = tasks.Single(t => t["title"]?.GetValue<string>() == "पाणी देणे");
        Assert.True(Tagged(invented, PlannedWorkProjection.TaskWordsMissingKey)); // nobody's words
        Assert.Equal(["युरिया टाकणे"], Reminders(root));
    }

    // =============================================================================================== M2 a fragment quote keeps "each"

    [Theory]
    // the row quotes only part of the clause, in the words' own order or not; the "प्रत्येकी" is in the clause, not in the quote
    [InlineData("चहाला पन्नास रुपये दिले")] // the reviewer's fragment
    [InlineData("पन्नास रुपये चहाला दिले")]
    [InlineData("पन्नास रुपये चहाला")]
    public void A_row_quoting_a_fragment_of_a_per_person_clause_keeps_the_amount_for_each(string quote)
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते"}],"activityExpenses":[{"reason":"चहा","amountEach":50,"sourceText":"{{quote}}"}]}""",
            words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Equal(quote, expense["sourceText"]!.GetValue<string>());
        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson"));
    }

    [Fact]
    public void A_per_person_word_in_ANOTHER_clause_does_not_make_a_plain_expense_an_amount_for_each()
    {
        // The wage clause has "प्रत्येकी"; the twine clause does not. The twine row quotes its own clause.
        var words = "तीन गडी होते, प्रत्येकी चारशे रुपये दिले, सुतळीला पन्नास रुपये लागले";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"wagePerPerson":400,"sourceText":"तीन गडी होते, प्रत्येकी चारशे रुपये दिले"}],"activityExpenses":[{"reason":"सुतळी","amountEach":50,"sourceText":"सुतळीला पन्नास रुपये लागले"}]}""",
            words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(50m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("amountEach"));
    }

    [Fact]
    public void Live_Y9_still_gives_the_total_two_hundred()
    {
        var words = "एकाला दवाखान्याला दोनशे रुपये दिले";
        var expense = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"दवाखाना","amountEach":200,"sourceText":"दवाखान्याला दोनशे रुपये दिले"}]}""", words),
            "activityExpenses");

        Assert.Equal(200m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("amountEach"));
    }
}
