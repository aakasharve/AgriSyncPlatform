// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D13)
// The words the server uses to suggest what the phone does with a parsed recording live in ONE contract file,
// sync-contract/schemas/voice-suggested-actions.json (the phone reads the same file; its own pin is tests/voiceSuggestedActions.test.ts in
// sync-contract). This test pins the server's list to that file, like WorkKindsTests pins work-kinds.json. Added AFTER the contract file lands
// (server-wiring-after-contract.diff): it cannot pass before the file exists.
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Domain.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class VoiceSuggestedActionsContractTests
{
    private static JsonDocument ContractFile() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoRoot(), "sync-contract", "schemas", "voice-suggested-actions.json")));

    [Fact]
    public void The_four_words_the_server_sends_are_exactly_the_contract_file_in_the_same_order()
    {
        using var file = ContractFile();
        var actions = file.RootElement.GetProperty("actions").EnumerateArray().Select(e => e.GetString()!).ToList();

        VoiceSuggestedActions.All.Should().Equal(actions);
        actions.Should().Equal("auto_confirm", "review_flagged", "manual_review", "save_as_draft");
    }

    [Fact]
    public void The_contract_file_is_version_one_with_only_the_version_and_actions_keys()
    {
        using var file = ContractFile();

        file.RootElement.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("version", "actions");
        file.RootElement.GetProperty("version").GetInt32().Should().Be(1);
    }

    [Fact]
    public void The_word_the_phone_used_to_declare_but_the_server_never_sent_is_not_in_the_list()
    {
        using var file = ContractFile();

        file.RootElement.GetProperty("actions").EnumerateArray().Select(e => e.GetString())
            .Should().NotContain("ask_clarification");
        VoiceSuggestedActions.IsKnown("ask_clarification").Should().BeFalse();
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "sync-contract", "schemas", "voice-suggested-actions.json")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("sync-contract/schemas/voice-suggested-actions.json was not found above the test binaries.");
    }
}
