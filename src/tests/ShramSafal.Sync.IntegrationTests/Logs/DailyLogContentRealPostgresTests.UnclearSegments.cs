// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12)
using System;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// Register S6, finding D12 on REAL Postgres, as the app role, through the real sync batch - a partial of
/// <see cref="DailyLogContentRealPostgresTests"/> so it runs on that class's own scratch database, roles and helpers
/// (<c>REQUIRES_POSTGRES_ROOT_CONN</c>; fail-loud when no Postgres is reachable). NOT RUN by the S6 builder: written for the CTO's database gate.
///
/// <list type="number">
/// <item>the part of what he said that Sathi could not understand (<c>content.unclearSegments</c>) is stored beside the buckets in the same save
/// as the log, handed back by the pull exactly, and is NEVER turned into a task line or a ledger row (the buckets are work, this list is not);</item>
/// <item>a list of the wrong shape is refused whole, in the pinned sentence, and writes nothing.</item>
/// </list>
/// The erasure of his words inside the list is asserted in <c>DailyLogContentErasureRealPostgresTests</c> (the fixture carries an unclear part).
/// </summary>
public sealed partial class DailyLogContentRealPostgresTests
{
    [Fact]
    public async Task Unclear_parts_are_stored_with_the_record_come_back_on_the_pull_and_never_become_a_task_line()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        var content = new
        {
            schema = 1,
            irrigation = new[] { new { id = "irr-1", method = "Flood", source = "Canal" } },
            unclearSegments = new[]
            {
                new { id = "u1", rawText = "त्या गोळ्या", reason = "unknown_vocabulary" },
                new { id = "u2", rawText = "आज पाणी दिलं", reason = "incomplete_sentence" },
            },
        };

        await PushAppliedAsync(OwnerA, "create_daily_log", "req-s6-unclear-create", CreatePayload(logId, content));

        var rows = await ReadContentRowsAsync(logId);
        rows.Should().ContainSingle();
        JsonElement.DeepEquals(rows[0].Document.RootElement, JsonSerializer.SerializeToElement(content)).Should().BeTrue(
            "the unclear parts are stored exactly as the phone sent them, in the same document as the buckets");

        var tasks = await ReadTaskTypesAsync(logId);
        output.WriteLine($"[EVIDENCE] task lines with two unclear parts: {string.Join(" | ", tasks)}");
        tasks.Should().HaveCount(1, "only the irrigation bucket is work; an unclear part is not a task line");
        tasks.Should().NotContain(t => t.Contains("गोळ्या") || t.Contains("पाणी दिलं"));

        var pulled = await PullDailyLogAsync(OwnerA, logId);
        pulled.Content.Should().NotBeNull();
        pulled.Content!.Document.GetProperty("unclearSegments").GetArrayLength().Should().Be(2);
        JsonElement.DeepEquals(pulled.Content.Document, JsonSerializer.SerializeToElement(content)).Should().BeTrue(
            "the pull hands back exactly what was stored, his words in the unclear parts included for a reader who may hear them");
    }

    [Theory]
    [InlineData("confidence")]   // a key the server does not know
    [InlineData("userMessage")]  // Sathi's own wording is not kept here
    public async Task An_unclear_part_with_a_key_the_server_does_not_know_is_refused_whole_and_nothing_is_written(string extraKey)
    {
        var logId = Guid.NewGuid();
        var part = new System.Collections.Generic.Dictionary<string, object?> { ["id"] = "u1", ["rawText"] = "त्या गोळ्या", [extraKey] = 0.4 };
        var content = new
        {
            schema = 1,
            irrigation = new[] { new { id = "irr-1", method = "Flood" } },
            unclearSegments = new object[] { part },
        };

        var push = await PushAsync(OwnerA, "create_daily_log", $"req-s6-unclear-refused-{extraKey}", CreatePayload(logId, content));

        var result = Assert.Single(push.Value!.Results);
        output.WriteLine($"[EVIDENCE] unclear part with '{extraKey}' -> {result.Status} {result.ErrorCode}: {result.ErrorMessage}");
        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be(
            "create_daily_log content unclearSegments must be a list of at most 50 items, each an object with a string id and only the optional keys rawText and reason.");
        (await ScalarLongAsync("SELECT COUNT(*) FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(0, "refused whole, never trimmed");
        (await ReadContentRowsAsync(logId)).Should().BeEmpty();
    }
}
