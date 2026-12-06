// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G10; founder D-205; doctrine P7, E4)
//
// An old dispute on ONE record over two plots, on a real Postgres as agrisync_app under forced row security (doctrine E3 first):
// the compliance door raises one warning on each plot, a second evaluation raises none, and nothing in the schema had to change.
using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Planning;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Compliance;

[Trait("Category", "RequiresPostgres")]
public sealed class SharedRecordWarningRealPostgresTests(ITestOutputHelper output) : ScheduleGateLane(output)
{
    [Fact]
    public async Task AnOldDisputeOnARecordOverTwoPlots_IsRaisedOnEachPlotOnce()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var first = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-30));
        var second = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-30));
        var log = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", "shared-warning-1", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { first.Plot, second.Plot },
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().AddDays(-5).ToString("yyyy-MM-dd"),
            ["content"] = new Dictionary<string, object?>
            {
                ["schema"] = 1,
                ["capturedAtUtc"] = DateTime.UtcNow.ToString("o"),
                ["fullTranscript"] = "दोन्ही प्लॉटवर फवारणी केली",
                ["cropActivities"] = new object[]
                {
                    new Dictionary<string, object?>
                    {
                        ["id"] = "a1", ["title"] = "फवारणी", ["workTypes"] = new[] { "फवारणी" }, ["status"] = "completed",
                    },
                },
            },
        });
        // The owner's own record is approved by him the moment it is saved, so a dispute dated in the past would lie UNDER that
        // approval. The probe replaces the saved verdicts with one dispute that has stood for four days.
        await ExecOnSuperuserAsync("""
            DELETE FROM ssf.verification_events WHERE daily_log_id = @log;
            INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
            VALUES (gen_random_uuid(), @log, 'Disputed', 'shared-warning probe', @by, NOW() - INTERVAL '4 days');
            """, ("log", log), ("by", Owner));

        await EvaluateAsync();
        await EvaluateAsync();

        var rows = await DisputeSignalsAsync(log);
        rows.Should().BeEquivalentTo(new[] { (first.Plot, (Guid?)first.Cycle), (second.Plot, (Guid?)second.Cycle) });
    }

    // Register G60 (D-204): the same old dispute on a record whose plot is NOT decided is one warning for the farm, on no
    // plot, written and refreshed as agrisync_app without any schema change.
    [Fact]
    public async Task AnOldDisputeOnARecordWaitingForItsPlot_IsOneWarningForTheFarm()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var first = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-30));
        var second = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-30));
        var log = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", "waiting-warning-1", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { first.Plot, second.Plot },
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().AddDays(-5).ToString("yyyy-MM-dd"),
            ["content"] = new Dictionary<string, object?>
            {
                ["schema"] = 1,
                ["capturedAtUtc"] = DateTime.UtcNow.ToString("o"),
                ["cropActivities"] = new object[]
                {
                    new Dictionary<string, object?>
                    {
                        ["id"] = "a1", ["title"] = "फवारणी", ["placeKind"] = "unclear",
                        ["placeAnchor"] = new[] { first.Plot, second.Plot },
                    },
                },
            },
        });
        await ExecOnSuperuserAsync("""
            DELETE FROM ssf.verification_events WHERE daily_log_id = @log;
            INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
            VALUES (gen_random_uuid(), @log, 'Disputed', 'waiting-warning probe', @by, NOW() - INTERVAL '4 days');
            """, ("log", log), ("by", Owner));

        await EvaluateAsync();
        await EvaluateAsync();

        (await DisputeSignalsAsync(log)).Should().BeEquivalentTo(new[] { (Guid.Empty, (Guid?)null) });
    }

    private async Task EvaluateAsync()
    {
        using var response = await SendAsync(HttpMethod.Post, $"/shramsafal/compliance/evaluate/{FarmA}", Owner);
        response.IsSuccessStatusCode.Should().BeTrue("the evaluation is accepted: {0}", await response.Content.ReadAsStringAsync());
    }

    private async Task<List<(Guid Plot, Guid? Cycle)>> DisputeSignalsAsync(Guid log)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            SELECT plot_id, crop_cycle_id FROM ssf.compliance_signals
            WHERE farm_id = @farm AND rule_code = 'compliance.dispute.age-days>=3' AND payload_json::text LIKE '%' || @log || '%'
            """;
        cmd.Parameters.AddWithValue("farm", FarmA);
        cmd.Parameters.AddWithValue("log", log.ToString());
        await using var reader = await cmd.ExecuteReaderAsync();
        var rows = new List<(Guid, Guid?)>();
        while (await reader.ReadAsync())
        {
            rows.Add((reader.GetGuid(0), reader.IsDBNull(1) ? null : reader.GetGuid(1)));
        }

        return rows;
    }
}
