// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Migrations;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The team's monthly pilot costs, <c>ssf.pilot_monthly_costs</c>, and the plots tile 12 counts acres from, on a scratch database
/// as the application role (doctrine E3: every test opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is
/// proved: the app role reads and adds costs but can never change, remove or empty a row; the database refuses a cost below zero,
/// an unknown kind, a month that is not a first day, a row replacing itself and a second correction of the same row; the production
/// store and handler add a correction as a new row and the old row stays; <c>Down()</c> refuses while a row exists; the plots
/// read gives each farm only its own plots, under that farm's own scope. Made-up GUIDs, rupees and dates only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotMonthlyCostsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly Guid FarmA = Id("fa01");
    private static readonly Guid FarmB = Id("fb01");
    private static readonly Guid OwnerA = Id("0a01");
    private static readonly Guid OwnerB = Id("0b01");
    private static readonly Guid AccountA = Id("ac0a");
    private static readonly Guid AccountB = Id("ac0b");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);

    protected override string ScratchPrefix => "ssf_t13_costs";

    protected override async Task SeedAsync(NpgsqlConnection superuser)
    {
        await SeedFarmAsync(superuser, FarmA, "Example: Farm A", OwnerA, AccountA, Now.AddDays(-30));
        await SeedFarmAsync(superuser, FarmB, "Example: Farm B", OwnerB, AccountB, Now.AddDays(-30));
        await SeedPlotAtAsync(superuser, Id("9a01"), FarmA, 2.5m, Now.AddDays(-20));
        await SeedPlotAtAsync(superuser, Id("9a02"), FarmA, 0m, Now.AddDays(-20));
        await SeedPlotAtAsync(superuser, Id("9a03"), FarmA, 4m, Now.AddDays(1)); // made after the counting instant
        await SeedPlotAtAsync(superuser, Id("9b01"), FarmB, 7m, Now.AddDays(-20));
    }

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("c001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await ExecAsync(app, """
            INSERT INTO ssf.pilot_monthly_costs (id, month, kind, rupees, one_off_research, note, entered_by_user_id, entered_at_utc)
            VALUES (@id, DATE '2026-12-01', 'technology', 4200, false, 'Example: phone data packs.', @staff, @now);
            """,
            ("id", id), ("staff", Staff), ("now", Now));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_monthly_costs WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_monthly_costs SET rupees = 1 WHERE id = @id",
                     "UPDATE ssf.pilot_monthly_costs SET note = NULL WHERE id = @id",
                     "DELETE FROM ssf.pilot_monthly_costs WHERE id = @id",
                     "TRUNCATE ssf.pilot_monthly_costs",
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, sql, ("id", id)));
            refused.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege, sql);
        }

        foreach (var (privilege, held) in new[]
                 {
                     ("SELECT", true), ("INSERT", true), ("UPDATE", false), ("DELETE", false), ("TRUNCATE", false),
                     ("REFERENCES", false), ("TRIGGER", false),
                 })
        {
            (await ScalarAsSuperuserAsync(
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_monthly_costs', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_monthly_costs WHERE id = @id AND rupees = 4200 AND note = 'Example: phone data packs.'",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");
        (await ScalarAsSuperuserAsync(
                "SELECT CASE WHEN c.relrowsecurity THEN 1 ELSE 0 END FROM pg_class c WHERE c.oid = 'ssf.pilot_monthly_costs'::regclass"))
            .Should().Be(0, "a staff record with no farm in it: no row-level security (RlsExemptionAllowlistTests)");

        // Down() refuses while a row exists, and changes nothing.
        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotMonthlyCosts.DownGuardSql));
        down.MessageText.Should().Contain("ssf.pilot_monthly_costs still holds rows");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_monthly_costs")).Should().Be(1);
    }

    [SkippableFact]
    public async Task The_database_refuses_below_zero_an_unknown_kind_a_mid_month_day_itself_and_a_second_correction()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        const string Insert = """
            INSERT INTO ssf.pilot_monthly_costs (id, month, kind, rupees, one_off_research, entered_by_user_id, entered_at_utc, replaces_cost_id)
            VALUES (@id, @month, @kind, @rupees, false, @staff, NOW(), @replaces);
            """;
        var december = new DateOnly(2026, 12, 1);
        var first = Id("c101");
        await ExecAsync(app, Insert, ("id", first), ("month", december), ("kind", "team_time"), ("rupees", 5000L), ("staff", Staff), ("replaces", null));

        async Task<string> Refused(Guid id, DateOnly month, string kind, long rupees, Guid? replaces)
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, Insert, ("id", id), ("month", month), ("kind", kind),
                ("rupees", rupees), ("staff", Staff), ("replaces", replaces)));
            return ex.ConstraintName ?? ex.SqlState;
        }

        (await Refused(Id("c102"), december, "team_time", -1, null)).Should().Be("ck_pilot_monthly_costs_rupees");
        (await Refused(Id("c103"), december, "rent", 10, null)).Should().Be("ck_pilot_monthly_costs_kind");
        (await Refused(Id("c104"), new DateOnly(2026, 12, 14), "team_time", 10, null)).Should().Be("ck_pilot_monthly_costs_month");
        (await Refused(Id("c105"), december, "team_time", 10, Id("c105"))).Should().Be("ck_pilot_monthly_costs_not_self");
        await ExecAsync(app, Insert, ("id", Id("c106")), ("month", december), ("kind", "team_time"), ("rupees", 6000L), ("staff", Staff),
            ("replaces", first));
        (await Refused(Id("c107"), december, "team_time", 7000, first)).Should().Be("ux_pilot_monthly_costs_replaces", "one correction per row");
        (await Refused(Id("c108"), december, "team_time", 7000, Id("cfff"))).Should().Be("fk_pilot_monthly_costs_replaces");
    }

    [SkippableFact]
    public async Task A_correction_through_the_handler_keeps_the_old_row()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        await using (var scope = AdminScope(provider))
        {
            var store = scope.ServiceProvider.GetRequiredService<IPilotMonthlyCostStore>();
            var handler = new AddPilotMonthlyCostHandler(store, new FixedClock());

            var first = await handler.HandleAsync(new AddPilotMonthlyCostCommand(
                Staff, new DateOnly(2026, 12, 9), "visits_and_travel", 1800, false, "Example: bus fares for two visits.", null));
            first.IsSuccess.Should().BeTrue(first.IsSuccess ? "" : first.Error.Code);
            first.Value!.Month.Should().Be(new DateOnly(2026, 12, 1), "kept as the month's first day");

            var correction = await handler.HandleAsync(new AddPilotMonthlyCostCommand(
                Staff, new DateOnly(2026, 12, 1), "visits_and_travel", 2400, false, "Example: three visits, not two.", first.Value.CostId));
            correction.IsSuccess.Should().BeTrue(correction.IsSuccess ? "" : correction.Error.Code);

            (await handler.HandleAsync(new AddPilotMonthlyCostCommand(
                    Staff, new DateOnly(2026, 12, 1), "visits_and_travel", 9999, false, null, first.Value.CostId)))
                .Error.Code.Should().Be(AddPilotMonthlyCostHandler.CostAlreadyCorrected);

            var rows = await store.ListAsync(default);
            rows.Should().HaveCount(2, "a correction is a new row; nothing is changed");
            rows.Single(r => r.Id == first.Value.CostId).Rupees.Should().Be(1800, "the old row stays as it was");
            PilotMonthlyCost.Current(rows, Now.AddMinutes(1)).Should().ContainSingle().Which.Rupees.Should().Be(2400);
        }

        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore, "a cost names no farm: nothing is read across farms");
    }

    [SkippableFact]
    public async Task The_plots_read_gives_each_farm_only_its_own_plots_under_its_own_scope()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var farmA = new PilotFarm(FarmA, OwnerA, AccountA, new DateOnly(2026, 12, 1));
        var farmB = new PilotFarm(FarmB, OwnerB, AccountB, new DateOnly(2026, 12, 1));
        var noAccount = new PilotFarm(Id("fc01"), Id("0c01"), Guid.Empty, new DateOnly(2026, 12, 1));
        var missing = new PilotFarm(Id("fd01"), Id("0d01"), Id("ac0d"), new DateOnly(2026, 12, 1));
        await using (var scope = AdminScope(provider))
        {
            var reader = scope.ServiceProvider.GetRequiredService<IPilotPlotsReader>();
            var rows = await reader.ReadAsync([farmA, farmB, noAccount, missing], Now);

            rows.Plots.Where(p => p.FarmId == FarmA).Select(p => (p.PlotId, p.AreaInAcres)).Should().BeEquivalentTo(
                new[] { (Id("9a01"), 2.5m), (Id("9a02"), 0m) }, "A's plots made before the counting instant, area as stored");
            rows.Plots.Where(p => p.FarmId == FarmB).Select(p => p.PlotId).Should().Equal(Id("9b01"));
            rows.Plots.Should().HaveCount(3, "no farm's plot is given as another farm's");
            rows.FarmsNotReadable.Should().BeEquivalentTo(new[] { noAccount.FarmId, missing.FarmId }, "never read as a farm with no plots");
        }

        // As the app role under farm B's scope, farm A's plots are not there at all (ssf.plots is FORCE RLS on its own farm_id).
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await using var tx = await app.BeginTransactionAsync();
        await using (var set = new NpgsqlCommand("SELECT set_config('agrisync.farm_id', @farm, true);", app, tx))
        {
            set.Parameters.AddWithValue("farm", FarmB.ToString("D"));
            await set.ExecuteNonQueryAsync();
        }

        async Task<long> PlotsOf(Guid farm)
        {
            await using var count = new NpgsqlCommand("SELECT count(*) FROM ssf.plots WHERE farm_id = @farm;", app, tx);
            count.Parameters.AddWithValue("farm", farm);
            return (long)(await count.ExecuteScalarAsync())!;
        }

        (await PlotsOf(FarmA)).Should().Be(0, "farm A's plots are not visible under farm B's scope");
        (await PlotsOf(FarmB)).Should().Be(1);
    }

    private static Task SeedPlotAtAsync(NpgsqlConnection db, Guid plotId, Guid farmId, decimal acres, DateTime createdAtUtc) =>
        ExecAsync(db, """
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@id, @farm, 'Example: plot', @acres, @created, @created);
            """,
            ("id", plotId), ("farm", farmId), ("acres", acres), ("created", createdAtUtc));

    private static async Task<long> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    /// <summary>A made-up id of this class (never the harness's <c>G</c> range).</summary>
    private static Guid Id(string tail) => Guid.Parse($"7e13a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
