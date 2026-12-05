// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2; founder D-205)
//
// One record picked for several plots keeps each plot's OWN context. Proven here on a real Postgres as agrisync_app (doctrine E3 first in every
// fact), through the real host, the real push and the real pull:
//   A  each plot gets its own crop season, day, stage and verdict, only where the server knows it; the record, its quantity and its task line are
//      exactly as he said them (P7, O-2), and the phone receives the rows on the pull;
//   B  moved to one plot, the record keeps no per-plot row and the pull carries no key;
//   C  the rows cannot be written: the record is saved all the same (P1), and the next change writes them;
//   D  FORCE row security on farm_id, the two policies, SELECT / INSERT / DELETE only for the app role, and no other farm sees a row;
//   E  Down() refuses while a row, a decision time of a followed schedule, or the mark of a copied day 0 exists; with none it drops what
//      Up() added, and Up() makes it again.
// F, G and H (the record changes, a narrowed seat, a season or followed schedule changes) are in DailyLogPlotEntryRealPostgresTests.Doors.cs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Planning;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Logs;

[Trait("Category", "RequiresPostgres")]
public sealed partial class DailyLogPlotEntryRealPostgresTests(ITestOutputHelper output) : ScheduleGateLane(output)
{
    private const string Table = "ssf.daily_log_plot_entries";
    private const string MigrationBefore = "20261130071724_AddFarmerExperiments";

    private sealed record TwoPlots(Guid Followed, Guid FollowedCycle, Guid Bare, Guid BareCycle, Guid Subscription, Guid Template, DateOnly DayZero);

    /// <summary>
    /// Two grape plots of farm A: one has followed the checked university schedule since two days ago (today is its day 2; a schedule
    /// taken and left the same day would speak for no day), one follows nothing.
    /// </summary>
    private async Task<TwoPlots> SeedTwoPlotsAsync()
    {
        var zero = TodayIst().AddDays(-2);
        var template = await CheckedInstitutionAsync();
        var (followed, followedCycle) = await SeedSeasonStartingAsync("Grapes", zero);
        var (bare, bareCycle) = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-30));
        var subscription = Guid.NewGuid();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.schedule_subscriptions (id, farm_id, plot_id, crop_cycle_id, crop_key, schedule_template_id,
                                                    schedule_version_tag, adopted_at_utc, state, origin, check_state_at_adopt, slot, reference_date)
            VALUES (@id, @farm, @plot, @cycle, 'grapes', @template, 'v1', NOW() - INTERVAL '2 days', 0, 'Outside', 'Checked', 1, @zero)
            """, ("id", subscription), ("farm", FarmA), ("plot", followed), ("cycle", followedCycle), ("template", template.Id), ("zero", zero));
        return new TwoPlots(followed, followedCycle, bare, bareCycle, subscription, template.Id, zero);
    }

    private async Task<Guid> SaveSharedAsync(string requestId, TwoPlots plots)
    {
        var logId = Guid.NewGuid();
        var mix = new Dictionary<string, object?> { ["id"] = "m0", ["productName"] = "Karate", ["dose"] = 250, ["unit"] = "ml" };
        var input = new Dictionary<string, object?>
        {
            ["id"] = "e1",
            ["type"] = "pesticide",
            ["method"] = "Spray",
            ["computedWaterVolume"] = 600m,
            ["mix"] = new object[] { mix },
        };
        await PushAppliedAsync(Owner, "create_daily_log", requestId, new Dictionary<string, object?>
        {
            ["dailyLogId"] = logId,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { plots.Followed, plots.Bare },
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().ToString("yyyy-MM-dd"),
            ["manualDraft"] = new Dictionary<string, object?> { ["inputs"] = new object[] { input } },
        });
        return logId;
    }

    private async Task<Guid> AddLineAsync(string requestId, Guid log)
    {
        var line = Guid.NewGuid();
        await PushAppliedAsync(Owner, "add_log_task", requestId, new Dictionary<string, object?>
        {
            ["logTaskId"] = line,
            ["dailyLogId"] = log,
            ["activityType"] = "Paste",
            ["occurredAtUtc"] = DateTime.UtcNow,
        });
        return line;
    }

    private async Task<List<Dictionary<string, object?>>> SuperRowsAsync(string sql, params (string Name, object Value)[] args)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        var rows = new List<Dictionary<string, object?>>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            var row = new Dictionary<string, object?>();
            for (var i = 0; i < reader.FieldCount; i++) row[reader.GetName(i)] = await reader.IsDBNullAsync(i) ? null : reader.GetValue(i);
            rows.Add(row);
        }

        return rows;
    }

    private Task<List<Dictionary<string, object?>>> EntriesOfAsync(Guid log) => SuperRowsAsync("""
        SELECT farm_id, plot_id, record_date, crop_cycle_id, crop_name, day_zero_date, day_zero_source, schedule_template_id, day_of_season,
               stage_name, schedule_checks::text AS checks
        FROM ssf.daily_log_plot_entries WHERE daily_log_id = @log
        """, ("log", log));

    private async Task<JsonElement> PulledLogAsync(Guid log)
    {
        var (_, root) = await PullAsync(Owner);
        return ArrayOf(root, "dailyLogs").Single(l => l.GetProperty("id").GetGuid() == log);
    }

    [Fact]
    public async Task OneRecordOverTwoPlots_EachPlotKeepsItsOwnSeasonDayStageAndVerdict_AndNothingReportedIsCopied()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveSharedAsync("ple-a", plots);
        var line = await AddLineAsync("ple-a-line", log);

        var rows = await EntriesOfAsync(log);
        rows.Should().HaveCount(2, "one row for each plot of the record");
        var followed = rows.Single(r => (Guid)r["plot_id"]! == plots.Followed);
        followed["farm_id"].Should().Be(FarmA);
        followed["record_date"].Should().Be(TodayIst());
        followed["crop_cycle_id"].Should().Be(plots.FollowedCycle);
        followed["crop_name"].Should().Be("Grapes");
        followed["day_zero_date"].Should().Be(plots.DayZero);
        followed["day_zero_source"].Should().Be("schedule");
        followed["schedule_template_id"].Should().Be(plots.Template);
        followed["day_of_season"].Should().Be(2);
        followed["stage_name"].Should().Be("Post Pruning");
        ((string)followed["checks"]!).Should().Contain(line.ToString()).And.Contain("OnTime").And.Contain(plots.Subscription.ToString());

        var bare = rows.Single(r => (Guid)r["plot_id"]! == plots.Bare);
        bare["crop_cycle_id"].Should().Be(plots.BareCycle, "its own season, never the other plot's");
        bare["crop_name"].Should().Be("Grapes");
        bare["day_zero_date"].Should().BeNull("no schedule, no day (P4)");
        bare["day_of_season"].Should().BeNull();
        bare["stage_name"].Should().BeNull();
        bare["schedule_template_id"].Should().BeNull();
        ((string)bare["checks"]!).Should().Contain(line.ToString()).And.Contain("Unscheduled").And.NotContain(plots.Subscription.ToString());

        var record = (await SuperRowsAsync("SELECT scope, plot_id, crop_cycle_id FROM ssf.daily_logs WHERE \"Id\" = @log", ("log", log))).Single();
        record["scope"].Should().Be("MultiPlot");
        record["plot_id"].Should().BeNull("no plot is the first (O-2)");
        record["crop_cycle_id"].Should().BeNull();
        var items = await SuperRowsAsync("""
            SELECT o.plot_id, i.dose_amount, i.dose_unit, i.carrier_water_litres
            FROM ssf.application_input_items i
            JOIN ssf.farm_operations o ON o."Id" = i.operation_id
            WHERE o.source_daily_log_id = @log AND o.is_current_version
            """, ("log", log));
        var item = items.Should().ContainSingle("what he applied exists once, however many plots he picked (P7)").Subject;
        item["plot_id"].Should().BeNull();
        item["dose_amount"].Should().Be(250m);
        item["carrier_water_litres"].Should().Be(600m);
        (await SuperRowsAsync("SELECT compliance_subscription_id FROM ssf.log_tasks WHERE \"Id\" = @line", ("line", line)))
            .Single()["compliance_subscription_id"].Should().BeNull("the line belongs to no one plot, so it carries no plot's verdict");

        var sent = await PulledLogAsync(log);
        var entries = sent.GetProperty("plotEntries").EnumerateArray().ToList();
        entries.Should().HaveCount(2);
        var sentFollowed = entries.Single(e => e.GetProperty("plotId").GetGuid() == plots.Followed);
        sentFollowed.GetProperty("dayOfSeason").GetInt32().Should().Be(2);
        sentFollowed.GetProperty("stageName").GetString().Should().Be("Post Pruning");
        var check = sentFollowed.GetProperty("scheduleChecks").EnumerateArray().Single();
        check.GetProperty("taskId").GetGuid().Should().Be(line);
        check.GetProperty("outcome").GetString().Should().Be("OnTime");
        check.GetProperty("scheduleSubscriptionId").GetGuid().Should().Be(plots.Subscription);
        var sentBare = entries.Single(e => e.GetProperty("plotId").GetGuid() == plots.Bare);
        sentBare.GetProperty("dayOfSeason").ValueKind.Should().Be(JsonValueKind.Null);
        sentBare.GetProperty("stageName").ValueKind.Should().Be(JsonValueKind.Null);
        Output.WriteLine($"[EVIDENCE] plotEntries on the pull: {sent.GetProperty("plotEntries").GetRawText()}");
    }

    [Fact]
    public async Task MovedToOnePlot_TheRecordKeepsNoPerPlotRow()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        var log = await SaveSharedAsync("ple-b", plots);
        (await EntriesOfAsync(log)).Should().HaveCount(2, "else the removal proves nothing");

        await PushAppliedAsync(Owner, "move_daily_log", "ple-b-move", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["baseVersion"] = 1,
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
            ["newPlotIds"] = new[] { plots.Followed },
        });

        (await EntriesOfAsync(log)).Should().BeEmpty("a one-plot record carries its context on itself");
        (await PulledLogAsync(log)).TryGetProperty("plotEntries", out _).Should().BeFalse("a one-plot record sends no key");
    }

    [Fact]
    public async Task TheRowsCannotBeWritten_TheRecordIsSavedAllTheSame_AndTheNextChangeWritesThem()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        Guid log;
        await ExecOnSuperuserAsync("ALTER TABLE ssf.daily_log_plot_entries RENAME TO daily_log_plot_entries_hidden");
        try
        {
            log = await SaveSharedAsync("ple-c", plots);

            (await SuperRowsAsync("SELECT 1 FROM ssf.daily_logs WHERE \"Id\" = @log", ("log", log))).Should().ContainSingle("the day he saved is intact (P1)");
            (await SuperRowsAsync("SELECT 1 FROM ssf.farm_operations WHERE source_daily_log_id = @log AND is_current_version", ("log", log)))
                .Should().ContainSingle("the typed ledger row is intact");
        }
        finally
        {
            await ExecOnSuperuserAsync("ALTER TABLE ssf.daily_log_plot_entries_hidden RENAME TO daily_log_plot_entries");
        }

        (await EntriesOfAsync(log)).Should().BeEmpty("nothing was written while the table was away");
        await AddLineAsync("ple-c-line", log);
        (await EntriesOfAsync(log)).Should().HaveCount(2, "the next change of the record writes them");
    }

    [Fact]
    public async Task RowSecurityIsForced_TheAppRoleCannotEdit_AndNoOtherFarmSeesARow()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        await SaveSharedAsync("ple-d", plots);

        var flags = (await SuperRowsAsync("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'ssf.daily_log_plot_entries'::regclass")).Single();
        flags["relrowsecurity"].Should().Be(true);
        flags["relforcerowsecurity"].Should().Be(true);
        (await SuperRowsAsync("SELECT policyname FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'daily_log_plot_entries'"))
            .Select(r => (string)r["policyname"]!).Should().BeEquivalentTo("p_tenant_daily_log_plot_entries", "p_user_select_daily_log_plot_entries");

        await using (var db = new NpgsqlConnection(AppConn))
        {
            await db.OpenAsync();
            foreach (var (privilege, expected) in new[] { ("SELECT", true), ("INSERT", true), ("DELETE", true), ("UPDATE", false), ("TRUNCATE", false) })
            {
                await using var cmd = db.CreateCommand();
                cmd.CommandText = $"SELECT has_table_privilege(current_user, '{Table}', '{privilege}')";
                (await cmd.ExecuteScalarAsync()).Should().Be(expected, $"{Table} {privilege}");
            }
        }

        (await CountAsAppAsync(FarmA, null)).Should().Be(2, "under its own farm's scope the rows are there (else the proof is vacuous)");
        (await CountAsAppAsync(null, Owner)).Should().Be(2, "a member reads his farm's rows");
        (await CountAsAppAsync(FarmB, null)).Should().Be(0, "farm B's scope sees none of farm A's rows");
        (await CountAsAppAsync(null, OwnerB)).Should().Be(0, "another farm's owner reads none");
        (await CountAsAppAsync(null, null)).Should().Be(0, "no scope sees nothing");

        var forged = async () => await AsAppAsync(FarmB, null, $"""
            INSERT INTO {Table} ("Id", farm_id, daily_log_id, plot_id, record_date, derived_at_utc)
            VALUES (gen_random_uuid(), '{FarmA}', gen_random_uuid(), gen_random_uuid(), CURRENT_DATE, NOW())
            """);
        (await forged.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("42501", "a row of farm A cannot be written under farm B's scope");
    }

    [Fact]
    public async Task Down_RefusesWhileARowADecisionTimeOrACopiedDayZeroExists_AndWithNoneDropsWhatUpAdded()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var plots = await SeedTwoPlotsAsync();
        await SaveSharedAsync("ple-e", plots);

        var refused = async () => await MigrateShramSafalToAsync(MigrationBefore);
        (await refused.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should().Contain("Down refused: 2 per-plot context row(s)");
        (await SuperRowsAsync($"SELECT 1 FROM {Table}")).Should().HaveCount(2, "nothing changed");

        await ExecOnSuperuserAsync($"DELETE FROM {Table}");
        await ExecOnSuperuserAsync(
            "UPDATE ssf.schedule_subscriptions SET adoption_decided_at_utc = adopted_at_utc WHERE id = @id", ("id", plots.Subscription));
        (await refused.Should().ThrowAsync<PostgresException>()).Which.MessageText
            .Should().Contain("Down refused: 1 followed schedule(s) keep the time the farmer decided");
        (await AddedColumnsAsync()).Should().HaveCount(3, "nothing changed");

        await ExecOnSuperuserAsync("UPDATE ssf.schedule_subscriptions SET adoption_decided_at_utc = NULL");
        await ExecOnSuperuserAsync(
            "UPDATE ssf.schedule_subscriptions SET day_zero_is_statement = FALSE WHERE id = @id", ("id", plots.Subscription));
        (await refused.Should().ThrowAsync<PostgresException>()).Which.MessageText
            .Should().Contain("Down refused: 1 followed schedule(s)").And.Contain("only copied");
        (await AddedColumnsAsync()).Should().HaveCount(3, "nothing changed");

        await ExecOnSuperuserAsync("UPDATE ssf.schedule_subscriptions SET day_zero_is_statement = NULL");
        await MigrateShramSafalToAsync(MigrationBefore);
        (await SuperRowsAsync("SELECT 1 FROM pg_class WHERE relname = 'daily_log_plot_entries' AND relkind = 'r'")).Should().BeEmpty();
        (await AddedColumnsAsync()).Should().BeEmpty();
        await MigrateShramSafalToAsync(null);
        (await SuperRowsAsync("SELECT 1 FROM pg_class WHERE relname = 'daily_log_plot_entries' AND relkind = 'r' AND relforcerowsecurity"))
            .Should().ContainSingle("Up() makes the table again, forced");
        (await AddedColumnsAsync()).Should().HaveCount(3);
    }

    private Task<List<Dictionary<string, object?>>> AddedColumnsAsync() => SuperRowsAsync("""
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'ssf' AND table_name = 'schedule_subscriptions'
          AND column_name IN ('adoption_decided_at_utc', 'state_decided_at_utc', 'day_zero_is_statement')
        """);

    private async Task MigrateShramSafalToAsync(string? target)
    {
        // The options of IntegrationMigrationChain, so the same history table is read.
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

    private async Task<long> CountAsAppAsync(Guid? farm, Guid? user)
    {
        await using var db = new NpgsqlConnection(AppConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await ScheduleTaskDb.SetScopeAsync(db, farm, user);
        await using var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = $"SELECT count(*) FROM {Table}";
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    private async Task AsAppAsync(Guid? farm, Guid? user, string sql)
    {
        await using var db = new NpgsqlConnection(AppConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await ScheduleTaskDb.SetScopeAsync(db, farm, user);
        await using var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = sql;
        await cmd.ExecuteNonQueryAsync();
    }
}
