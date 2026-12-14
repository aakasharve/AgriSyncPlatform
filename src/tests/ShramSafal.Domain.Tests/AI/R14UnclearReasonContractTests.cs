// spec: r14-test-build-review-repair-plan-2026-12-14 (R14, merge-gate ruling after A1b-server)
//
// The phone reads an unclear item's `reason` through a CLOSED z.enum (UnclearReasonSchema in
// src/clients/mobile-web/src/domain/ai/contracts/AgriLogResponseSchema.ts) inside a strict answer schema. A reason the server writes that is not
// in that list breaks the parse of the whole voice note on every installed phone (the 10 Dec pilot APK too). A1a wrote
// "labour_parts_exceed_total": that is how this test came about. Rule from now on: a new meaning goes in an extra key (the item is
// .passthrough()), never a new reason value. This test reads the phone's file from the repo, as the phone's dfesTuning.test.ts reads DfesTuning.cs.
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using FluentAssertions;
using ShramSafal.Infrastructure.AI;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Domain.Tests.AI;

public sealed partial class R14UnclearReasonContractTests(ITestOutputHelper output)
{
    /// <summary>Every reason a server guard writes on an unclear item it adds, by the guard that writes it.</summary>
    private static readonly (string Guard, string Reason)[] ServerReasons =
    [
        (nameof(LabourPartsGuard), LabourPartsGuard.ExceedReason),
        (nameof(FarmOperationGuard), FarmOperationGuard.Reason),
        (nameof(DoneWorkPlannedTaskGuard), DoneWorkPlannedTaskGuard.QuestionReason),
    ];

    [Fact]
    public void Every_unclear_reason_the_server_writes_is_one_the_phone_accepts()
    {
        var accepted = PhoneReasons();
        output.WriteLine($"phone UnclearReasonSchema: {string.Join(", ", accepted)}");

        foreach (var (guard, reason) in ServerReasons)
        {
            accepted.Should().Contain(reason,
                $"{guard} writes reason \"{reason}\" on an unclear item, and the phone's closed enum refuses any other value (put a new meaning in an extra key)");
        }
    }

    [Fact]
    public void Every_guard_that_adds_an_unclear_item_is_in_that_list()
    {
        // A guard that starts writing unclear items must declare its reason above, or this test cannot vouch for it.
        var writers = Directory.EnumerateFiles(AiSourceFolder(), "*.cs")
            .Where(file => UnclearListWrite().IsMatch(File.ReadAllText(file)))
            .Select(Path.GetFileNameWithoutExtension)
            .Order(StringComparer.Ordinal)
            .ToList();
        output.WriteLine($"guards that create the unclear list: {string.Join(", ", writers)}");

        writers.Should().BeEquivalentTo(ServerReasons.Select(r => r.Guard));
    }

    [Fact]
    public void Every_unclear_reason_the_fewshot_teaches_is_one_the_phone_accepts()
    {
        var accepted = PhoneReasons();
        var taught = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var example in MarathiPromptData.FewShotExamples)
        {
            using var doc = JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim());
            if (doc.RootElement.TryGetProperty("unclearSegments", out var items))
            {
                foreach (var item in items.EnumerateArray().Where(i => i.TryGetProperty("reason", out _)))
                {
                    taught.Add(item.GetProperty("reason").GetString()!);
                }
            }
        }

        output.WriteLine($"reasons the examples teach: {string.Join(", ", taught)}");
        taught.Should().NotBeEmpty();
        accepted.Should().Contain(taught);
    }

    // ── A1a-fix-2: a reason the MODEL wrote that the phone does not know ───────────────────────────────────────────────────────────────

    [Fact]
    public void The_servers_list_of_accepted_reasons_equals_the_phones_both_ways()
    {
        var phone = PhoneReasons();

        UnclearReasonGuard.PhoneAccepts.Should().BeEquivalentTo(phone,
            "the server maps every other reason to \"unknown\": a value the phone added must be added here too, and one it dropped removed");
        foreach (var (_, reason) in ServerReasons)
        {
            UnclearReasonGuard.PhoneAccepts.Should().Contain(reason);
        }
    }

    [Fact]
    public void The_1008_notes_own_unclear_reason_becomes_unknown_and_keeps_the_models_word()
    {
        var stored = JsonNode.Parse(R14C0Answer.StoredAnswer)!.AsObject();
        var before = stored["unclearSegments"]!.AsArray().Single()!.AsObject();
        before["reason"]!.GetValue<string>().Should().Be("ambiguous_quantity_or_unit", "the model's own word, not one of the phone's");

        var root = Sorted(R14C0Answer.StoredAnswer, R14C0Answer.FullTranscript);

        var heard = root["unclearSegments"]!.AsArray().OfType<JsonObject>().Single(u => Text(u, "rawText") == "प्रत्येक ओळीला 10 पाट्यात");
        Text(heard, "reason").Should().Be("unknown");
        Text(heard, "reasonSaid").Should().Be("ambiguous_quantity_or_unit");
        JsonNode.DeepEquals(Without(heard, "reason", "reasonSaid"), Without(before, "reason", "reasonSaid")).Should().BeTrue(
            "only the reason changes: rawText, confidence and userMessage stay exactly as the model wrote them");

        // The server's own question in the same note already carries a phone value and is untouched.
        var asked = root["unclearSegments"]!.AsArray().OfType<JsonObject>().Single(u => Text(u, "kind") == FarmOperationGuard.Kind);
        Text(asked, "reason").Should().Be("unknown_vocabulary");
        asked.ContainsKey("reasonSaid").Should().BeFalse();
    }

    [Theory]
    [InlineData("""{"rawText":"x","reason":"unknown_vocabulary","confidence":0.4}""")]   // a phone value
    [InlineData("""{"rawText":"x","reason":"unknown"}""")]
    [InlineData("""{"rawText":"x","confidence":0.4}""")]                                 // no reason
    public void An_item_with_a_phone_reason_or_none_is_untouched(string item)
    {
        var root = JsonNode.Parse($$"""{"fullTranscript":"x","unclearSegments":[{{item}}]}""")!.AsObject();

        UnclearReasonGuard.Apply(root);

        JsonNode.DeepEquals(root["unclearSegments"]![0], JsonNode.Parse(item)).Should().BeTrue();
    }

    [Theory]
    [InlineData("\"ambiguous_quantity_or_unit\"", "ambiguous_quantity_or_unit")]
    [InlineData("\"Unknown_Vocabulary\"", "Unknown_Vocabulary")]   // the phone's list is exact
    [InlineData("\"\"", "")]
    public void Any_other_reason_becomes_unknown_with_the_models_word_beside_it(string reason, string said)
    {
        var root = JsonNode.Parse($$"""{"unclearSegments":[{"id":"u1","rawText":"x","reason":{{reason}},"userMessage":"m"}]}""")!.AsObject();

        UnclearReasonGuard.Apply(root);

        var item = root["unclearSegments"]![0]!.AsObject();
        Text(item, "reason").Should().Be("unknown");
        Text(item, "reasonSaid").Should().Be(said);
        JsonNode.DeepEquals(Without(item, "reason", "reasonSaid"), JsonNode.Parse("""{"id":"u1","rawText":"x","userMessage":"m"}""")).Should().BeTrue();
    }

    private static JsonObject Sorted(string answerJson, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            answerJson, pipelineVersion: "openai-server-v1", serverTranscript: transcript))!.AsObject();

    [Fact]
    public void A_null_or_non_text_reason_also_becomes_unknown_in_place()
    {
        var root = JsonNode.Parse("""{"unclearSegments":[{"reason":null,"rawText":"a"},{"reason":3,"rawText":"b"}]}""")!.AsObject();

        UnclearReasonGuard.Apply(root);

        var items = root["unclearSegments"]!.AsArray().OfType<JsonObject>().ToArray();
        Text(items[0], "reason").Should().Be("unknown");
        items[0].ContainsKey("reasonSaid").Should().BeFalse("a null is no word of the model's");
        items[0].Select(p => p.Key).First().Should().Be("reason", "the key keeps its place");
        Text(items[1], "reason").Should().Be("unknown");
        items[1]["reasonSaid"]!.GetValue<int>().Should().Be(3);
    }

    private static string? Text(JsonNode? node, string key) =>
        node?[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : null;

    private static JsonObject Without(JsonObject item, params string[] keys)
    {
        var copy = item.DeepClone().AsObject();
        foreach (var key in keys)
        {
            copy.Remove(key);
        }

        return copy;
    }

    private static IReadOnlyList<string> PhoneReasons()
    {
        var schema = File.ReadAllText(Path.Combine(RepoRoot(), PhoneSchemaPath));
        var block = PhoneEnum().Match(schema);
        block.Success.Should().BeTrue($"{PhoneSchemaPath} still declares UnclearReasonSchema as a z.enum");
        var values = EnumValue().Matches(block.Groups[1].Value).Select(m => m.Groups[1].Value).ToList();
        values.Should().Contain("unknown", "the list was read whole");
        return values;
    }

    private const string PhoneSchemaPath = "src/clients/mobile-web/src/domain/ai/contracts/AgriLogResponseSchema.ts";

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, PhoneSchemaPath)))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException($"{PhoneSchemaPath} not found above the test folder");
    }

    private static string AiSourceFolder() =>
        Path.Combine(RepoRoot(), "src", "apps", "ShramSafal", "ShramSafal.Infrastructure", "AI");

    [GeneratedRegex(@"const\s+UnclearReasonSchema\s*=\s*z\.enum\(\s*\[(.*?)\]\s*\)", RegexOptions.Singleline)]
    private static partial Regex PhoneEnum();

    [GeneratedRegex(@"'([^']+)'")]
    private static partial Regex EnumValue();

    [GeneratedRegex(@"\[""unclearSegments""\]\s*=")]
    private static partial Regex UnclearListWrite();
}
