// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 8.
// The phone reviewer's condition: the phone draws no row for a planned task tagged "saidAsDone", so every task the server
// tags that way must have a done row for the same clause in the same answer - or the farmer sees nothing for work he said.
//
// ROUND 12 (CTO ruling after the 1,549-log test) REVERSES the general row: of 10 rows the server wrote from a task on real
// Gemini answers, 9 were wrong (advice, an injected sentence). The tag and the reminder suppression stay; the server writes
// NO row from a task any more, except the watering row (ruling M8). These tests now assert exactly that.
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound8Tests
{
    private static readonly string[] DoneBuckets = ["cropActivities", "irrigation", "inputs", "machinery", "labour", "activityExpenses"];

    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static bool Tagged(JsonObject task, string key) => task[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    private static string Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : string.Empty;

    private static List<JsonObject> DoneRows(JsonObject root) =>
        DoneBuckets.SelectMany(b => root[b] is JsonArray rows ? rows.OfType<JsonObject>() : []).ToList();

    private static List<JsonObject> WrittenRows(JsonObject root) =>
        DoneRows(root).Where(r => Tagged(r, DoneWorkPlannedTaskGuard.FromPlannedTaskKey)).ToList();

    /// <summary>
    /// This test's OWN reading of "a done row stands for the clause", written apart from the guard's: the row quotes him, and its
    /// quote lies in the clause, holds the clause, or shares a word with it (equal, or the same first three letters).
    /// </summary>
    private static bool StandsFor(JsonObject row, string clause)
    {
        static string[] Words(string text) =>
            new string(text.Select(c => char.IsLetterOrDigit(c) || char.GetUnicodeCategory(c) is System.Globalization.UnicodeCategory.NonSpacingMark or System.Globalization.UnicodeCategory.SpacingCombiningMark ? c : ' ').ToArray())
                .Split(' ', StringSplitOptions.RemoveEmptyEntries);

        var quote = string.Join(' ', Words(Text(row["sourceText"])));
        var said = string.Join(' ', Words(clause));
        if (quote.Length == 0)
        {
            return false;
        }

        return said.Contains(quote, StringComparison.Ordinal) || quote.Contains(said, StringComparison.Ordinal)
               || Words(quote).Any(a => Words(said).Any(b => a == b || a.Length >= 3 && b.Length >= 3 && a[..3] == b[..3]));
    }

    // =============================================================================================== the invariant, over every "said as done" case

    public static TheoryData<string, string> SaidAsDoneCases => new()
    {
        // live T1 (29 Nov): the watering filed as a task, no irrigation row
        { "द्राक्षात आज सिलोमन मारलं, नेहमीप्रमाणे पाणी दिलं आणि उसाला पण माती लावली", """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"माती लावणे","sourceText":"उसाला पण माती लावली"}],"inputs":[{"productName":"Silomon","rawProductName":"सिलोमन","method":"Spray","sourceText":"सिलोमन मारलं"}],"plannedTasks":[{"title":"पाणी देणे","dueHint":"नेहमीप्रमाणे"}]}""" },
        // live T2: the done spray repeated as a task
        { "आज सगळ्या प्लॉटवर सल्फर फवारलं", """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","sourceText":"सल्फर फवारलं"}],"inputs":[{"productName":"Sulfur","rawProductName":"सल्फर","method":"Spray","sourceText":"सल्फर फवारलं"}],"plannedTasks":[{"title":"फवारणी करणे"}]}""" },
        // T2 with nothing but the task
        { "आज सगळ्या प्लॉटवर सल्फर फवारलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"फवारणी करणे"}]}""" },
        // live R07: "as usual" watering as a task, with and without its words
        { "नेहमीप्रमाणे पाणी दिलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","dueHint":"नेहमीप्रमाणे"}]}""" },
        { "नेहमीप्रमाणे पाणी दिलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"नेहमीप्रमाणे पाणी दिलं"}]}""" },
        // live S2: the irrigation row AND the task
        { "आज पाणी दिलं", """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"आज पाणी दिलं"}],"plannedTasks":[{"title":"पाणी देणे","sourceText":"आज पाणी दिलं"}]}""" },
        // live R13: blower spray, the done rows and the task
        { "आज ब्लोअरने फवारणी केली", """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"फवारणी केली"}],"machinery":[{"type":"tractor","implement":"blower","sourceText":"ब्लोअरने फवारणी केली"}],"plannedTasks":[{"title":"फवारणी करणे","sourceText":"आज ब्लोअरने फवारणी केली"}]}""" },
        // (live R02 / R03 - money spent, material used - hold no work verb: since round 11 a task made up from them is "not his
        // words" and gets no row; see Audit29NovRound11Tests)
        // live X4: watering in another crop's plot, and the task quoting part of it
        { "उसाच्या प्लॉटमध्ये पाणी दिलं", """{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाच्या प्लॉटमध्ये पाणी दिलं"}],"plannedTasks":[{"title":"पाणी देणे","dueHint":"","sourceText":"पाणी दिलं"}]}""" },
        // done and planned in one breath: only the done one is tagged
        { "आज सल्फर फवारलं, उद्या खत टाकायचं आहे", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचं आहे"},{"title":"फवारणी करणे","sourceText":"सल्फर फवारलं"}]}""" },
        // the round-5 product and place words that only look like future verbs
        { "इथरेल फवारलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"काम","sourceText":"इथरेल फवारलं"}]}""" },
        { "बागेतील तण काढलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"काम","sourceText":"बागेतील तण काढलं"}]}""" },
        // tank water said as "used": done, and not a watering
        { "आज बोरॉन फवारलं, पाणी चारशे लिटर वापरलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"पाणी चारशे लिटर वापरलं"}]}""" },
        // two tasks about two done clauses
        { "आज छाटणी केली, खत टाकलं", """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"छाटणी करणे","sourceText":"छाटणी केली"},{"title":"खत देणे"}]}""" },
    };

    [Theory]
    [MemberData(nameof(SaidAsDoneCases))]
    public void A_task_tagged_as_done_writes_no_row_except_for_a_watering(string words, string raw)
    {
        var before = JsonNode.Parse(raw)!.AsObject();
        var root = Normalize(raw, words);

        var done = root["plannedTasks"]!.AsArray().OfType<JsonObject>().Where(t => Tagged(t, PlannedWorkProjection.SaidAsDoneKey)).ToList();
        Assert.NotEmpty(done); // each case really is a "said as done" case
        foreach (var task in done)
        {
            var clause = DoneWorkPlannedTaskGuard.ClauseFor(Text(task["title"]), Text(task["sourceText"]), words);
            Assert.NotNull(clause);
            Assert.Contains(clause, words, StringComparison.Ordinal); // the clause is his words, as he said them
        }

        // Round 12: the only row the server may write from a task is an irrigation row, for a watering he did, in his words.
        foreach (var row in WrittenRows(root))
        {
            Assert.Contains(row, root["irrigation"]!.AsArray().OfType<JsonObject>());
            Assert.Contains("पाणी", Text(row["sourceText"]), StringComparison.Ordinal);
            Assert.Contains(Text(row["sourceText"]), words, StringComparison.Ordinal);
            Assert.All(row.Select(p => p.Key), key => Assert.Contains(key, new[] { "sourceText", DoneWorkPlannedTaskGuard.FromPlannedTaskKey, "provenanceVerified" }));
            Assert.True(row["provenanceVerified"]!.GetValue<bool>());
        }

        // No crop activity, input, machine, labour or expense row is ever made up from a task: each of those buckets holds
        // exactly the rows the model sent.
        foreach (var bucket in new[] { "cropActivities", "inputs", "machinery", "labour", "activityExpenses" })
        {
            var sent = before[bucket] is JsonArray rows ? rows.Count : 0;
            Assert.Equal(sent, root[bucket] is JsonArray now ? now.Count : 0);
        }

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
    }

    // =============================================================================================== the new row

    [Fact]
    public void A_misfiled_task_alone_is_tagged_and_no_row_is_written_for_it()
    {
        var words = "खत टाकलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"खत देणे"}]}""", words);

        Assert.True(Tagged(root["plannedTasks"]![0]!.AsObject(), PlannedWorkProjection.SaidAsDoneKey)); // still no reminder
        Assert.Empty(root["cropActivities"]!.AsArray()); // round 12: no row is written from a task
        Assert.Empty(root["inputs"]!.AsArray());
        Assert.Empty(root["irrigation"]!.AsArray());
        Assert.Empty(DoneRows(root));
    }

    [Fact]
    public void A_task_about_one_clause_of_a_longer_recording_writes_no_row_either()
    {
        var words = "आज आठ मजूर होते, दुपारी बागेतील तण काढलं";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":8,"sourceText":"आठ मजूर होते"}],"plannedTasks":[{"title":"तण काढणे"}]}""",
            words);

        Assert.True(Tagged(root["plannedTasks"]![0]!.AsObject(), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(root["cropActivities"]!.AsArray());
        Assert.Empty(WrittenRows(root));
        Assert.Single(DoneRows(root)); // the labour row the model sent, and nothing else
    }

    [Fact]
    public void A_task_alone_in_an_answer_the_model_called_irrelevant_writes_no_row()
    {
        // Until round 12 the written row turned this answer into a work day. With no row there is no work row in his words:
        // the answer stays what the model called it, and an irrelevant answer carries no rows at all.
        var root = Normalize("""{"dayOutcome":"IRRELEVANT_INPUT","plannedTasks":[{"title":"खत देणे","sourceText":"खत टाकलं"}]}""", "खत टाकलं");

        Assert.Equal("IRRELEVANT_INPUT", root["dayOutcome"]!.GetValue<string>());
        Assert.Empty(DoneRows(root));
        Assert.Empty(root["plannedTasks"]!.AsArray());
    }

    [Fact]
    public void A_watering_keeps_its_own_rule_an_irrigation_row_and_no_crop_activity()
    {
        var words = "नेहमीप्रमाणे पाणी दिलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे","sourceText":"नेहमीप्रमाणे पाणी दिलं"}]}""", words);

        var water = Assert.Single(root["irrigation"]!.AsArray())!.AsObject();
        Assert.Equal("नेहमीप्रमाणे पाणी दिलं", water["sourceText"]!.GetValue<string>());
        Assert.False(water.ContainsKey("title"));
        Assert.Empty(root["cropActivities"]!.AsArray());
    }

    // =============================================================================================== when no row is written

    [Theory]
    // a negated clause is never tagged, so it gets no row
    [InlineData("खत टाकलं नाही", """{"title":"खत देणे"}""")]
    [InlineData("खत टाकलं नाही", """{"title":"खत देणे","sourceText":"खत टाकलं"}""")]
    [InlineData("आज पाणी दिलं नाही", """{"title":"पाणी देणे","sourceText":"पाणी दिलं"}""")]
    // a real plan is not tagged
    [InlineData("उद्या खत टाकायचं आहे", """{"title":"खत देणे","sourceText":"उद्या खत टाकायचं आहे"}""")]
    // a task that is nobody's words is tagged taskWordsMissing, never "done": no row is made for it
    [InlineData("आज आठ मजूर होते", """{"title":"फवारणी करणे"}""")]
    [InlineData("आज आठ मजूर होते", """{"title":"फवारणी करणे","sourceText":"सल्फर फवारलं"}""")]
    public void A_task_that_is_not_tagged_as_done_gets_no_row(string words, string task)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{{task}}]}""", words);

        Assert.False(Tagged(root["plannedTasks"]![0]!.AsObject(), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(WrittenRows(root));
        Assert.Empty(DoneRows(root));
    }

    [Theory]
    // the done row is already there, in whichever bucket the model put it
    [InlineData("खत टाकलं", """ "inputs":[{"productName":"खत","type":"fertilizer","sourceText":"खत टाकलं"}] """)]
    [InlineData("खत टाकलं", """ "cropActivities":[{"title":"खत टाकणे","sourceText":"खत टाकलं"}] """)]
    [InlineData("आज चार गड्यांनी खत टाकलं", """ "labour":[{"type":"HIRED","count":4,"sourceText":"चार गड्यांनी खत टाकलं"}] """)]
    // a row with no quote, known by its product
    [InlineData("खत टाकलं", """ "inputs":[{"productName":"खत","type":"fertilizer"}] """)]
    // a row that quotes only part of the clause
    [InlineData("आज सकाळी दोन पोती खत टाकलं", """ "inputs":[{"productName":"खत","quantity":2,"unit":"पोती","sourceText":"दोन पोती खत"}] """)]
    public void A_matching_done_row_that_already_exists_adds_no_second_row(string words, string doneBucket)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED",{{doneBucket}},"plannedTasks":[{"title":"खत देणे","sourceText":"खत टाकलं"}]}""", words);

        Assert.True(Tagged(root["plannedTasks"]![0]!.AsObject(), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(WrittenRows(root));
        Assert.Single(DoneRows(root));
    }

    [Fact]
    public void Two_tasks_about_the_same_clause_are_both_tagged_and_no_row_is_written()
    {
        var words = "खत टाकलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"खत देणे"},{"title":"खत टाकणे","sourceText":"खत टाकलं"}]}""", words);

        Assert.All(root["plannedTasks"]!.AsArray(), t => Assert.True(Tagged(t!.AsObject(), PlannedWorkProjection.SaidAsDoneKey)));
        Assert.Empty(WrittenRows(root));
    }

    [Fact]
    public void Two_tasks_about_the_same_watering_get_one_irrigation_row_between_them()
    {
        var words = "नेहमीप्रमाणे पाणी दिलं";
        var root = Normalize("""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"पाणी देणे"},{"title":"पाणी देणे","sourceText":"नेहमीप्रमाणे पाणी दिलं"}]}""", words);

        Assert.Single(WrittenRows(root));
        Assert.Single(root["irrigation"]!.AsArray());
    }

    [Fact]
    public void A_crop_activity_that_is_itself_still_to_do_is_not_a_done_row()
    {
        var root = JsonNode.Parse("""{"cropActivities":[{"title":"खत टाकणे","sourceText":"खत टाकलं","plannedOnly":true}]}""")!.AsObject();

        Assert.False(DoneWorkPlannedTaskGuard.HasDoneRowFor(root, "खत टाकलं"));
    }

    // =============================================================================================== a correction that lifts the tag lifts the row

    [Fact]
    public void A_correction_that_un_tags_the_entry_s_reminder_also_takes_back_the_row_written_for_it()
    {
        // Round 7's case, on a watering (the one row the server still writes since round 12): the old reminder "पाणी देणे" is
        // read against the correction's past-tense words and tagged as done, so the AI edge writes the watering row for it.
        // The correction path lifts the tag; the row must go with it.
        var words = "पाणी दिलं होतं";
        const string entryJson = """{"plannedTasks":[{"id":"t1","title":"पाणी देणे","sourceText":"पाणी द्यायचं आहे"}]}""";
        var answer = """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"id":"t1","title":"पाणी देणे","sourceText":"पाणी द्यायचं आहे"}]}""";

        var normalized = Normalize(answer, words);
        Assert.Single(WrittenRows(normalized)); // the AI edge alone: tagged, and a row written

        using var entry = JsonDocument.Parse(entryJson);
        var corrected = CorrectionGuard.Apply(normalized.ToJsonString(), entry.RootElement, words);
        var root = JsonNode.Parse(CorrectionKeptAmounts.KeepEntryReminders(CorrectionKeptAmounts.Restore(corrected, entry.RootElement), entry.RootElement))!.AsObject();

        Assert.False(Tagged(root["plannedTasks"]![0]!.AsObject(), PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(WrittenRows(root));
    }

    [Fact]
    public void The_two_layers_use_the_same_name_for_the_written_row()
    {
        Assert.Equal(DoneWorkPlannedTaskGuard.FromPlannedTaskKey, CorrectionKeptAmounts.FromSaidAsDoneTaskKey);
    }
}
