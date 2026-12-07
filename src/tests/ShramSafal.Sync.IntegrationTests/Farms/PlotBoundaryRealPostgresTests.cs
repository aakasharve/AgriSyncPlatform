// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 1; doctrine E3, E4, E8, P3, P4)
//
// A plot's measured boundary on a real Postgres as agrisync_app (E3 first), through the production push and pull. The server
// measures; one active row per plot; the plot's declared area changes only when asked; who may is who may add a plot; the pull
// sends it under the plots' own rule with the phone's whole-second cursor. Migration 20261207094705_AddPlotBoundaries.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Farms;

[Trait("Category", "RequiresPostgres")]
public sealed class PlotBoundaryRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Mutation = "set_plot_boundary";
    private const string MigrationBefore = "20261206091706_AddFarmRatePurpose";
    private const double South = 19.99;
    private const double West = 73.78;

    private static readonly Guid SecondPlot = Guid.Parse("3d030000-0000-4000-8000-0000000000a5");

    private static Dictionary<string, object?> Corner(double lat, double lng) => new() { ["lat"] = lat, ["lng"] = lng };

    private static object[] Box(double side = 0.001) =>
    [
        Corner(South, West), Corner(South, West + side), Corner(South + side, West + side), Corner(South + side, West),
    ];

    // The sphere's own area of that box, worked out here and not by the code under test.
    private static double BoxAcres(double side = 0.001) =>
        6_378_137d * 6_378_137d * (Math.Sin(Rad(South + side)) - Math.Sin(Rad(South))) * Rad(side) / 4_046.8564224d;

    private static double Rad(double degrees) => degrees * Math.PI / 180;

    private static Dictionary<string, object?> Payload(Guid? farm = null, Guid? plot = null, object? boundary = null, bool? useAsPlotArea = null)
    {
        var payload = new Dictionary<string, object?>
        {
            ["farmId"] = farm ?? FarmA,
            ["plotId"] = plot ?? PlotA,
            ["boundary"] = boundary ?? Box(),
            ["source"] = "gps_walk",
        };
        if (useAsPlotArea is { } use) payload["useAsPlotArea"] = use;
        return payload;
    }

    [Fact]
    public async Task The_server_measures_keeps_one_active_row_and_leaves_the_declared_area_alone_unless_asked()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var walked = Box();
        ((Dictionary<string, object?>)walked[0])["accuracyMeters"] = 4.5;
        ((Dictionary<string, object?>)walked[0])["capturedAtUtc"] = "2026-12-07T12:00:15+05:30";

        var first = await PushAppliedAsync(Owner, Mutation, "pb-first", Payload(boundary: walked));

        var answer = Json(first.Data);
        ((double)answer.GetProperty("areaAcres").GetDecimal()).Should().BeApproximately(BoxAcres(), 0.0002);
        answer.GetProperty("version").GetInt32().Should().Be(1);
        answer.GetProperty("source").GetString().Should().Be("gps_walk");
        (await PlotAreaAsync(PlotA)).Should().Be("1.00", "the farmer's declared area is not replaced by a measurement (P4)");
        (await AuditCountAsync("BoundaryUpdated")).Should().Be("1");
        (await AuditCountAsync("AreaSetFromBoundary")).Should().Be("0");

        var again = await PushAsync(Owner, Mutation, "pb-first", Payload(boundary: walked));
        again.Status.Should().Be("duplicate");
        JsonSerializer.Serialize(again.Data).Should().Contain("\"areaAcres\"", "a repeat answers in the shape the first answer had");
        (await RowsAsync()).Should().Be("1");

        var second = await PushAppliedAsync(Owner, Mutation, "pb-second", Payload(boundary: Box(0.002), useAsPlotArea: true));

        Json(second.Data).GetProperty("version").GetInt32().Should().Be(2);
        (await RowsAsync()).Should().Be("2", "the earlier measurement is kept");
        (await ScalarAsync("SELECT string_agg(version::text || ':' || is_active::text || ':' || (archived_at_utc IS NOT NULL)::text, ',' ORDER BY version) FROM ssf.plot_boundaries"))
            .Should().Be("1:false:true,2:true:false");
        var expected = Math.Round((decimal)BoxAcres(0.002), 2, MidpointRounding.AwayFromZero).ToString("0.00", CultureInfo.InvariantCulture);
        (await PlotAreaAsync(PlotA)).Should().Be(expected);

        var audit = JsonDocument.Parse(await ScalarAsync(
            $"SELECT payload::text FROM ssf.audit_events WHERE farm_id = '{FarmA}' AND action = 'AreaSetFromBoundary'")).RootElement;
        audit.GetProperty("oldAreaInAcres").GetDecimal().Should().Be(1.00m);
        audit.GetProperty("newAreaInAcres").GetDecimal().ToString("0.00", CultureInfo.InvariantCulture).Should().Be(expected);
        (await ScalarAsync($"SELECT count(*)::text FROM ssf.audit_events WHERE farm_id = '{FarmA}' AND action = 'BoundaryUpdated' AND payload::text LIKE '%73.78%'"))
            .Should().Be("0", "the ledger holds no positions");
        (await ScalarAsync("SELECT points_json->0->>'capturedAtUtc' FROM ssf.plot_boundaries WHERE version = 1"))
            .Should().Be("2026-12-07T06:30:15Z", "a time with an offset is kept as the same instant in UTC");
    }

    [Fact]
    public async Task Whoever_may_add_a_plot_may_measure_it_and_nobody_else()
    {
        await AssertAppRoleIsNotVacuousAsync();

        foreach (var person in new[] { Mukadam, Worker })
        {
            var refused = await PushAsync(person, Mutation, $"pb-no-{person:N}", Payload());
            refused.Status.Should().NotBe("applied");
            refused.ErrorCode.Should().Be("ShramSafal.Forbidden");
            refused.ErrorMessage.Should().Be("User is not allowed to modify this farm.");
        }

        foreach (var (person, name) in new[] { (OwnerB, "pb-stranger"), (Paused, "pb-paused") })
        {
            var stranger = await PushAsync(person, Mutation, name, Payload());
            stranger.ErrorCode.Should().Be("ShramSafal.Forbidden");
            stranger.ErrorMessage.Should().Be("User is not a member of the target farm.");
        }

        var otherFarmsPlot = await PushAsync(Owner, Mutation, "pb-other-plot", Payload(plot: PlotB));
        otherFarmsPlot.ErrorCode.Should().Be("ShramSafal.PlotNotFound");
        (await RowsAsync()).Should().Be("0");

        await PushAppliedAsync(CoOwner, Mutation, "pb-coowner", Payload());

        await SetAuthoritiesAsync(FarmA, Mukadam, FarmAuthority.EditFarmSetup);
        await PushAppliedAsync(Mukadam, Mutation, "pb-allowed", Payload());

        // ... and, exactly as for adding a plot, the same seat narrowed to chosen plots loses it: "edit farm setup" needs every
        // plot. A plot outside his is refused by the push's plot rule; his own plot by the authority.
        await AddSecondPlotAsync();
        await ChoosePlotsAsync(Mukadam, SecondPlot);
        var outside = await PushAsync(Mukadam, Mutation, "pb-outside", Payload());
        outside.Status.Should().NotBe("applied");
        outside.ErrorCode.Should().StartWith("ShramSafal.PlotScope");
        (await PushAsync(Mukadam, Mutation, "pb-inside", Payload(plot: SecondPlot))).ErrorCode.Should().Be("ShramSafal.Forbidden");
        var addPlot = await PushAsync(Mukadam, "create_plot", "pb-add-plot", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = Guid.NewGuid(),
            ["name"] = "प्लॉट A3",
            ["areaInAcres"] = 1,
        });
        addPlot.ErrorCode.Should().Be("ShramSafal.Forbidden", "the control: he may not add a plot either");
        (await RowsAsync()).Should().Be("2");
    }

    [Fact]
    public async Task A_ring_that_cannot_be_a_field_or_a_payload_the_contract_does_not_name_saves_nothing()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var box = Box();

        var rings = new (string Name, object Ring, string Code)[]
        {
            ("two", new[] { box[0], box[1] }, "ShramSafal.PlotBoundaryPoints.InvalidCommand"),
            ("zero", new[] { box[0], box[1], Corner(0, 0) }, "ShramSafal.PlotBoundaryPosition.InvalidCommand"),
            ("range", new[] { box[0], box[1], Corner(91, West) }, "ShramSafal.PlotBoundaryPosition.InvalidCommand"),
            ("bowtie", new[] { box[0], box[2], box[1], box[3] }, "ShramSafal.PlotBoundaryCrosses.InvalidCommand"),
            ("tiny", Box(0.00001), "ShramSafal.PlotBoundaryArea.InvalidCommand"),
            ("huge", Box(0.1), "ShramSafal.PlotBoundaryArea.InvalidCommand"),
        };
        foreach (var (name, ring, code) in rings)
        {
            var refused = await PushAsync(Owner, Mutation, $"pb-{name}", Payload(boundary: ring, useAsPlotArea: true));
            refused.ErrorCode.Should().Be(code, name);
        }

        var area = Payload();
        area["areaAcres"] = 12.5;
        var halfCorner = Payload(boundary: new object[] { box[0], box[1], new Dictionary<string, object?> { ["lat"] = South } });
        var extraCornerKey = Payload(boundary: new object[] { box[0], box[1], new Dictionary<string, object?> { ["lat"] = South, ["lng"] = West, ["altitude"] = 3 } });
        var nullCorner = Payload(boundary: new object?[] { box[0], box[1], null });
        var noSource = Payload();
        noSource.Remove("source");
        foreach (var (name, payload) in new[] { ("area", area), ("half", halfCorner), ("extra", extraCornerKey), ("null", nullCorner), ("nosource", noSource) })
        {
            (await PushAsync(Owner, Mutation, $"pb-shape-{name}", payload)).ErrorCode.Should().Be("ShramSafal.SyncInvalidPayload", name);
        }

        var guessed = Payload();
        guessed["source"] = "guessed";
        (await PushAsync(Owner, Mutation, "pb-source", guessed)).ErrorCode.Should().Be("ShramSafal.InvalidCommand");

        (await RowsAsync()).Should().Be("0");
        (await PlotAreaAsync(PlotA)).Should().Be("1.00");
        (await AuditCountAsync("BoundaryUpdated")).Should().Be("0");
    }

    [Fact]
    public async Task The_pull_sends_only_the_active_row_under_the_plots_own_rule_with_the_phones_cursor()
    {
        await AssertAppRoleIsNotVacuousAsync();
        ArrayOf((await PullAsync(Owner)).Root, "plotBoundaries").Should().BeEmpty();
        (await PullAsync(Owner)).Root.GetProperty("plotBoundaries").ValueKind.Should().Be(JsonValueKind.Array);

        var before = DateTime.UtcNow.AddSeconds(-1);
        await PushAppliedAsync(Owner, Mutation, "pb-pull-1", Payload());

        var (_, root) = await PullAsync(Owner, since: before);
        var row = ArrayOf(root, "plotBoundaries").Should().ContainSingle().Subject;
        row.EnumerateObject().Select(p => p.Name).Should().Equal(
            "id", "farmId", "plotId", "boundary", "areaAcres", "centreLat", "centreLng", "source", "version", "createdByUserId", "createdAtUtc");
        row.GetProperty("boundary").GetArrayLength().Should().Be(4);
        row.GetProperty("boundary")[0].EnumerateObject().Select(p => p.Name).Should().Equal("lat", "lng", "accuracyMeters", "capturedAtUtc");
        row.GetProperty("boundary")[0].GetProperty("accuracyMeters").ValueKind.Should().Be(JsonValueKind.Null);
        row.GetProperty("farmId").GetGuid().Should().Be(FarmA);
        row.GetProperty("plotId").GetGuid().Should().Be(PlotA);
        row.GetProperty("createdByUserId").GetGuid().Should().Be(Owner);
        row.GetProperty("centreLat").GetDouble().Should().BeApproximately(South + 0.0005, 1e-6);

        var savedAt = row.GetProperty("createdAtUtc").GetDateTime().ToUniversalTime();
        root.GetProperty("nextCursorUtc").GetDateTime().ToUniversalTime().Should().BeOnOrAfter(savedAt, "the cursor passes what it sent");
        ArrayOf((await PullAsync(Owner, since: savedAt)).Root, "plotBoundaries")
            .Should().ContainSingle("a phone rounds its cursor down to the second, so the row is not lost");
        ArrayOf((await PullAsync(Owner, since: savedAt.AddSeconds(1))).Root, "plotBoundaries").Should().BeEmpty("nothing newer");

        await PushAppliedAsync(Owner, Mutation, "pb-pull-2", Payload(boundary: Box(0.002)));
        var latest = ArrayOf((await PullAsync(Owner, since: before)).Root, "plotBoundaries").Should().ContainSingle().Subject;
        latest.GetProperty("version").GetInt32().Should().Be(2, "an archived row is never sent");

        foreach (var reader in new[] { CoOwner, Mukadam, Worker })
        {
            ArrayOf((await PullAsync(reader)).Root, "plotBoundaries").Should().ContainSingle($"{reader} receives the farm's plot, so its edge");
        }

        ArrayOf((await PullAsync(OwnerB)).Root, "plotBoundaries").Should().BeEmpty("another farm");
        ArrayOf((await PullAsync(Paused)).Root, "plotBoundaries").Should().BeEmpty("a paused seat reads nothing");

        await AddSecondPlotAsync();
        await ChoosePlotsAsync(Mukadam, SecondPlot);
        ArrayOf((await PullAsync(Mukadam)).Root, "plotBoundaries").Should().BeEmpty("a plot outside his chosen plots");
    }

    [Fact]
    public async Task The_database_itself_keeps_another_farm_out_and_never_deletes_a_measurement()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, Mutation, "pb-rls", Payload());

        (await AsAppRoleAsync(null, null, "SELECT count(*)::text FROM ssf.plot_boundaries")).Should().Be("0", "no scope, no rows");
        (await AsAppRoleAsync("agrisync.user_id", Worker, "SELECT count(*)::text FROM ssf.plot_boundaries")).Should().Be("1");
        (await AsAppRoleAsync("agrisync.user_id", OwnerB, "SELECT count(*)::text FROM ssf.plot_boundaries")).Should().Be("0");
        (await AsAppRoleAsync("agrisync.farm_id", FarmB, "SELECT count(*)::text FROM ssf.plot_boundaries")).Should().Be("0");

        var delete = async () => await AsAppRoleAsync("agrisync.farm_id", FarmA, "DELETE FROM ssf.plot_boundaries RETURNING id::text");
        (await delete.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege);

        string Insert(Guid farm, Guid plot) => $"""
            INSERT INTO ssf.plot_boundaries (id, farm_id, owner_account_id, plot_id, points_json, area_acres, centre_lat, centre_lng,
                source, version, is_active, created_by_user_id, created_at_utc)
            VALUES (gen_random_uuid(), '{farm}', '{AccountB}', '{plot}', '[]', 1, 1, 1, 'GpsWalk', 9, FALSE, '{OwnerB}', NOW())
            RETURNING id::text
            """;
        var foreignPlot = async () => await AsAppRoleAsync("agrisync.farm_id", FarmB, Insert(FarmB, PlotA));
        (await foreignPlot.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should().Be("a plot boundary names a plot of its own farm");
        var foreignFarm = async () => await AsAppRoleAsync("agrisync.farm_id", FarmB, Insert(FarmA, PlotA));
        (await foreignFarm.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege);

        var secondActive = async () => await ExecOnSuperuserAsync(
            "INSERT INTO ssf.plot_boundaries SELECT gen_random_uuid(), farm_id, owner_account_id, plot_id, points_json, area_acres, centre_lat, centre_lng, source, version + 1, TRUE, created_by_user_id, created_at_utc, NULL FROM ssf.plot_boundaries");
        (await secondActive.Should().ThrowAsync<PostgresException>()).Which.ConstraintName.Should().Be("ux_plot_boundaries_active_plot_id");
        (await RowsAsync()).Should().Be("1");
    }

    [Fact]
    public async Task Down_refuses_while_a_measurement_exists_and_otherwise_removes_exactly_the_table()
    {
        await AssertAppRoleIsNotVacuousAsync();

        await MigrateShramSafalToAsync(MigrationBefore);
        (await TableAsync()).Should().Be("0");
        await MigrateShramSafalToAsync(null);
        (await TableAsync()).Should().Be("1");

        await PushAppliedAsync(Owner, Mutation, "pb-down", Payload());
        var down = async () => await MigrateShramSafalToAsync(MigrationBefore);

        (await down.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should()
            .StartWith("Down refused: 1 plot boundary row(s) exist").And.EndWith("Nothing changed.");
        (await RowsAsync()).Should().Be("1");
    }

    private static JsonElement Json(object? data) =>
        JsonSerializer.SerializeToElement(data, new JsonSerializerOptions(JsonSerializerDefaults.Web));

    private async Task AddSecondPlotAsync() =>
        await PushAppliedAsync(Owner, "create_plot", "pb-second-plot", new Dictionary<string, object?>
        {
            ["farmId"] = FarmA,
            ["plotId"] = SecondPlot,
            ["name"] = "प्लॉट A2",
            ["areaInAcres"] = 1,
        });

    private async Task ChoosePlotsAsync(Guid person, params Guid[] plots)
    {
        using var response = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{person}/plot-scope", Owner,
            new { plotScope = "ChosenPlots", plotIds = plots });
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
    }

    private async Task<string> AsAppRoleAsync(string? setting, Guid? value, string sql)
    {
        await using var db = new NpgsqlConnection(AppConn);
        await db.OpenAsync();
        await using var transaction = await db.BeginTransactionAsync();
        if (setting is not null)
        {
            await using var scope = new NpgsqlCommand("SELECT set_config(@name, @value, TRUE)", db, transaction);
            scope.Parameters.AddWithValue("name", setting);
            scope.Parameters.AddWithValue("value", value!.Value.ToString());
            await scope.ExecuteNonQueryAsync();
        }

        await using var cmd = new NpgsqlCommand(sql, db, transaction);
        var result = Convert.ToString(await cmd.ExecuteScalarAsync(), CultureInfo.InvariantCulture) ?? string.Empty;
        await transaction.RollbackAsync();
        return result;
    }

    private Task<string> RowsAsync() => ScalarAsync("SELECT count(*)::text FROM ssf.plot_boundaries");

    private Task<string> PlotAreaAsync(Guid plot) => ScalarAsync($"SELECT area_in_acres::text FROM ssf.plots WHERE \"Id\" = '{plot}'");

    private Task<string> AuditCountAsync(string action) =>
        ScalarAsync($"SELECT count(*)::text FROM ssf.audit_events WHERE farm_id = '{FarmA}' AND action = '{action}'");

    private Task<string> TableAsync() => ScalarAsync(
        "SELECT count(*)::text FROM information_schema.tables WHERE table_schema = 'ssf' AND table_name = 'plot_boundaries'");

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync(), CultureInfo.InvariantCulture) ?? string.Empty;
    }

    // The harness's migration chain keeps EF's default history table, so this does too.
    private async Task MigrateShramSafalToAsync(string? target)
    {
        await using var db = new ShramSafalDbContext(
            new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(SuperuserConn).Options);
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
