// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G21; founder D-20; doctrine E3, E4, E5, E8, P10)
//
// A lab test's "sample sent" step on a real Postgres as agrisync_app (E3 first), through the real host. The step keeps
// who recorded it and when, only after "sample taken", only once; a refused call writes nothing; an older test gets no
// step it never had; a late (Overdue) test can still have its sample taken. Migration 20261206010521_AddTestSampleSent
// adds two nullable columns: Down() drops only those and refuses while any test has the step recorded.
using System;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Tenancy;

[Trait("Category", "RequiresPostgres")]
public sealed class TestSampleSentRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string MigrationBefore = "20261206005239_AddAuditEventsFarmActionIndex";

    [Fact]
    public async Task A_sample_is_recorded_sent_once_with_who_and_when_and_the_report_still_follows()
    {
        await AssertAppRoleIsNotVacuousAsync();

        var early = await PostAsync(Owner, Route("send"));
        early.Status.Should().Be(HttpStatusCode.BadRequest, early.Body);
        Json(early.Body).GetProperty("error").GetString().Should().Be("ShramSafal.TestInvalidState", "a sample nobody recorded as taken cannot be sent");
        (await RowAsync()).Should().Be("0|-|-");

        var taken = await PostAsync(Owner, Route("collect"));
        taken.Status.Should().Be(HttpStatusCode.OK, taken.Body);
        Json(taken.Body).TryGetProperty("sentAtUtc", out _).Should().BeFalse("a taken sample has no sent step until somebody records it");
        var takenAt = await ScalarAsync($"SELECT collected_at_utc::text FROM ssf.test_instances WHERE id = '{TestRecord}'");

        var sent = await PostAsync(Owner, Route("send"));
        sent.Status.Should().Be(HttpStatusCode.OK, sent.Body);
        Json(sent.Body).GetProperty("status").GetString().Should().Be("Collected");
        Json(sent.Body).GetProperty("sentByUserId").GetGuid().Should().Be(Owner);
        Json(sent.Body).GetProperty("sentAtUtc").GetDateTime().Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(5));
        var recorded = await RowAsync();
        recorded.Should().StartWith($"1|{Owner}|").And.NotEndWith("|-");
        (await ScalarAsync($"SELECT collected_at_utc::text FROM ssf.test_instances WHERE id = '{TestRecord}'")).Should().Be(takenAt, "the earlier step keeps its own time");
        (await AuditCountAsync()).Should().Be("1");

        var again = await PostAsync(Owner, Route("send"));
        again.Status.Should().Be(HttpStatusCode.BadRequest, again.Body);
        Json(again.Body).GetProperty("error").GetString().Should().Be("ShramSafal.TestInvalidState");
        (await RowAsync()).Should().Be(recorded, "the first who and when are kept");
        (await AuditCountAsync()).Should().Be("1");

        using (var read = await SendAsync(HttpMethod.Get, $"/shramsafal/test-instances/{TestRecord}", Owner))
        {
            var body = await read.Content.ReadAsStringAsync();
            read.StatusCode.Should().Be(HttpStatusCode.OK, body);
            Json(body).GetProperty("sentByUserId").GetGuid().Should().Be(Owner);
        }

        var reported = await PostAsync(Owner, Route("report"), new
        {
            results = new[] { new { parameterCode = "pH", parameterValue = "6.4", unit = "" } },
            attachmentIds = new[] { FarmPhoto },
            clientCommandId = "g21-report",
        });
        reported.Status.Should().Be(HttpStatusCode.OK, reported.Body);
        (await RowAsync()).Should().Be("2" + recorded[1..], "the report keeps the sent step as it was recorded");
    }

    [Fact]
    public async Task A_worker_without_the_lab_records_authority_cannot_record_it()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await PostAsync(Owner, Route("collect"))).Status.Should().Be(HttpStatusCode.OK);

        var refused = await PostAsync(Worker, Route("send"));

        refused.Status.Should().Be(HttpStatusCode.Forbidden, refused.Body);
        (await RowAsync()).Should().Be("1|-|-");
        (await AuditCountAsync()).Should().Be("0");
    }

    [Fact]
    public async Task A_late_test_can_still_have_its_sample_taken_and_sent()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecOnSuperuserAsync("UPDATE ssf.test_instances SET status = 3 WHERE id = @id", ("id", TestRecord));

        var taken = await PostAsync(Owner, Route("collect"));
        taken.Status.Should().Be(HttpStatusCode.OK, taken.Body);
        Json(taken.Body).GetProperty("status").GetString().Should().Be("Collected");
        Json(taken.Body).GetProperty("plannedDueDate").GetString().Should().Be("2026-10-01", "the planned day is not rewritten");

        (await PostAsync(Owner, Route("send"))).Status.Should().Be(HttpStatusCode.OK);
        (await RowAsync()).Should().StartWith($"1|{Owner}|");
    }

    [Fact]
    public async Task Down_drops_only_the_two_columns_and_refuses_while_a_sample_is_recorded_sent()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var rows = await FingerprintAsync();
        var policies = await PoliciesAsync();

        await MigrateShramSafalToAsync(MigrationBefore);

        (await SentColumnsAsync()).Should().Be("0");
        (await FingerprintAsync()).Should().Be(rows, "no row is written, rewritten or removed (E5)");
        (await PoliciesAsync()).Should().Be(policies);

        await MigrateShramSafalToAsync(null);

        (await SentColumnsAsync()).Should().Be("2");
        (await RowAsync()).Should().Be("0|-|-", "an older test gets no step it never had");

        (await PostAsync(Owner, Route("collect"))).Status.Should().Be(HttpStatusCode.OK);
        (await PostAsync(Owner, Route("send"))).Status.Should().Be(HttpStatusCode.OK);
        var recorded = await RowAsync();

        var down = async () => await MigrateShramSafalToAsync(MigrationBefore);

        (await down.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should()
            .StartWith("Down refused: 1 test(s) have sample sent recorded").And.EndWith("Nothing changed.");
        (await SentColumnsAsync()).Should().Be("2");
        (await RowAsync()).Should().Be(recorded);

        await MigrateShramSafalToAsync(null);
    }

    private static string Route(string step) => $"/shramsafal/test-instances/{TestRecord}/{step}";

    private static JsonElement Json(string body) => JsonDocument.Parse(body).RootElement.Clone();

    private async Task<(HttpStatusCode Status, string Body)> PostAsync(Guid user, string url, object? body = null)
    {
        using var response = await SendAsync(HttpMethod.Post, url, user, body);
        var text = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"[G21] {user} POST {url} -> {(int)response.StatusCode} {text}");
        return (response.StatusCode, text);
    }

    /// <summary>status|who sent|when sent, a dash where nothing is recorded.</summary>
    private Task<string> RowAsync() => ScalarAsync(
        $"SELECT status::text || '|' || coalesce(sent_by_user_id::text, '-') || '|' || coalesce(sent_at_utc::text, '-') FROM ssf.test_instances WHERE id = '{TestRecord}'");

    private Task<string> AuditCountAsync() => ScalarAsync(
        $"SELECT count(*)::text FROM ssf.audit_events WHERE action = 'test.sample_sent' AND entity_id = '{TestRecord}' AND farm_id = '{FarmA}'");

    private Task<string> SentColumnsAsync() => ScalarAsync(
        "SELECT count(*)::text FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'test_instances' AND column_name IN ('sent_by_user_id', 'sent_at_utc')");

    private Task<string> PoliciesAsync() => ScalarAsync(
        "SELECT count(*)::text FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'test_instances'");

    private Task<string> FingerprintAsync() => ScalarAsync(
        "SELECT count(*)::text || ':' || md5(coalesce(string_agg(id::text || status::text || planned_due_date::text || modified_at_utc::text, ',' ORDER BY id), '')) FROM ssf.test_instances");

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? string.Empty;
    }

    private async Task MigrateShramSafalToAsync(string? target)
    {
        await using var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(SuperuserConn).Options);
        if (target is null)
        {
            await db.Database.MigrateAsync();
        }
        else
        {
            await db.Database.GetService<IMigrator>().MigrateAsync(target);
        }
    }
}
