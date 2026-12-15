// spec: r14-test-build-review-repair-plan-2026-12-14 (15 Dec founder check on the PC; doctrine P4, P7)
//
// Founder, 15 Dec: "1000 रुपये ट्रॅक्टरला गेले is use of machinery". The sorter's rule put money said for a machine on ONE
// expense line and wrote the machine only when he said it was "used", so "ट्रॅक्टरचे ₹1000 गेले" left यंत्र empty and the
// saved screen said "यंत्र — सांगितलं नाही". Money spent on a machine today means the machine worked today: the machine row is
// added, with no amount on it (the money stays once, on the expense line). Repairs, instalments and the like are not use.
using System.Text.Json.Nodes;
using FluentAssertions;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R15MachineFromExpenseTests
{
    private static JsonObject Sorted(string answerJson, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            answerJson, pipelineVersion: "openai-server-v1", serverTranscript: transcript))!.AsObject();

    private static string Answer(string machinery, string expenses) =>
        $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[],"machinery":{{machinery}},"activityExpenses":{{expenses}},"confidence":0.9}""";

    private static JsonObject[] Rows(JsonObject root, string bucket) =>
        (root[bucket] as JsonArray ?? []).OfType<JsonObject>().ToArray();

    private static string Text(JsonObject row, string key) =>
        row[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : string.Empty;

    private static decimal? Amount(JsonObject row, string key) =>
        row[key] is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;

    // The founder's note of 15 Dec 09:40, as the server sorted it (job 45120a50).
    private const string FounderNote =
        "आज माती लावून घेतली. 10 जणांनी urea-चं खत सोडलं. 5 जणांनी सरी सोडल्या. प्रत्येक ओळीला 5 पाट्या खत गेलं. Motor खराब असल्यामुळे पाणी देता आलं नाही. ट्रॅक्टरचे ₹1000 गेले, चहा पाण्याला ₹500 गेले.";

    [Fact]
    public void Money_spent_on_the_tractor_today_records_the_tractor_as_used_with_the_money_once()
    {
        var answer = Answer("[]",
            """[{"reason":"ट्रॅक्टर","sourceText":"ट्रॅक्टरचे ₹1000 गेले","totalAmount":1000},{"reason":"चहा पाणी","sourceText":"चहा पाण्याला ₹500 गेले","totalAmount":500}]""");

        var root = Sorted(answer, FounderNote);

        var machine = Rows(root, "machinery").Should().ContainSingle().Subject;
        Text(machine, "type").Should().Be("tractor");
        Text(machine, "sourceText").Should().Be("ट्रॅक्टरचे ₹1000 गेले", "the machine row carries his own words");
        machine.ContainsKey("rentalCost").Should().BeFalse("he did not say the ₹1000 was hire");
        machine.ContainsKey("fuelCost").Should().BeFalse("he did not say the ₹1000 was diesel");
        machine.ContainsKey("hoursUsed").Should().BeFalse("no hours were said (P4)");
        var expenses = Rows(root, "activityExpenses");
        expenses.Should().HaveCount(2);
        expenses.Sum(e => Amount(e, "totalAmount") ?? 0m).Should().Be(1500m, "₹1000 + ₹500, each said once (P7)");
    }

    [Fact]
    public void A_tractor_row_the_sorter_already_wrote_is_not_doubled()
    {
        const string transcript = "ट्रॅक्टरने नांगरणी केली. ट्रॅक्टरचे ₹800 झाले.";
        var answer = Answer("""[{"type":"tractor","sourceText":"ट्रॅक्टरने नांगरणी केली"}]""",
            """[{"reason":"ट्रॅक्टर","sourceText":"ट्रॅक्टरचे ₹800 झाले","totalAmount":800}]""");

        var root = Sorted(answer, transcript);

        Rows(root, "machinery").Should().ContainSingle();
    }

    [Fact]
    public void Money_for_tea_adds_no_machine()
    {
        const string transcript = "चहा पाण्याला ₹500 गेले.";
        var root = Sorted(Answer("[]", """[{"reason":"चहा पाणी","sourceText":"चहा पाण्याला ₹500 गेले","totalAmount":500}]"""), transcript);

        Rows(root, "machinery").Should().BeEmpty();
    }

    [Theory]
    [InlineData("ट्रॅक्टर दुरुस्तीला ₹2000 गेले", "ट्रॅक्टर दुरुस्ती")]
    [InlineData("ट्रॅक्टरचा हप्ता ₹15000 भरला", "ट्रॅक्टर हप्ता")]
    [InlineData("tractor repair ला 2000 गेले", "tractor repair")]
    public void Repair_or_instalment_money_is_not_the_machine_working_today(string said, string reason)
    {
        var amount = said.Contains("15000") ? 15000 : 2000;
        var answer = Answer("[]", $$"""[{"reason":"{{reason}}","sourceText":"{{said}}","totalAmount":{{amount}}}]""");

        var root = Sorted(answer, said + ".");

        Rows(root, "machinery").Should().BeEmpty();
        Rows(root, "activityExpenses").Should().ContainSingle();
    }

    [Fact]
    public void A_machine_word_he_did_not_say_adds_nothing()
    {
        // The reason names a tractor but his words do not: nothing is added on a word that is not his (P4).
        const string transcript = "भाड्याचे ₹1000 गेले.";
        var root = Sorted(Answer("[]", """[{"reason":"ट्रॅक्टर","sourceText":"भाड्याचे ₹1000 गेले","totalAmount":1000}]"""), transcript);

        Rows(root, "machinery").Should().BeEmpty();
    }
}
