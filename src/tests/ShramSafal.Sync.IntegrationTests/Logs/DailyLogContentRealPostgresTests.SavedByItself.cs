// spec: r18-build-plan-2026-12-31 (D-240, Task S1.2)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// R18 S1.2 on REAL Postgres, as the app role, through the real sync batch - a partial of <see cref="DailyLogContentRealPostgresTests"/> so
/// it runs on that class's own scratch database, roles and helpers (<c>REQUIRES_POSTGRES_ROOT_CONN</c>; fail-loud when no Postgres is reachable).
/// NOT RUN by the S1 builder (founder 31 Dec: tests at the final stage): written for the release lead's throw-away Postgres.
/// <list type="number">
/// <item>the "saved by itself" mark (<c>content.savedByItself</c>) a mukadam's phone pushes is stored with the record and reaches the owner's
/// pull with the same <c>spokenAtUtc</c>; it adds no verification event (saving by itself is never a confirmation);</item>
/// <item>an edit from a phone that does not send the key keeps it;</item>
/// <item>a push without the key, shaped like Play 1.0.17, is exactly as before;</item>
/// <item>a mark of the wrong shape is refused whole, in the pinned sentence, and writes nothing.</item>
/// </list>
/// </summary>
public sealed partial class DailyLogContentRealPostgresTests
{
    private const string SpokenAtUtc = "2026-12-31T04:45:00Z";

    private static object PlainWater() => new
    {
        schema = 1,
        irrigation = new object[] { new { id = "irr-1", method = "Flood", source = "Canal" } },
    };

    private static object SavedByItselfWater() => new
    {
        schema = 1,
        irrigation = new object[] { new { id = "irr-1", method = "Flood", source = "Canal" } },
        savedByItself = new { spokenAtUtc = SpokenAtUtc },
    };

    [Fact]
    public async Task SavedByItself_round_trips_to_the_owner_pull()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        var twinId = Guid.NewGuid();
        await PushAppliedAsync(MukadamA, "create_daily_log", "req-r18-sbi-create", CreatePayload(logId, SavedByItselfWater(), operatorId: MukadamA));
        await PushAppliedAsync(MukadamA, "create_daily_log", "req-r18-sbi-twin", CreatePayload(twinId, PlainWater(), operatorId: MukadamA));

        var rows = await ReadContentRowsAsync(logId);
        rows.Should().ContainSingle();
        JsonElement.DeepEquals(rows[0].Document.RootElement, JsonSerializer.SerializeToElement(SavedByItselfWater())).Should().BeTrue(
            "the mark is stored exactly as the phone sent it, in the same document as the buckets");
        (await ReadTaskTypesAsync(logId)).Should().HaveCount(1, "only the water is work; the mark is not a task line");

        var pulled = await PullDailyLogAsync(OwnerA, logId);
        pulled.Content.Should().NotBeNull();
        pulled.Content!.Document.GetProperty("savedByItself").GetProperty("spokenAtUtc").GetString().Should().Be(SpokenAtUtc,
            "the owner's notice names the time he spoke from the record itself, never a guess (P4)");

        var twin = await PullDailyLogAsync(OwnerA, twinId);
        output.WriteLine($"[EVIDENCE] events with the mark: [{string.Join(",", pulled.VerificationEvents.Select(e => e.Status))}]"
                         + $" without: [{string.Join(",", twin.VerificationEvents.Select(e => e.Status))}]");
        pulled.VerificationEvents.Select(e => (e.Status, e.Reason, e.VerifiedByUserId))
            .Should().Equal(twin.VerificationEvents.Select(e => (e.Status, e.Reason, e.VerifiedByUserId)),
                "saving by itself is never a confirmation: the record's events are those of the same save without the mark");
        pulled.LastVerificationStatus.Should().Be(twin.LastVerificationStatus);

        // An edit from a phone that does not know the key drops it; that is not his removal (P3).
        await PushAppliedAsync(OwnerA, "revise_log_content", "req-r18-sbi-edit", RevisePayload(logId, 1, EditedContent()));

        var afterEdit = await ReadContentRowsAsync(logId);
        output.WriteLine($"[EVIDENCE] versions after an edit without savedByItself: {Describe(afterEdit)}");
        afterEdit.Should().HaveCount(2);
        afterEdit[1].Document.RootElement.GetProperty("savedByItself").GetProperty("spokenAtUtc").GetString().Should().Be(SpokenAtUtc,
            "the mark is carried onto the new version");
        afterEdit[1].Document.RootElement.GetProperty("irrigation")[0].GetProperty("method").GetString().Should().Be("Drip",
            "his edit is otherwise stored as he sent it");
    }

    [Fact]
    public async Task A_push_without_the_key_is_unchanged()
    {
        // The Play 1.0.17 voice create: no content at all.
        var oldId = Guid.NewGuid();
        await PushAppliedAsync(CoOwnerA, "create_daily_log", "create_daily_log:" + oldId, OldCreatePayload(oldId, CoOwnerA));
        (await ReadContentRowsAsync(oldId)).Should().BeEmpty();
        (await PullDailyLogAsync(OwnerA, oldId)).Content.Should().BeNull("an old phone's record states no details, as before");

        // A content save that does not send the key: stored as sent, nothing added by the server.
        var logId = Guid.NewGuid();
        await PushAppliedAsync(MukadamA, "create_daily_log", "req-r18-sbi-none", CreatePayload(logId, PlainWater(), operatorId: MukadamA));

        var rows = await ReadContentRowsAsync(logId);
        rows.Should().ContainSingle();
        JsonElement.DeepEquals(rows[0].Document.RootElement, JsonSerializer.SerializeToElement(PlainWater())).Should().BeTrue();
        rows[0].Document.RootElement.TryGetProperty("savedByItself", out _).Should().BeFalse("the server never adds the mark");
        (await PullDailyLogAsync(OwnerA, logId)).Content!.Document.TryGetProperty("savedByItself", out _).Should().BeFalse();
    }

    [Fact]
    public async Task A_saved_by_itself_mark_of_the_wrong_shape_is_refused_whole_and_nothing_is_written()
    {
        var logId = Guid.NewGuid();
        var content = new Dictionary<string, object?>
        {
            ["schema"] = 1,
            ["irrigation"] = new object[] { new { id = "irr-1", method = "Flood" } },
            ["savedByItself"] = true,
        };

        var push = await PushAsync(MukadamA, "create_daily_log", "req-r18-sbi-refused", CreatePayload(logId, content, operatorId: MukadamA));

        var result = Assert.Single(push.Value!.Results);
        output.WriteLine($"[EVIDENCE] savedByItself=true -> {result.Status} {result.ErrorCode}: {result.ErrorMessage}");
        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be(
            "create_daily_log content savedByItself must be an object with only spokenAtUtc, an ISO-8601 UTC time ending in Z.");
        (await ScalarLongAsync("SELECT COUNT(*) FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(0, "refused whole, never trimmed");
        (await ReadContentRowsAsync(logId)).Should().BeEmpty();
    }
}
