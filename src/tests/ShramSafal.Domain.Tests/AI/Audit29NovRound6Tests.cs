// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 6.
// Two faults from the 36-sentence live run on the merged candidate (cand-live-set6.json): Y9 (a real expense written as
// "amount for each" with no total) and X4 (the model's follow-up question filed as a planned task).
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound6Tests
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

    // =============================================================================================== Y9 an amount said once is the total

    [Theory]
    // live Y9: the model's own row, with and without the words
    [InlineData("""{"reason":"दवाखाना","amountEach":200,"sourceText":"एकाला दवाखान्याला दोनशे रुपये दिले"}""")]
    [InlineData("""{"reason":"दवाखाना","amountEach":200}""")]
    // the model wrote both: the total stays, the each goes
    [InlineData("""{"reason":"दवाखाना","amountEach":200,"totalAmount":200,"sourceText":"एकाला दवाखान्याला दोनशे रुपये दिले"}""")]
    public void Live_Y9_two_hundred_given_to_one_person_is_the_total_and_not_an_amount_for_each(string expenseRow)
    {
        var words = "एकाला दवाखान्याला दोनशे रुपये दिले";
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{{expenseRow}}]}""", words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(200m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("amountEach"));
        Assert.Equal("दवाखाना", expense["reason"]!.GetValue<string>());
        Assert.Empty(Removed(expense));
    }

    [Theory]
    [InlineData("दोघांना चहाला पन्नास रुपये दिले", 50)] // "to the two of them" says who, not "each"
    [InlineData("गड्यांना चहाला शंभर रुपये दिले", 100)]
    [InlineData("सुतळीला सव्वाशे रुपये लागले", 125)]
    public void Without_a_per_person_marker_an_amount_the_model_called_each_is_the_total(string words, int amount)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"खर्च","amountEach":{{amount}},"sourceText":"{{words}}"}]}""";

        var expense = Row(Normalize(raw, words), "activityExpenses");

        Assert.Equal(amount, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("amountEach"));
    }

    [Theory]
    // live R04 and X6, as the model writes them now and as it wrote them before
    [InlineData("तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले", """{"reason":"चहा","amountEach":50,"sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}""")]
    [InlineData("तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले", """{"reason":"चहा","totalAmount":150,"sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}""")]
    [InlineData("गड्यांना चहाला प्रत्येकी पन्नास रुपये दिले", """{"reason":"चहा","amountEach":50,"sourceText":"गड्यांना चहाला प्रत्येकी पन्नास रुपये दिले"}""")]
    [InlineData("गड्यांना चहाला प्रत्येकी पन्नास रुपये दिले", """{"reason":"चहा","totalAmount":50,"sourceText":"गड्यांना चहाला प्रत्येकी पन्नास रुपये दिले"}""")]
    // the other real markers
    [InlineData("मजुरांना एकेकाला पन्नास रुपये चहाला दिले", """{"reason":"चहा","amountEach":50,"sourceText":"एकेकाला पन्नास रुपये चहाला दिले"}""")]
    [InlineData("मजुरांना माणशी पन्नास रुपये चहाला दिले", """{"reason":"चहा","amountEach":50,"sourceText":"माणशी पन्नास रुपये चहाला दिले"}""")]
    [InlineData("तिघांना पन्नास पन्नास रुपये चहाला दिले", """{"reason":"चहा","amountEach":50,"sourceText":"तिघांना पन्नास पन्नास रुपये चहाला दिले"}""")]
    public void With_a_real_per_person_marker_the_amount_for_each_stays_and_no_total_is_made(string words, string expenseRow)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{{expenseRow}}]}""", words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Empty(Removed(expense));
    }

    [Theory]
    [InlineData("प्रत्येकी पन्नास रुपये", 50, true)]
    [InlineData("एकेकाला पन्नास", 50, true)]
    [InlineData("माणशी पन्नास", 50, true)]
    [InlineData("पन्नास पन्नास दिले", 50, true)]
    [InlineData("एकाला दोनशे रुपये दिले", 200, false)]
    [InlineData("दोघांना पन्नास रुपये", 50, false)]
    [InlineData("तीन गडी होते, पन्नास रुपये चहाला", 50, false)] // a head count elsewhere in the words is not "each"
    public void What_counts_as_a_per_person_marker(string words, int amount, bool marker)
    {
        Assert.Equal(marker, SaidAmountGuard.HasPerPersonMarker(words, amount));
    }

    // =============================================================================================== X4 a question is not a task

    [Fact]
    public void Live_X4_the_follow_up_question_is_moved_out_of_the_planned_tasks_and_is_never_a_reminder()
    {
        var words = "उसाच्या प्लॉटमध्ये पाणी दिलं";
        // The exact row the model wrote, beside the irrigation row.
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाच्या प्लॉटमध्ये पाणी दिलं"}],"plannedTasks":[{"title":"किती वेळ पाणी दिले? कोणत्या पद्धतीने — ठिबक, फुहारा, की पूर पाणी?"}]}""",
            words);

        Assert.Empty(root["plannedTasks"]!.AsArray());
        Assert.Empty(Reminders(root));
        var asked = Assert.Single(root["unclearSegments"]!.AsArray())!.AsObject();
        Assert.Equal("किती वेळ पाणी दिले? कोणत्या पद्धतीने — ठिबक, फुहारा, की पूर पाणी?", asked["userMessage"]!.GetValue<string>());
        Assert.True(asked[DoneWorkPlannedTaskGuard.FromPlannedTaskQuestionKey]!.GetValue<bool>());
        Assert.False(asked.ContainsKey("rawText")); // the row carried no words of his: none are made up for it
        Assert.False(asked.ContainsKey("sourceText"));
        Assert.Single(root["irrigation"]!.AsArray()); // the watering itself is untouched
    }

    [Fact]
    public void A_question_that_carried_his_words_keeps_them()
    {
        var words = "उसाच्या प्लॉटमध्ये पाणी दिलं";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","unclearSegments":[{"rawText":"आधीचा","reason":"unknown_vocabulary"}],"plannedTasks":[{"title":"किती वेळ पाणी दिले?","sourceText":"पाणी दिलं"},{"title":"खत टाकणे","dueHint":"उद्या","sourceText":"उसाच्या प्लॉटमध्ये पाणी दिलं"}]}""",
            words);

        Assert.Equal(2, root["unclearSegments"]!.AsArray().Count); // the one that was there stays
        var asked = Row(root, "unclearSegments", 1);
        Assert.Equal("किती वेळ पाणी दिले?", asked["userMessage"]!.GetValue<string>());
        Assert.Equal("पाणी दिलं", asked["sourceText"]!.GetValue<string>());
        Assert.Equal("पाणी दिलं", asked["rawText"]!.GetValue<string>());
        Assert.Equal("खत टाकणे", Assert.Single(root["plannedTasks"]!.AsArray())!["title"]!.GetValue<string>()); // a real task row is not moved
    }

    [Theory]
    [InlineData("किती वेळ पाणी दिले? कोणत्या पद्धतीने — ठिबक, फुहारा, की पूर पाणी?", true)]
    [InlineData("किती वेळ पाणी दिले", true)] // starts with किती
    [InlineData("कोणत्या पद्धतीने पाणी दिले", true)]
    [InlineData("कोणते औषध वापरले", true)]
    [InlineData("मजूर किती आले ते बघणे?", true)] // ends with a question mark
    [InlineData("खत टाकणे", false)]
    [InlineData("किती पोती लागतील ते बघणे", true)]
    [InlineData("कोणत्याही प्लॉटला पाणी देणे", false)] // "कोणत्याही" (any) is not "कोणत्या" (which)
    [InlineData("मजुरांची हजेरी घेणे", false)]
    [InlineData("", false)]
    public void What_counts_as_a_question(string title, bool question)
    {
        Assert.Equal(question, DoneWorkPlannedTaskGuard.IsAQuestion(title));
    }

    [Fact]
    public void A_real_plan_is_still_a_reminder_beside_a_question()
    {
        var words = "आज पाणी दिलं, उद्या खत टाकायचं आहे";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"किती वेळ पाणी दिले?"},{"title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचं आहे"}]}""",
            words);

        Assert.Equal(["खत टाकणे"], Reminders(root));
        Assert.Single(root["unclearSegments"]!.AsArray());
    }
}
