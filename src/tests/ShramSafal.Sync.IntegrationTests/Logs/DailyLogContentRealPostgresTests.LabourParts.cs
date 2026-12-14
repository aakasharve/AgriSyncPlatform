// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-server)
using System;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// R14 A1b-server on REAL Postgres, as the app role, through the real sync batch - a partial of <see cref="DailyLogContentRealPostgresTests"/> so
/// it runs on that class's own scratch database, roles and helpers (<c>REQUIRES_POSTGRES_ROOT_CONN</c>; fail-loud when no Postgres is reachable).
/// <list type="number">
/// <item>the groups a labour total was split into (<c>content.labourParts</c>) are stored beside the buckets in the same save as the log,
/// handed back by the pull exactly, and NEVER turned into a task line (a part is not work of its own);</item>
/// <item>a correction from a phone that does not send the key keeps them, whole, his words in them included;</item>
/// <item>a part of the wrong shape is refused whole, in the pinned sentence, and writes nothing.</item>
/// </list>
/// The erasure of his words inside a part is asserted in <c>DailyLogContentErasureRealPostgresTests</c> (the fixture carries a labour part).
/// </summary>
public sealed partial class DailyLogContentRealPostgresTests
{
    private static object WithLabourParts() => new
    {
        schema = 1,
        cropActivities = new object[] { new { id = "c1", title = "सरी काढणे", sourceText = "10 जणांनी सरी काढून घेतल्या" } },
        irrigation = new object[] { new { id = "irr-1", method = "Flood", source = "Canal" } },
        labourParts = new object[]
        {
            new
            {
                id = "la-1",
                parts = new object[]
                {
                    new { id = "part_1", count = 5, sourceText = "5 जणांनी नाती लावून घेतली" },
                    new { id = "part_2", count = 10, activity = "सरी काढणे", sourceText = "10 जणांनी सरी काढून घेतल्या" },
                },
            },
        },
    };

    [Fact]
    public async Task Labour_parts_are_stored_with_the_record_come_back_on_the_pull_never_become_a_task_line_and_survive_an_edit_without_the_key()
    {
        await AssertRunsAsNonSuperuserOnOwnScratchDatabaseAsync();

        var logId = Guid.NewGuid();
        var content = WithLabourParts();
        var expectedParts = JsonSerializer.SerializeToElement(content).GetProperty("labourParts");

        await PushAppliedAsync(OwnerA, "create_daily_log", "req-r14-parts-create", CreatePayload(logId, content));

        var rows = await ReadContentRowsAsync(logId);
        rows.Should().ContainSingle();
        JsonElement.DeepEquals(rows[0].Document.RootElement, JsonSerializer.SerializeToElement(content)).Should().BeTrue(
            "the labour parts are stored exactly as the phone sent them, in the same document as the buckets");

        var tasks = await ReadTaskTypesAsync(logId);
        output.WriteLine($"[EVIDENCE] task lines with two labour parts: {string.Join(" | ", tasks)}");
        tasks.Should().HaveCount(2, "the crop work and the water are work; a labour part is not a task line of its own");

        var pulled = await PullDailyLogAsync(OwnerA, logId);
        pulled.Content.Should().NotBeNull();
        JsonElement.DeepEquals(pulled.Content!.Document.GetProperty("labourParts"), expectedParts).Should().BeTrue(
            "the pull hands back exactly what was stored, his words in the parts included for a reader who may hear them");

        // A correction from a phone that does not know the key: it drops it, and that is not his removal.
        await PushAppliedAsync(OwnerA, "revise_log_content", "req-r14-parts-edit", RevisePayload(logId, 1, EditedContent()));

        var afterEdit = await ReadContentRowsAsync(logId);
        output.WriteLine($"[EVIDENCE] versions after an edit without labourParts: {Describe(afterEdit)}");
        afterEdit.Should().HaveCount(2);
        JsonElement.DeepEquals(afterEdit[1].Document.RootElement.GetProperty("labourParts"), expectedParts).Should().BeTrue(
            "every stored entry is carried whole onto the new version");
        afterEdit[1].Document.RootElement.GetProperty("irrigation")[0].GetProperty("method").GetString().Should().Be("Drip",
            "his edit is otherwise stored as he sent it");
    }

    [Fact]
    public async Task A_labour_part_with_a_key_the_server_does_not_know_is_refused_whole_and_nothing_is_written()
    {
        var logId = Guid.NewGuid();
        var content = new
        {
            schema = 1,
            irrigation = new[] { new { id = "irr-1", method = "Flood" } },
            labourParts = new object[] { new { id = "la-1", parts = new object[] { new { id = "part_1", count = 5, kind = "farmOperation" } } } },
        };

        var push = await PushAsync(OwnerA, "create_daily_log", "req-r14-parts-refused", CreatePayload(logId, content));

        var result = Assert.Single(push.Value!.Results);
        output.WriteLine($"[EVIDENCE] labour part with 'kind' -> {result.Status} {result.ErrorCode}: {result.ErrorMessage}");
        result.Status.Should().Be("failed");
        result.ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload");
        result.ErrorMessage.Should().Be(
            "create_daily_log content labourParts must be a list of at most 50 entries, each an object with a string id and 1 to 20 parts, each part an object with a string id and only the optional keys count, activity and sourceText.");
        (await ScalarLongAsync("SELECT COUNT(*) FROM ssf.daily_logs WHERE \"Id\" = @id", logId)).Should().Be(0, "refused whole, never trimmed");
        (await ReadContentRowsAsync(logId)).Should().BeEmpty();
    }
}
