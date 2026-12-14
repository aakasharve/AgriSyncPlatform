// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-server)
using System.Text.Json.Nodes;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// R14 A1b-server through the real handlers (the shape and the carry rules alone are <c>LogContentLabourPartsTests</c>): the labour parts are
/// stored with the record in the same save, a correction that does not send them keeps them, one that sends <c>[]</c> removes them, and the
/// हजेरी door stores no content, so no parts either (B002).
/// </summary>
public sealed partial class BindLedgerToSavedContentTests
{
    private const string WithParts = """
        {"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"}],
         "labourParts":[{"id":"la-1","parts":[{"id":"part_1","count":5,"sourceText":"5 जणांनी नाती लावून घेतली"},{"id":"part_2","count":10,"activity":"सरी काढणे","sourceText":"10 जणांनी सरी काढून घेतल्या"}]}]}
        """;

    [Fact]
    public async Task A_record_with_labourParts_is_stored_with_them_and_an_edit_without_the_key_keeps_them()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(WithParts, AiJobGuid))).IsSuccess.Should().BeTrue();
        var stored = JsonNode.Parse(repo.ContentVersions.Single().DocumentJson)!["labourParts"];
        JsonNode.DeepEquals(stored, JsonNode.Parse(WithParts)!["labourParts"]).Should().BeTrue("stored exactly as the phone sent them");

        // An older phone's correction: it does not know the key and drops it.
        const string edit = """{"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"},{"id":"c2","title":"खुरपणी"}]}""";
        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: edit, Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue();
        var v2 = JsonNode.Parse(repo.ContentVersions.Single(v => v.ContentVersion == 2).DocumentJson)!;
        JsonNode.DeepEquals(v2["labourParts"], stored).Should().BeTrue("the parts and his words in them are carried whole");
        v2["cropActivities"]!.AsArray().Should().HaveCount(2, "his edit is otherwise as he sent it");
    }

    [Fact]
    public async Task An_edit_that_sends_empty_labourParts_removes_them()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(WithParts, AiJobGuid))).IsSuccess.Should().BeTrue();

        const string edit = """{"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"}],"labourParts":[]}""";
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: edit, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        var v2 = JsonNode.Parse(repo.ContentVersions.Single(v => v.ContentVersion == 2).DocumentJson)!;
        v2["labourParts"]!.AsArray().Should().BeEmpty();
    }

    [Fact]
    public async Task Labour_door_create_stores_no_labourParts()
    {
        var repo = SeededRepo();

        var result = await CreateHandler(repo, AiAnswer).HandleAsync(
            CreateCommand(WithParts, AiJobGuid) with { CaptureScope = DailyLogCaptureScope.Labour });

        result.IsSuccess.Should().BeTrue();
        repo.ContentVersions.Should().BeEmpty("only labour may be written at the हजेरी door (B002): no content, so no parts");
    }
}
