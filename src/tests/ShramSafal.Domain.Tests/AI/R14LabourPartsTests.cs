// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 A1a; design R14-A0-LABOUR-PARTS-DESIGN-2026-12-14, approved)
//
// "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या ..." came back as three labour rows, 15, 5 and 10,
// so the day read 30 people where he said 15. The total keeps his number and the groups he named "of them" ride inside it as
// parts (P7: naming groups never changes the number he said). Only a tie word puts a group inside a total, never a sum (P4: a
// total he did not say is never kept, parts are never added up into one); a sum ABOVE the total keeps every group out and asks.
using System.Text.Json.Nodes;
using FluentAssertions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R14LabourPartsTests
{
    // ── helpers ──────────────────────────────────────────────────────────────────────────────────

    private static JsonObject Sorted(string answerJson, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            answerJson, pipelineVersion: "openai-server-v1", serverTranscript: transcript))!.AsObject();

    /// <summary>A sorting answer holding only these labour rows (and crop activities), as the model writes them.</summary>
    private static string Answer(string labour, string cropActivities = "[]") =>
        $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":{{cropActivities}},"labour":{{labour}},"confidence":0.9}""";

    private static JsonObject[] Labour(JsonObject root) => root["labour"]!.AsArray().Select(r => r!.AsObject()).ToArray();

    private static JsonObject[] Parts(JsonObject row) =>
        row["parts"] is JsonArray parts ? parts.Select(p => p!.AsObject()).ToArray() : [];

    private static int? Count(JsonObject node) => node["count"] is JsonValue v && v.TryGetValue<decimal>(out var d) ? (int)d : null;

    private static string? Text(JsonObject node, string key) => node[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static JsonObject[] LabourTotalQuestions(JsonObject root) =>
        (root["unclearSegments"] as JsonArray ?? [])
            .OfType<JsonObject>()
            .Where(u => Text(u, "kind") == "labourTotal")
            .ToArray();

    // ── the 10:08 note ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public void The_1008_note_gives_one_row_of_15_with_parts_5_then_10()
    {
        var root = Sorted(R14C0Answer.StoredAnswer, R14C0Answer.FullTranscript);

        var row = Labour(root).Should().ContainSingle("the 5 and the 10 are OF the 15, not 15 more people").Subject;
        Count(row).Should().Be(15, "the total stays as he said it");
        Text(row, "sourceText").Should().Be("15 जण होती");

        var parts = Parts(row);
        parts.Should().HaveCount(2);
        Count(parts[0]).Should().Be(5);
        Text(parts[0], "sourceText").Should().Be("5 जणांनी नाती लावून घेतली");
        Count(parts[1]).Should().Be(10);
        Text(parts[1], "activity").Should().Be("सरी काढणे");
        Text(parts[1], "sourceText").Should().Be("10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं");
        parts.Select(p => Text(p, "id")).Should().Equal("part_1", "part_2");
        LabourTotalQuestions(root).Should().BeEmpty("5 + 10 is not more than 15");
    }

    [Fact]
    public void Part_activity_is_the_Marathi_job_title_never_the_English_code()
    {
        var root = Sorted(R14C0Answer.StoredAnswer, R14C0Answer.FullTranscript);

        var parts = Parts(Labour(root).Single());
        parts.Select(p => Text(p, "activity")).Should().NotContain("fertilizer_application");
        Text(parts[1], "activity").Should().Be("सरी काढणे", "the crop work whose words lie inside the part's words, not the row's English code");

        // The 5-person part's title comes the same way ("नाती लावणे"); the whole sorting then turns that title into a question and
        // the part loses it (R14 A2, R14FarmOperationTests). Here the parts guard alone.
        var guarded = JsonNode.Parse(R14C0Answer.StoredAnswer)!.AsObject();
        LabourPartsGuard.Apply(guarded);
        Text(Parts(guarded["labour"]!.AsArray().OfType<JsonObject>().Single())[0], "activity").Should().Be("नाती लावणे");

        // A part with an English code and no crop work in its words carries no activity at all.
        var answer = Answer("""
            [{"type":"HIRED","count":9,"sourceText":"9 जण होते",
              "parts":[{"id":"x","count":6,"activity":"weeding","sourceText":"6 जणांनी काम केलं"}]},
             {"type":"HIRED","count":3,"sourceText":"3 जणांनी फवारणी केली"}]
            """);
        var coded = Sorted(answer, "9 जण होते. त्यापैकी 6 जणांनी काम केलं. 3 जणांनी फवारणी केली.");
        var codedParts = Parts(Labour(coded).Single());
        codedParts.Should().HaveCount(2);
        codedParts[0]["activity"].Should().BeNull("an English code is dropped, never shown");
    }

    // ── how far the tie word reaches ─────────────────────────────────────────────────────────────

    [Fact]
    public void Tie_word_reach_ends_at_the_first_non_count_sentence()
    {
        const string transcript = "15 जण होती. त्यातल्या 5 जणांनी खुरपणी केली. पाणी दिलं. 10 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होती"},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":10,"sourceText":"10 जणांनी फवारणी केली"}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Should().HaveCount(2);
        Count(rows[0]).Should().Be(15);
        Parts(rows[0]).Select(Count).Should().Equal(5);
        Count(rows[1]).Should().Be(10, "\"पाणी दिलं\" ended the run: the 10 is its own row");
        rows[1]["parts"].Should().BeNull();
    }

    [Fact]
    public void A_group_said_with_hote_and_a_job_is_a_part_not_a_new_total()
    {
        // Merge-gate ruling, A1a review 1: farmers say "होते" for the groups too. A count with a total verb ends the run only
        // when it names no job; "10 जण फवारणीला होते" names one, so it is a part (the 15, not 25).
        const string transcript = "15 जण होते. त्यातल्या 5 जण खुरपणीला होते. 10 जण फवारणीला होते.";
        var answer = Answer(
            """
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते"},
             {"type":"HIRED","count":5,"sourceText":"5 जण खुरपणीला होते"},
             {"type":"HIRED","count":10,"sourceText":"10 जण फवारणीला होते"}]
            """,
            """
            [{"title":"खुरपणी","sourceText":"खुरपणीला"},{"title":"फवारणी","sourceText":"फवारणीला"}]
            """);

        var row = Labour(Sorted(answer, transcript)).Should().ContainSingle().Subject;

        Count(row).Should().Be(15);
        Parts(row).Select(Count).Should().Equal(5, 10);
        Parts(row).Select(p => Text(p, "activity")).Should().Equal("खुरपणी", "फवारणी");
    }

    [Theory]
    [InlineData("20 जण होते")]
    [InlineData("20 कामगार होते")]
    public void A_count_with_a_total_verb_and_no_job_is_a_new_total_that_ends_the_run(string newTotal)
    {
        // "कामगार" holds the job word "काम": the people word itself never counts as a job.
        var transcript = $"15 जण होते. त्यातल्या 5 जणांनी खुरपणी केली. {newTotal}.";
        var answer = Answer($$"""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते"},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":20,"sourceText":"{{newTotal}}"}]
            """);

        var root = Sorted(answer, transcript);
        var rows = Labour(root);

        rows.Select(Count).Should().Equal(15, 20);
        Parts(rows[0]).Select(Count).Should().Equal(5);
        rows[1]["parts"].Should().BeNull();
        LabourTotalQuestions(root).Should().BeEmpty("the 20 was never tied to the 15");
    }

    [Theory]
    [InlineData("त्यातल्या")]
    [InlineData("त्यापैकी")]
    [InlineData("त्यांच्यापैकी")]
    [InlineData("त्यांच्यातल्या")]
    public void Each_tie_word_starts_a_run(string tie)
    {
        var transcript = $"12 मजूर होते. {tie} 8 जणांनी खुरपणी केली. 4 जणांनी पाने काढली.";
        var answer = Answer("""
            [{"type":"HIRED","count":12,"sourceText":"12 मजूर होते"},
             {"type":"HIRED","count":8,"sourceText":"8 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":4,"sourceText":"4 जणांनी पाने काढली"}]
            """);

        var row = Labour(Sorted(answer, transcript)).Should().ContainSingle().Subject;

        Count(row).Should().Be(12);
        Parts(row).Select(Count).Should().Equal(8, 4);
    }

    [Fact]
    public void Number_words_are_read_like_digits()
    {
        const string transcript = "पंधरा जण होते. त्यापैकी पाच जणांनी खुरपणी केली. दहा जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"पंधरा जण होते"},
             {"type":"HIRED","count":5,"sourceText":"पाच जणांनी खुरपणी केली"},
             {"type":"HIRED","count":10,"sourceText":"दहा जणांनी फवारणी केली"}]
            """);

        var row = Labour(Sorted(answer, transcript)).Should().ContainSingle().Subject;

        Parts(row).Select(Count).Should().Equal(5, 10);
    }

    [Fact]
    public void Groups_joined_by_aani_without_a_tie_word_stay_separate_rows()
    {
        const string transcript = "7 जण होते. चार लोकांनी खत टाकले आणि तिघांनी पाणी सोडले.";
        var answer = Answer("""
            [{"type":"HIRED","count":7,"sourceText":"7 जण होते"},
             {"type":"HIRED","count":4,"activity":"fertilizer_application","sourceText":"चार लोकांनी खत टाकले"},
             {"type":"HIRED","count":3,"activity":"irrigation","sourceText":"तिघांनी पाणी सोडले"}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Select(Count).Should().Equal(7, 4, 3);
        rows.Should().OnlyContain(r => r["parts"] == null, "no tie word, no parts: separate rows as today");
    }

    // ── P4: no total he did not say ──────────────────────────────────────────────────────────────

    [Fact]
    public void A_total_he_did_not_say_is_never_kept()
    {
        const string transcript = "5 जणांनी खुरपणी केली आणि 10 जणांनी फवारणी केली";
        var answer = Answer("""
            [{"type":"HIRED","count":15,
              "parts":[{"id":"part_1","count":5,"activity":"खुरपणी","sourceText":"5 जणांनी खुरपणी केली"},
                       {"id":"part_2","count":10,"activity":"फवारणी","sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Select(Count).Should().Equal(5, 10);
        rows.Should().OnlyContain(r => r["parts"] == null);
        rows.Select(r => Text(r, "sourceText")).Should().Equal("5 जणांनी खुरपणी केली", "10 जणांनी फवारणी केली");
    }

    [Fact]
    public void Parts_without_a_total_stay_separate_rows()
    {
        // Round 2 card 4 = B: he said the groups and no total. Nothing is added up, no parts key, no row of 15.
        const string transcript = "10 जणांनी सरी काढल्या, 5 जणांनी माती लावली";
        var asWritten = Answer("""
            [{"type":"HIRED","count":10,"sourceText":"10 जणांनी सरी काढल्या"},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी माती लावली"}]
            """);
        var withAMadeUpTotal = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"10 जणांनी सरी काढल्या, 5 जणांनी माती लावली",
              "parts":[{"count":10,"sourceText":"10 जणांनी सरी काढल्या"},{"count":5,"sourceText":"5 जणांनी माती लावली"}]}]
            """);

        foreach (var answer in new[] { asWritten, withAMadeUpTotal })
        {
            var rows = Labour(Sorted(answer, transcript));

            rows.Select(Count).Should().Equal(10, 5);
            rows.Should().OnlyContain(r => r["parts"] == null);
        }
    }

    [Fact]
    public void A_said_total_whose_count_he_did_not_say_keeps_its_other_facts_without_the_count()
    {
        // A model total that carries a fact he did say (a wage) keeps the fact; only the number he never said goes.
        const string transcript = "5 जणांनी खुरपणी केली आणि 10 जणांनी फवारणी केली, प्रत्येकी 400 रुपये";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"wagePerPerson":400,"sourceText":"प्रत्येकी 400 रुपये",
              "parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":10,"sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Should().HaveCount(3);
        rows[0]["count"].Should().BeNull("15 was never said");
        rows[0]["wagePerPerson"]!.GetValue<decimal>().Should().Be(400);
        rows.Skip(1).Select(Count).Should().Equal(5, 10);
    }

    // ── P7: the total stays as said ──────────────────────────────────────────────────────────────

    [Fact]
    public void Parts_never_change_the_total()
    {
        const string transcript = "15 जण होते. त्यातल्या 10 जणांनी खुरपणी केली. 4 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते"},
             {"type":"HIRED","count":10,"sourceText":"10 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":4,"sourceText":"4 जणांनी फवारणी केली"}]
            """);

        var row = Labour(Sorted(answer, transcript)).Should().ContainSingle().Subject;

        Count(row).Should().Be(15, "10 + 4 is 14, and the total is still the 15 he said");
        Parts(row).Select(Count).Should().Equal(10, 4);
        Parts(row).Should().HaveCount(2, "no part is invented for the one person not accounted for");
    }

    [Fact]
    public void Parts_adding_to_more_than_the_total_fold_nothing_and_ask_how_many_there_were()
    {
        // Merge-gate ruling 1. A sum above the total cannot be inside it: the groups stay out and he is asked (P4: ask, never guess).
        const string transcript = "15 जण होती. त्यातल्या 5 जणांनी खुरपणी केली. 12 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होती"},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":12,"sourceText":"12 जणांनी फवारणी केली"}]
            """);

        var root = Sorted(answer, transcript);

        Labour(root).Select(Count).Should().Equal(15, 5, 12);
        Labour(root).Should().OnlyContain(r => r["parts"] == null);
        var question = LabourTotalQuestions(root).Should().ContainSingle().Subject;
        Text(question, "id").Should().Be("unclear_labour_total_1");
        Text(question, "rawText").Should().Be("15 जण होती");
        // A value of the phone's closed reason list (R14 merge-gate ruling); the meaning is the kind, an extra key.
        Text(question, "reason").Should().Be(LabourPartsGuard.ExceedReason).And.Be("conflicting_markers");
        Text(question, "kind").Should().Be(LabourPartsGuard.TotalKind).And.Be("labourTotal");
        question["userMessage"].Should().BeNull("the server builds no Marathi: the phone asks the question");
    }

    [Fact]
    public void Model_written_parts_adding_to_more_than_the_total_are_split_back_and_ask()
    {
        const string transcript = "15 जण होती. त्यातल्या 5 जणांनी खुरपणी केली. 12 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होती",
              "parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":12,"sourceText":"12 जणांनी फवारणी केली"}]}]
            """);

        var root = Sorted(answer, transcript);

        Labour(root).Select(Count).Should().Equal(15, 5, 12);
        LabourTotalQuestions(root).Should().ContainSingle();
    }

    // ── what a part is made of ───────────────────────────────────────────────────────────────────

    [Fact]
    public void A_part_count_that_is_not_a_whole_positive_number_is_dropped_not_rounded()
    {
        const string transcript = "15 जण होते. त्यातल्या 5 जणांनी खुरपणी केली. 10 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते",
              "parts":[{"count":4.5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":-2,"sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var row = Labour(Sorted(answer, transcript)).Should().ContainSingle().Subject;
        var parts = Parts(row);

        parts.Should().HaveCount(2);
        parts.Should().OnlyContain(p => p["count"] == null, "4.5 and -2 are not a number of people; nothing is rounded");
        parts.Select(p => Text(p, "sourceText")).Should().Equal("5 जणांनी खुरपणी केली", "10 जणांनी फवारणी केली");
        Count(row).Should().Be(15);
    }

    [Fact]
    public void Same_count_different_words_keeps_both_rows()
    {
        // r7: a top-level row goes only when BOTH its count and its words equal a part.
        const string transcript = "15 जण होते. त्यातल्या 5 जणांनी खुरपणी केली. पाणी दिलं. 5 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते","parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"}]},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी खुरपणी केली"},
             {"type":"HIRED","count":5,"sourceText":"5 जणांनी फवारणी केली"}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Should().HaveCount(2);
        Parts(rows[0]).Select(p => Text(p, "sourceText")).Should().Equal("5 जणांनी खुरपणी केली");
        Text(rows[1], "sourceText").Should().Be("5 जणांनी फवारणी केली", "same count, other words: his other group stays");
    }

    [Fact]
    public void A_model_part_outside_the_run_is_split_back_into_its_own_row()
    {
        const string transcript = "15 जण होते. त्यातल्या 5 जणांनी खुरपणी केली. पाणी दिलं. 10 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते",
              "parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":10,"sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Select(Count).Should().Equal(15, 10);
        Parts(rows[0]).Select(Count).Should().Equal(5);
        Text(rows[1], "type").Should().Be("HIRED", "a split-back part keeps its row's kind");
    }

    [Fact]
    public void Parts_on_a_row_with_no_count_are_unwrapped()
    {
        const string transcript = "मजूर होते. त्यातल्या 5 जणांनी खुरपणी केली. 10 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","sourceText":"मजूर होते",
              "parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":10,"sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Select(Count).Should().Equal(5, 10);
        rows.Should().OnlyContain(r => r["parts"] == null);
    }

    [Fact]
    public void A_group_row_carrying_another_fact_keeps_the_whole_run_unfolded()
    {
        // A part holds only a count, a job and words: folding a row with a wage would lose the wage. So nothing folds.
        const string transcript = "15 जण होते. त्यातल्या 5 जणांनी खुरपणी केली, 300 रुपये रोज. 10 जणांनी फवारणी केली.";
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते"},
             {"type":"HIRED","count":5,"wagePerPerson":300,"sourceText":"5 जणांनी खुरपणी केली, 300 रुपये रोज"},
             {"type":"HIRED","count":10,"sourceText":"10 जणांनी फवारणी केली"}]
            """);

        var rows = Labour(Sorted(answer, transcript));

        rows.Select(Count).Should().Equal(15, 5, 10);
        rows[1]["wagePerPerson"]!.GetValue<decimal>().Should().Be(300);
    }

    [Fact]
    public void No_transcript_means_no_parts()
    {
        var answer = Answer("""
            [{"type":"HIRED","count":15,"sourceText":"15 जण होते",
              "parts":[{"count":5,"sourceText":"5 जणांनी खुरपणी केली"},{"count":10,"sourceText":"10 जणांनी फवारणी केली"}]}]
            """);

        var guarded = JsonNode.Parse(answer)!.AsObject();
        guarded["fullTranscript"] = string.Empty;
        LabourPartsGuard.Apply(guarded);
        var root = JsonNode.Parse(guarded.ToJsonString())!.AsObject();

        Labour(root).Should().OnlyContain(r => r["parts"] == null);
        Labour(root).Select(Count).Should().Equal(5, 10);
        Labour(root).Select(Count).Should().NotContain(15, "with nothing said there is no said total to keep");
    }

    // ── the prompt and the few-shot ──────────────────────────────────────────────────────────────

    [Fact]
    public void Prompt_names_the_total_with_parts_rule()
    {
        var builder = new AiPromptBuilder(new AiPromptTemplateRegistry(), Options.Create(new AiPromptOptions { UseModularPrompt = false }));

        var prompt = builder.BuildVoiceParsingPrompt(new VoiceParseContext(
            AvailableCrops: [new CropInfo("crop-1", "Grapes", [])],
            Profile: new FarmerProfileInfo(
                Motors: [],
                WaterResources: [],
                Machineries: [],
                LedgerDefaults: new LedgerDefaultsInfo(new IrrigationDefaultInfo("drip", 45), new LabourDefaultInfo(450m))),
            FarmContext: null,
            FocusCategory: null,
            VocabDb: null));

        prompt.Should().Contain("TOTAL WITH PARTS");
        prompt.Should().Contain("त्यातल्या");
        prompt.Should().Contain("\"parts\"", "the output shape names the key");
    }

    [Fact]
    public void The_total_with_parts_few_shot_is_kept_exactly_as_written_by_the_guard()
    {
        var example = MarathiPromptData.FewShotExamples.Single(e => e.Contains("\"parts\":", StringComparison.Ordinal));
        var input = example.Split('\n')[0].Trim()["Input: \"".Length..^1];
        var output = example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim();

        var root = JsonNode.Parse(output)!.AsObject();
        root["fullTranscript"] = input;
        root["unclearSegments"] = new JsonArray();
        var before = root["labour"]!.ToJsonString();
        LabourPartsGuard.Apply(root);

        root["labour"]!.ToJsonString().Should().Be(before, "the example teaches exactly what the guard keeps");
        input.Should().NotContain("15 जण", "the example is not the golden case");
        Parts(Labour(root).Single()).Select(p => Text(p, "activity")).Should().OnlyContain(a => a != null && !a.Any(char.IsAsciiLetter));
    }
}
