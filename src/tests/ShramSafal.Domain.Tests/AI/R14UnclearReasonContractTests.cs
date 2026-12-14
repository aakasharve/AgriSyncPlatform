// spec: r14-test-build-review-repair-plan-2026-12-14 (R14, merge-gate ruling after A1b-server)
//
// The phone reads an unclear item's `reason` through a CLOSED z.enum (UnclearReasonSchema in
// src/clients/mobile-web/src/domain/ai/contracts/AgriLogResponseSchema.ts) inside a strict answer schema. A reason the server writes that is not
// in that list breaks the parse of the whole voice note on every installed phone (the 10 Dec pilot APK too). A1a wrote
// "labour_parts_exceed_total": that is how this test came about. Rule from now on: a new meaning goes in an extra key (the item is
// .passthrough()), never a new reason value. This test reads the phone's file from the repo, as the phone's dfesTuning.test.ts reads DfesTuning.cs.
using System.Text.Json;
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
