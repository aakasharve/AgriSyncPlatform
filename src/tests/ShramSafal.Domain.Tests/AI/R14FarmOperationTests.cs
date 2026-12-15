// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A2, ruling 8 option a)
//
// The 10:08 note's "5 जणांनी नाती लावून घेतली" (heard for "माती") came back as the crop work "नाती लावणे", a job nobody does. A
// title one letter from a known farm job is not stored as work: it becomes a question ("तुम्ही “माती लावणे” म्हणताय का?" on
// the phone, B9) that carries the whole row, so a "हो" restores it with only the title changed. A title that is a known job,
// one whose first word is a work noun, or one far from every known job stays a work row as today. The server writes no
// Marathi sentence.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using FluentAssertions;
using ShramSafal.Infrastructure.AI;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Domain.Tests.AI;

public sealed partial class R14FarmOperationTests(ITestOutputHelper output)
{
    // ── helpers ──────────────────────────────────────────────────────────────────────────────────

    private static JsonObject Sorted(string answerJson, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            answerJson, pipelineVersion: "openai-server-v1", serverTranscript: transcript))!.AsObject();

    private static string Answer(string cropActivities, string extra = "") =>
        $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":{{cropActivities}}{{extra}},"confidence":0.9}""";

    private static string? Text(JsonNode? node, string key) =>
        node?[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static string[] Titles(JsonObject root) =>
        root["cropActivities"]!.AsArray().Select(r => Text(r, "title")!).ToArray();

    private static JsonObject[] Questions(JsonObject root) =>
        (root["unclearSegments"] as JsonArray ?? [])
            .OfType<JsonObject>()
            .Where(u => Text(u, "kind") == "farmOperation")
            .ToArray();

    // ── the 10:08 note ───────────────────────────────────────────────────────────────────────────

    [Fact]
    public void The_1008_note_turns_naati_lavne_into_a_question_suggesting_maati_lavne()
    {
        var stored = JsonNode.Parse(R14C0Answer.StoredAnswer)!.AsObject();
        var heardBefore = stored["unclearSegments"]!.AsArray().Single()!.DeepClone();

        var root = Sorted(R14C0Answer.StoredAnswer, R14C0Answer.FullTranscript);

        Titles(root).Should().Equal(new[] { "सरी काढणे" }, "नाती लावणे is not stored as work");
        var question = Questions(root).Should().ContainSingle().Subject;
        Text(question, "id").Should().Be("unclear_op_1");
        Text(question, "reason").Should().Be("unknown_vocabulary");
        Text(question, "suggestedRephrase").Should().Be("माती लावणे");
        Text(question, "rawText").Should().Be("5 जणांनी नाती लावून घेतली");
        Text(question["row"], "title").Should().Be("नाती लावणे");
        Text(question["row"], "sourceText").Should().Be("5 जणांनी नाती लावून घेतली");
        question["userMessage"].Should().BeNull("the server writes no Marathi sentence");

        var parts = root["labour"]!.AsArray().Single()!["parts"]!.AsArray();
        parts[0]!["activity"].Should().BeNull("the 5-person part loses the job that became a question");
        Text(parts[1], "activity").Should().Be("सरी काढणे");

        // The existing "10 पाट्यात" item is untouched by this guard. Its reason is the model's own word, which A1a-fix-2 maps to a phone
        // value (R14UnclearReasonContractTests); everything else of it stays as the model wrote it.
        var heard = root["unclearSegments"]!.AsArray().OfType<JsonObject>()
            .Single(u => Text(u, "rawText") == "प्रत्येक ओळीला 10 पाट्यात");
        JsonNode.DeepEquals(WithoutReason(heard), WithoutReason(heardBefore.AsObject())).Should().BeTrue(
            "the existing \"10 पाट्यात\" item is untouched but for its reason");
    }

    private static JsonObject WithoutReason(JsonObject item)
    {
        var copy = item.DeepClone().AsObject();
        copy.Remove("reason");
        copy.Remove("reasonSaid");
        return copy;
    }

    [Fact]
    public void Maati_lavne_passes_as_a_work_row()
    {
        var answer = Answer("""
            [{"title":"युरिया टाकणे","sourceText":"Urea टाकणे"},{"title":"माती लावणे","sourceText":"माती लावणे"}]
            """);

        var root = Sorted(answer, "Urea टाकणे आणि माती लावणे.");

        Titles(root).Should().Equal("युरिया टाकणे", "माती लावणे");
        Questions(root).Should().BeEmpty();
    }

    // ── what is known ────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Known_titles_from_every_fewshot_and_golden_case_pass()
    {
        var titles = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var example in MarathiPromptData.FewShotExamples)
        {
            using var doc = JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim());
            if (doc.RootElement.TryGetProperty("cropActivities", out var rows))
            {
                foreach (var row in rows.EnumerateArray().Where(r => r.TryGetProperty("title", out _)))
                {
                    titles.Add(row.GetProperty("title").GetString()!);
                }
            }
        }

        var goldenTitles = 0;
        foreach (var file in Directory.EnumerateFiles(ScenariosFolder(), "*.yaml", SearchOption.AllDirectories))
        {
            foreach (Match match in GoldenTitle().Matches(File.ReadAllText(file)))
            {
                titles.Add(match.Groups[1].Value.Trim());
                goldenTitles++;
            }
        }

        output.WriteLine($"{titles.Count} titles ({goldenTitles} title lines in the golden set): {string.Join(" | ", titles)}");
        goldenTitles.Should().BeGreaterThan(0, "the golden set was found and read");
        foreach (var title in titles)
        {
            FarmOperationWords.Known.Should().Contain(title);
            var root = Sorted(Answer($$"""[{"title":"{{title}}","sourceText":"{{title}}"}]"""), title);
            Questions(root).Should().BeEmpty($"\"{title}\" is a known job");
            Titles(root).Should().Equal(title);
        }
    }

    [Fact]
    public void Unknown_title_far_from_every_known_job_stays_a_work_row()
    {
        foreach (var title in new[] { "मांडव दुरुस्ती", "उसाला माती लावणे" })
        {
            FarmOperationWords.Known.Should().NotContain(title);
            FarmOperationWords.NearMisses(title).Should().BeEmpty();

            var root = Sorted(Answer($$"""[{"title":"{{title}}","sourceText":"{{title}}"}]"""), title);

            Titles(root).Should().Equal(title);
            Questions(root).Should().BeEmpty();
        }
    }

    [Fact]
    public void Work_noun_first_word_is_never_flagged()
    {
        // "नागरणी" is one letter from the known "नांगरणी", but a -णी word is a name for work: never a question.
        FarmOperationWords.NearMisses("नागरणी").Should().BeEmpty();
        Questions(Sorted(Answer("""[{"title":"नागरणी","sourceText":"नागरणी केली"}]"""), "नागरणी केली.")).Should().BeEmpty();

        // The same distance on a word that is not a work noun is one (the one-word rule counts over the whole word).
        FarmOperationWords.NearMisses("नांगरनी").Should().Contain("नांगरणी");
    }

    [Fact]
    public void Tar_lavne_is_known_and_not_flagged_beside_bhar_lavne()
    {
        FarmOperationWords.Known.Should().Contain(new[] { "तार लावणे", "भर लावणे", "माती लावणे", "सरी काढणे" });
        FarmOperationWords.NearMisses("तार लावणे").Should().Contain("भर लावणे", "one letter apart: why it must be known itself");

        var root = Sorted(Answer("""[{"title":"तार लावणे","sourceText":"तार लावली"}]"""), "तार लावली.");

        Titles(root).Should().Equal("तार लावणे");
        Questions(root).Should().BeEmpty();
    }

    [Fact]
    public void Two_equally_near_jobs_give_a_question_without_a_suggestion()
    {
        // "मार" is one letter from भर, तार and माती: which one he meant is his to say.
        FarmOperationWords.NearMisses("मार लावणे").Should().HaveCountGreaterThan(1);
        var root = JsonNode.Parse(Answer("""[{"title":"मार लावणे"}]"""))!.AsObject();

        FarmOperationGuard.Apply(root);

        root["cropActivities"]!.AsArray().Should().BeEmpty();
        var question = Questions(root).Should().ContainSingle().Subject;
        question.ContainsKey("suggestedRephrase").Should().BeFalse();
        Text(question, "rawText").Should().Be("मार लावणे", "with no words of his on the row, the title is what is asked about");
    }

    [Fact]
    public void Removed_row_travels_whole_on_the_unclear_item()
    {
        var root = JsonNode.Parse(Answer(
            """
            [{"id":"act_1","title":"नाती लावणे","sourceText":"द्राक्ष 1 मध्ये नाती लावली","placeSaid":"द्राक्ष 1 मध्ये",
              "placeKind":"chosen","targetPlotName":"द्राक्ष 1","progress":{"unitsDone":10,"unit":"rows"}},
             {"id":"act_2","title":"छाटणी","sourceText":"छाटणी केली"}]
            """,
            ""","inputs":[{"productName":"Urea","linkedActivityId":"act_1"}],"unclearSegments":[{"id":"unclear_op_1","kind":"farmOperation","rawText":"x"}]"""))!.AsObject();
        var before = root["cropActivities"]![0]!.DeepClone();

        FarmOperationGuard.Apply(root);

        Titles(root).Should().Equal("छाटणी");
        var question = Questions(root).Should().HaveCount(2).And.Subject.Last();
        Text(question, "id").Should().Be("unclear_op_2", "numbered after the questions already there");
        JsonNode.DeepEquals(question["row"], before).Should().BeTrue("id, place marks and numbers travel with the row");
        Text(root["inputs"]![0], "linkedActivityId").Should().Be("act_1", "the link resolves again when the row is restored");
    }

    [Fact]
    public void Basket_word_is_in_the_vocab()
    {
        MarathiPromptData.MarathiVocab["basket"].Should().Equal("पाटी", "पाट्या", "पाट्यात");
        MarathiPromptData.BuildVocabListing().Should().Contain("- basket: पाटी, पाट्या, पाट्यात");
    }

    // ── the merge gate's risk measure (A2 Step 5) ────────────────────────────────────────────────

    [SkippableFact]
    public void Measure_titles_from_file()
    {
        var path = Environment.GetEnvironmentVariable("R14_TITLES_FILE");
        Skip.If(string.IsNullOrWhiteSpace(path) || !File.Exists(path), "R14_TITLES_FILE names no file");

        var titles = File.ReadAllLines(path!).Select(t => t.Trim()).Where(t => t.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        var questions = 0;
        var suggestions = 0;
        foreach (var title in titles)
        {
            if (FarmOperationWords.IsKnown(title))
            {
                continue;
            }

            var near = FarmOperationWords.NearMisses(title);
            if (near.Count == 0)
            {
                continue;
            }

            questions++;
            suggestions += near.Count == 1 ? 1 : 0;
            output.WriteLine($"QUESTION: {title} -> {string.Join(" / ", near)}");
        }

        output.WriteLine($"R14 A2 MEASURE: titles={titles.Count} questions={questions} suggestions={suggestions}");
    }

    private static string ScenariosFolder()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "src", "tests", "ai-eval", "scenarios")))
        {
            dir = dir.Parent;
        }

        return dir is null
            ? throw new InvalidOperationException("src/tests/ai-eval/scenarios not found above the test folder")
            : Path.Combine(dir.FullName, "src", "tests", "ai-eval", "scenarios");
    }

    [GeneratedRegex(@"^\s*-?\s*title:\s*""?([^""\r\n]+?)""?\s*$", RegexOptions.Multiline)]
    private static partial Regex GoldenTitle();
}
