// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A3; doctrine P4)
//
// One amount he said once is one money line. "tractor-चे ₹1000 झाले" must never be ₹1000 on the tractor AND ₹1000 as an expense:
// the day would then show ₹2000 he never spent. The 10:08 note did not have this double (C0: the tractor row had no cost), so
// A3 is a guard against it. It never adds or changes an amount; it only keeps one of two lines holding the same said amount.
using System.Text.Json.Nodes;
using FluentAssertions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R14MachineCostOnceTests
{
    // ── helpers ──────────────────────────────────────────────────────────────────────────────────

    private static JsonObject Sorted(string answerJson, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            answerJson, pipelineVersion: "openai-server-v1", serverTranscript: transcript))!.AsObject();

    private static string Answer(string machinery, string expenses) =>
        $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[],"machinery":{{machinery}},"activityExpenses":{{expenses}},"confidence":0.9}""";

    private static JsonObject[] Rows(JsonObject root, string bucket) =>
        (root[bucket] as JsonArray ?? []).OfType<JsonObject>().ToArray();

    private static decimal? Amount(JsonObject row, string key) =>
        row[key] is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;

    /// <summary>Every money amount on the day: machine rent and fuel, and the expenses.</summary>
    private static decimal MoneyOnTheDay(JsonObject root) =>
        Rows(root, "machinery").Sum(m => (Amount(m, "rentalCost") ?? 0m) + (Amount(m, "fuelCost") ?? 0m))
        + Rows(root, "activityExpenses").Sum(e => Amount(e, "totalAmount") ?? 0m);

    // ── the double ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void One_amount_said_once_on_both_lines_is_kept_once()
    {
        const string transcript = "आज नांगरणी झाली. tractor-चे ₹1000 झाले.";
        var answer = Answer(
            """[{"type":"tractor","rentalCost":1000,"sourceText":"tractor-चे ₹1000 झाले"}]""",
            """[{"reason":"tractor","totalAmount":1000,"sourceText":"tractor-चे ₹1000 झाले"}]""");

        var root = Sorted(answer, transcript);

        var machine = Rows(root, "machinery").Should().ContainSingle().Subject;
        machine.ContainsKey("rentalCost").Should().BeFalse("no hire word: the money stays on the expense line only");
        Text(machine, "type").Should().Be("tractor", "the machine he used stays on the record");
        var expense = Rows(root, "activityExpenses").Should().ContainSingle().Subject;
        Amount(expense, "totalAmount").Should().Be(1000m);
        MoneyOnTheDay(root).Should().Be(1000m, "he said ₹1000 once");
    }

    [Fact]
    public void Hire_word_keeps_the_cost_on_the_machine_line()
    {
        const string transcript = "ट्रॅक्टर भाड्याने आणला, 1000 रुपये.";
        var answer = Answer(
            """[{"type":"tractor","ownership":"rented","rentalCost":1000,"sourceText":"ट्रॅक्टर भाड्याने आणला, 1000 रुपये"}]""",
            """[{"reason":"ट्रॅक्टर भाडे","totalAmount":1000,"sourceText":"ट्रॅक्टर भाड्याने आणला, 1000 रुपये"}]""");

        var root = Sorted(answer, transcript);

        Amount(Rows(root, "machinery").Single(), "rentalCost").Should().Be(1000m);
        Rows(root, "activityExpenses").Should().BeEmpty("the hire money is the machine's rent, written once");
        MoneyOnTheDay(root).Should().Be(1000m);
    }

    [Fact]
    public void Fuel_word_keeps_the_fuel_cost_on_the_machine_line()
    {
        const string transcript = "ट्रॅक्टरला डिझेल 800 रुपयांचे भरले.";
        var answer = Answer(
            """[{"type":"tractor","fuelCost":800,"sourceText":"ट्रॅक्टरला डिझेल 800 रुपयांचे भरले"}]""",
            """[{"reason":"डिझेल","totalAmount":800,"sourceText":"डिझेल 800 रुपयांचे भरले"}]""");

        var root = Sorted(answer, transcript);

        Amount(Rows(root, "machinery").Single(), "fuelCost").Should().Be(800m);
        Rows(root, "activityExpenses").Should().BeEmpty();
    }

    [Fact]
    public void Rent_amount_on_words_that_name_only_fuel_is_not_kept_on_the_machine()
    {
        // The rent key needs a hire word; diesel words do not make an amount rent, and the guard never moves an amount to
        // another key. The expense line keeps it.
        const string transcript = "ट्रॅक्टरला डिझेल 800 रुपयांचे भरले.";
        var answer = Answer(
            """[{"type":"tractor","rentalCost":800,"sourceText":"ट्रॅक्टरला डिझेल 800 रुपयांचे भरले"}]""",
            """[{"reason":"डिझेल","totalAmount":800,"sourceText":"ट्रॅक्टरला डिझेल 800 रुपयांचे भरले"}]""");

        var root = Sorted(answer, transcript);

        Rows(root, "machinery").Single().ContainsKey("rentalCost").Should().BeFalse();
        Amount(Rows(root, "activityExpenses").Single(), "totalAmount").Should().Be(800m);
    }

    [Fact]
    public void Spray_oil_said_once_stays_on_the_expense_not_the_tractor()
    {
        // "तेल" alone is not a fuel word: "निंबोळी तेल" / "फवारणीचं तेल" is spray oil. The expense row, in his own words, keeps it
        // (merge-gate ruling, A3 review).
        const string transcript = "ट्रॅक्टरने निंबोळी तेल 500 चं फवारलं.";
        var answer = Answer(
            """[{"type":"tractor","fuelCost":500,"sourceText":"ट्रॅक्टरने निंबोळी तेल 500 चं फवारलं"}]""",
            """[{"reason":"निंबोळी तेल","totalAmount":500,"sourceText":"ट्रॅक्टरने निंबोळी तेल 500 चं फवारलं"}]""");

        var root = Sorted(answer, transcript);

        var machine = Rows(root, "machinery").Should().ContainSingle("the tractor was used").Subject;
        machine.ContainsKey("fuelCost").Should().BeFalse();
        Amount(Rows(root, "activityExpenses").Should().ContainSingle().Subject, "totalAmount").Should().Be(500m);
        MoneyOnTheDay(root).Should().Be(500m);
    }

    [Fact]
    public void Reason_naming_the_machine_ties_the_lines_when_the_words_do_not_overlap()
    {
        const string transcript = "ट्रॅक्टर आणला. ₹1000 झाले.";
        var answer = Answer(
            """[{"type":"tractor","rentalCost":1000,"sourceText":"ट्रॅक्टर आणला"}]""",
            """[{"reason":"ट्रॅक्टरचे","totalAmount":1000,"sourceText":"₹1000 झाले"}]""");

        var root = Sorted(answer, transcript);

        Rows(root, "machinery").Single().ContainsKey("rentalCost").Should().BeFalse();
        Rows(root, "activityExpenses").Should().ContainSingle();
    }

    // ── what is left alone ───────────────────────────────────────────────────────────────────────

    [Fact]
    public void Same_amount_said_twice_keeps_both()
    {
        const string transcript = "ट्रॅक्टर भाड्याने 1000 आणि ट्रॅक्टरच्या डिझेलला 1000.";
        SaidNumbers.TimesSaid(transcript, 1000m).Should().Be(2);
        var answer = Answer(
            """[{"type":"tractor","rentalCost":1000,"sourceText":"ट्रॅक्टर भाड्याने 1000"}]""",
            """[{"reason":"ट्रॅक्टर डिझेल","totalAmount":1000,"sourceText":"ट्रॅक्टरच्या डिझेलला 1000"}]""");

        var root = Sorted(answer, transcript);

        Amount(Rows(root, "machinery").Single(), "rentalCost").Should().Be(1000m);
        Amount(Rows(root, "activityExpenses").Single(), "totalAmount").Should().Be(1000m);
        MoneyOnTheDay(root).Should().Be(2000m, "he said ₹1000 twice");
    }

    [Fact]
    public void An_expense_not_tied_to_the_machine_is_left_alone()
    {
        // The same amount on an unrelated line: which one is wrong is not the guard's to guess.
        const string transcript = "ट्रॅक्टर भाड्याने 1000 रुपये, चहाला दिले.";
        var answer = Answer(
            """[{"type":"tractor","rentalCost":1000,"sourceText":"ट्रॅक्टर भाड्याने 1000 रुपये"}]""",
            """[{"reason":"चहा","totalAmount":1000,"sourceText":"चहाला दिले"}]""");

        var root = Sorted(answer, transcript);

        Amount(Rows(root, "machinery").Single(), "rentalCost").Should().Be(1000m);
        Rows(root, "activityExpenses").Should().ContainSingle();
    }

    [Fact]
    public void The_1008_note_is_unchanged()
    {
        var root = Sorted(R14C0Answer.StoredAnswer, R14C0Answer.FullTranscript);

        Rows(root, "activityExpenses").Select(e => Amount(e, "totalAmount")).Should().Equal(1000m, 500m);
        var machine = Rows(root, "machinery").Should().ContainSingle().Subject;
        machine.ContainsKey("rentalCost").Should().BeFalse();
        machine.ContainsKey("fuelCost").Should().BeFalse();
    }

    [Fact]
    public void Without_a_transcript_nothing_is_touched()
    {
        var root = JsonNode.Parse(Answer(
            """[{"type":"tractor","rentalCost":1000,"sourceText":"tractor-चे ₹1000 झाले"}]""",
            """[{"reason":"tractor","totalAmount":1000,"sourceText":"tractor-चे ₹1000 झाले"}]"""))!.AsObject();

        MachineCostOnceGuard.Apply(root);

        Amount(Rows(root, "machinery").Single(), "rentalCost").Should().Be(1000m);
        Rows(root, "activityExpenses").Should().ContainSingle();
    }

    // ── counting ─────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Times_said_counts_each_spoken_amount_once()
    {
        SaidNumbers.TimesSaid("tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले.", 1000m).Should().Be(1);
        SaidNumbers.TimesSaid("tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले.", 500m).Should().Be(1);
        SaidNumbers.TimesSaid("1000 आणि 1000", 1000m).Should().Be(2);
        SaidNumbers.TimesSaid("1,000 रुपये", 1000m).Should().Be(1);
        SaidNumbers.TimesSaid("एक हजार रुपये", 1000m).Should().Be(1, "\"एक हजार\" is one amount, not two");
        SaidNumbers.TimesSaid("दोन हजार पाचशे रुपये", 2500m).Should().Be(1);
        SaidNumbers.TimesSaid("साडे तीन हजार", 3500m).Should().Be(1);
        SaidNumbers.TimesSaid("चारशे रुपये", 1000m).Should().Be(0);
        SaidNumbers.TimesSaid(null, 1000m).Should().Be(0);
    }

    // ── the prompt ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void Prompt_says_machine_money_is_written_once()
    {
        var prompt = new AiPromptBuilder(new AiPromptTemplateRegistry(), Options.Create(new AiPromptOptions { UseModularPrompt = false }))
            .BuildVoiceParsingPrompt(new VoiceParseContext(
                AvailableCrops: [new CropInfo("crop-1", "Grapes", [])],
                Profile: new FarmerProfileInfo(
                    Motors: [], WaterResources: [], Machineries: [],
                    LedgerDefaults: new LedgerDefaultsInfo(new IrrigationDefaultInfo("drip", 45), new LabourDefaultInfo(450m))),
                FarmContext: null,
                FocusCategory: null,
                VocabDb: null));

        prompt.Should().Contain("Money said for a machine is written ONCE");
    }

    private static string? Text(JsonObject row, string key) =>
        row[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;
}
