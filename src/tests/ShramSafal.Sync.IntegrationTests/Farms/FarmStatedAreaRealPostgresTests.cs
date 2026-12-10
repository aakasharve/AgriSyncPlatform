// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A3 - the farm's stated acres)
//
// PUT / GET /shramsafal/farms/{farmId}/stated-area over HTTP on real Postgres as agrisync_app (E3 first): the owners of a farm state and read its
// acres; a worker, a mukadam and a stranger are refused; one owner never reaches another owner's farm, in BOTH directions (E4); the row security of
// ssf.farms stops a scope of one farm from writing the other's column; no existing response carries the new field; the migration's Down() refuses
// while any farm states an area.
using System;
using System.Linq;
using System.Net;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Identity;
using ShramSafal.Sync.IntegrationTests.Labour;
using ShramSafal.Sync.IntegrationTests.TrialSafety;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Farms;

[Trait("Category", "RequiresPostgres")]
public sealed class FarmStatedAreaRealPostgresTests(TrialSafetyDatabase db) : IClassFixture<TrialSafetyDatabase>, IAsyncLifetime
{
    private IdentityTestHost _host = default!;
    // One counter for the whole class: a phone is used by exactly one test (a sign-in leaves a pending OTP row behind, and one pending OTP per phone is unique).
    private static int _n;

    public async Task InitializeAsync() => _host = await IdentityTestHost.StartAsync(db);

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private sealed record Setup(
        Guid FarmA, Guid FarmB, string Primary, string Secondary, string Mukadam, string Worker, string Stranger, string OtherPrimary,
        Guid PrimaryId, Guid OtherPrimaryId);

    /// <summary>Farm A: a primary owner, a secondary owner, a mukadam, a worker. Farm B: its own primary owner. And a stranger with no farm.</summary>
    private async Task<Setup> ArrangeAsync()
    {
        var p = 10_000 + Interlocked.Increment(ref _n);
        var (primaryId, primary) = await _host.SignUpAsync($"93{p:000000}01", "owner-a");
        var (secondaryId, secondary) = await _host.SignUpAsync($"93{p:000000}02", "coowner-a");
        var (mukadamId, mukadam) = await _host.SignUpAsync($"93{p:000000}03", "mukadam-a");
        var (workerId, worker) = await _host.SignUpAsync($"93{p:000000}04", "worker-a");
        var (_, stranger) = await _host.SignUpAsync($"93{p:000000}05", "stranger");
        var (otherId, other) = await _host.SignUpAsync($"93{p:000000}06", "owner-b");

        var accountA = Guid.NewGuid();
        var accountB = Guid.NewGuid();
        var farmA = Guid.NewGuid();
        var farmB = Guid.NewGuid();
        await db.SeedAccountAsync(accountA, primaryId);
        await db.SeedFarmAsync(farmA, primaryId, accountA, "SA" + p.ToString("00000"));
        await db.SeedSeatAsync(farmA, accountA, secondaryId, "SecondaryOwner");
        await db.SeedSeatAsync(farmA, accountA, mukadamId, "Mukadam");
        await db.SeedSeatAsync(farmA, accountA, workerId, "Worker");
        await db.SeedAccountAsync(accountB, otherId);
        await db.SeedFarmAsync(farmB, otherId, accountB, "SB" + p.ToString("00000"));
        return new Setup(farmA, farmB, primary, secondary, mukadam, worker, stranger, other, primaryId, otherId);
    }

    private static string Url(Guid farm) => $"/shramsafal/farms/{farm}/stated-area";

    private Task<IdentityTestHost.Reply> PutAsync(Guid farm, string token, object body) => _host.PutJsonAsync(Url(farm), token, body);

    private Task<IdentityTestHost.Reply> GetAsync(Guid farm, string token) => _host.GetAsync(Url(farm), token);

    private async Task<decimal?> StoredAsync(Guid farm)
    {
        var value = await PurveshDemoReseedHarness.ScalarAsync(db.SuperuserConn, "SELECT stated_area_acres FROM ssf.farms WHERE \"Id\" = @f", ("f", farm));
        return value is DBNull or null ? null : (decimal)value;
    }

    // ── the owners ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task An_owner_states_the_area_with_204_and_reads_it_back_and_it_starts_as_null()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();

        var before = await GetAsync(s.FarmA, s.Primary);
        before.Status.Should().Be(HttpStatusCode.OK, before.Raw);
        before.Body.GetProperty("acres").ValueKind.Should().Be(JsonValueKind.Null);
        before.Body.GetProperty("setAtUtc").ValueKind.Should().Be(JsonValueKind.Null);
        before.Body.EnumerateObject().Select(x => x.Name).OrderBy(n => n, StringComparer.Ordinal).Should().Equal("acres", "setAtUtc");

        var put = await PutAsync(s.FarmA, s.Primary, new { acres = 12.5 });
        put.Status.Should().Be(HttpStatusCode.NoContent, put.Raw);
        put.Raw.Should().BeEmpty();

        var after = await GetAsync(s.FarmA, s.Primary);
        after.Status.Should().Be(HttpStatusCode.OK);
        after.Body.GetProperty("acres").GetDecimal().Should().Be(12.5m);
        after.Body.GetProperty("setAtUtc").GetDateTime().Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(5));
        (await StoredAsync(s.FarmA)).Should().Be(12.5m);
        (await StoredAsync(s.FarmB)).Should().BeNull("another farm is untouched");
    }

    [Fact]
    public async Task A_secondary_owner_may_state_and_read_it_too_and_restating_replaces_the_value()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();

        (await PutAsync(s.FarmA, s.Secondary, new { acres = 3 })).Status.Should().Be(HttpStatusCode.NoContent);
        (await PutAsync(s.FarmA, s.Primary, new { acres = 4.25 })).Status.Should().Be(HttpStatusCode.NoContent);

        var read = await GetAsync(s.FarmA, s.Secondary);
        read.Body.GetProperty("acres").GetDecimal().Should().Be(4.25m);
        var audit = await PurveshDemoReseedHarness.CountAsync(db.SuperuserConn,
            "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'Farm' AND entity_id = @f AND action = 'FarmStatedAreaSet'", ("f", s.FarmA));
        audit.Should().Be(2, "each statement leaves one audit row");
    }

    // ── nobody else, and not another owner's farm (E4, both directions) ──────────────────────────

    [Fact]
    public async Task A_mukadam_a_worker_and_a_stranger_are_refused_on_both_verbs_and_nothing_changes()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();
        (await PutAsync(s.FarmA, s.Primary, new { acres = 5 })).Status.Should().Be(HttpStatusCode.NoContent, "arrange: the row is real and readable by its owner");

        foreach (var (who, token) in new[] { ("mukadam", s.Mukadam), ("worker", s.Worker), ("stranger", s.Stranger) })
        {
            (await PutAsync(s.FarmA, token, new { acres = 99 })).Status.Should().Be(HttpStatusCode.Forbidden, who + " PUT");
            (await GetAsync(s.FarmA, token)).Status.Should().Be(HttpStatusCode.Forbidden, who + " GET");
        }

        (await StoredAsync(s.FarmA)).Should().Be(5m);
    }

    [Fact]
    public async Task E4_one_owner_never_reaches_the_other_owners_farm_in_either_direction()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();
        (await PutAsync(s.FarmA, s.Primary, new { acres = 5 })).Status.Should().Be(HttpStatusCode.NoContent);
        (await PutAsync(s.FarmB, s.OtherPrimary, new { acres = 8 })).Status.Should().Be(HttpStatusCode.NoContent);

        // A on B, B on A: refused to write and to read.
        (await PutAsync(s.FarmB, s.Primary, new { acres = 77 })).Status.Should().Be(HttpStatusCode.Forbidden);
        (await GetAsync(s.FarmB, s.Primary)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await PutAsync(s.FarmA, s.OtherPrimary, new { acres = 77 })).Status.Should().Be(HttpStatusCode.Forbidden);
        (await GetAsync(s.FarmA, s.OtherPrimary)).Status.Should().Be(HttpStatusCode.Forbidden);

        // A made-up farm id is refused the same way (no hint whether a farm exists).
        (await PutAsync(Guid.NewGuid(), s.Primary, new { acres = 1 })).Status.Should().Be(HttpStatusCode.Forbidden);
        (await GetAsync(Guid.NewGuid(), s.Primary)).Status.Should().Be(HttpStatusCode.Forbidden);

        (await StoredAsync(s.FarmA)).Should().Be(5m);
        (await StoredAsync(s.FarmB)).Should().Be(8m);
    }

    [Fact]
    public async Task A_call_with_no_token_is_401_and_changes_nothing()
    {
        var s = await ArrangeAsync();

        (await PutAsync(s.FarmA, string.Empty, new { acres = 5 })).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await _host.GetAsync(Url(s.FarmA), null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await StoredAsync(s.FarmA)).Should().BeNull();
    }

    // ── the rule ─────────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("{\"acres\":0}")]
    [InlineData("{\"acres\":-1}")]
    [InlineData("{\"acres\":100000.5}")]
    [InlineData("{\"acres\":0.00001}")]
    [InlineData("{}")]
    [InlineData("{\"acres\":null}")]
    public async Task An_area_outside_the_rule_is_400_and_the_stored_value_stays(string body)
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();
        (await PutAsync(s.FarmA, s.Primary, new { acres = 5 })).Status.Should().Be(HttpStatusCode.NoContent);

        var bad = await _host.PutRawAsync(Url(s.FarmA), s.Primary, body);

        bad.Status.Should().Be(HttpStatusCode.BadRequest, bad.Raw);
        (await StoredAsync(s.FarmA)).Should().Be(5m);
    }

    [Fact]
    public async Task The_edges_one_lakh_acres_and_a_tiny_area_are_accepted_and_four_decimals_are_kept()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();

        (await _host.PutRawAsync(Url(s.FarmA), s.Primary, "{\"acres\":100000}")).Status.Should().Be(HttpStatusCode.NoContent);
        (await StoredAsync(s.FarmA)).Should().Be(100000m);
        (await _host.PutRawAsync(Url(s.FarmA), s.Primary, "{\"acres\":0.0001}")).Status.Should().Be(HttpStatusCode.NoContent);
        (await _host.PutRawAsync(Url(s.FarmA), s.Primary, "{\"acres\":2.123456}")).Status.Should().Be(HttpStatusCode.NoContent);

        (await GetAsync(s.FarmA, s.Primary)).Body.GetProperty("acres").GetDecimal().Should().Be(2.1235m, "what is read back is what is stored");
    }

    // ── row security as the app role ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task RLS_a_scope_of_one_farm_cannot_write_or_read_the_other_farms_stated_area()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();
        (await PutAsync(s.FarmA, s.Primary, new { acres = 5 })).Status.Should().Be(HttpStatusCode.NoContent);
        (await PutAsync(s.FarmB, s.OtherPrimary, new { acres = 8 })).Status.Should().Be(HttpStatusCode.NoContent);
        var accountA = (Guid)(await PurveshDemoReseedHarness.ScalarAsync(db.SuperuserConn, "SELECT owner_account_id FROM ssf.farms WHERE \"Id\" = @f", ("f", s.FarmA)))!;

        await using var conn = new NpgsqlConnection(db.AppConn);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();

        // The scope of FARM A, as the route establishes it (membership-validated), then an attack on farm B's column.
        await SetAsync(conn, tx, "agrisync.user_id", s.PrimaryId.ToString());
        await SetAsync(conn, tx, "agrisync.farm_id", s.FarmA.ToString());
        await SetAsync(conn, tx, "agrisync.owner_account_id", accountA.ToString());

        (await ExecAsync(conn, tx, "UPDATE ssf.farms SET stated_area_acres = 9999 WHERE \"Id\" = @f", s.FarmB)).Should().Be(0, "farm B is invisible to farm A's scope: nothing to update");
        (await ExecAsync(conn, tx, "UPDATE ssf.farms SET stated_area_acres = 6 WHERE \"Id\" = @f", s.FarmA)).Should().Be(1, "and its own row IS visible and writable (the proof is not vacuous)");
        (await ScalarAsync(conn, tx, "SELECT count(*) FROM ssf.farms WHERE \"Id\" = @f AND stated_area_acres IS NOT NULL", s.FarmB)).Should().Be(0);
        await tx.RollbackAsync();

        (await StoredAsync(s.FarmB)).Should().Be(8m);
        (await StoredAsync(s.FarmA)).Should().Be(5m, "the probe was rolled back");
    }

    // ── nothing existing changes shape ───────────────────────────────────────────────────────────

    [Fact]
    public async Task No_existing_farm_response_carries_the_stated_area()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var s = await ArrangeAsync();
        (await PutAsync(s.FarmA, s.Primary, new { acres = 5.5 })).Status.Should().Be(HttpStatusCode.NoContent);

        // The farm read and the full sync pull are the two existing responses that carry a farm. Neither may gain the new field.
        var one = await _host.GetAsync($"/shramsafal/farms/{s.FarmA}", s.Primary);
        one.Status.Should().Be(HttpStatusCode.OK, one.Raw);
        one.Raw.Should().NotContainEquivalentOf("stated");
        one.Raw.Should().NotContain("5.5");

        var pull = await _host.GetAsync("/sync/pull?since=0", s.Primary);
        pull.Status.Should().Be(HttpStatusCode.OK, pull.Raw);
        pull.Raw.Should().Contain(s.FarmA.ToString(), "arrange: the pull really does carry this farm, so the next two checks are not vacuous");
        pull.Raw.Should().NotContainEquivalentOf("stated");
        pull.Raw.Should().NotContain("5.5");
    }

    // ── the migration's Down() ───────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Down_refuses_while_any_farm_states_an_area_and_drops_only_the_two_columns_when_none_does()
    {
        var maintenance = await PurveshDemoReseedHarness.MaintenanceConnectionAsync();
        var name = PurveshDemoReseedHarness.NewDatabaseName("statedareadown");
        await PurveshDemoReseedHarness.CreateDatabaseAsync(maintenance, name);
        try
        {
            var conn = PurveshDemoReseedHarness.SuperuserConnFor(maintenance, name);
            await PurveshDemoReseedHarness.MigrateLikeProductionAsync(conn);

            var farm = Guid.NewGuid();
            await PurveshDemoReseedHarness.ExecAsync(conn, """
                INSERT INTO accounts.owner_accounts
                    (owner_account_id, account_name, primary_owner_user_id, account_type, status, created_at_utc, modified_at_utc)
                VALUES (@a, 'Down probe', @o, 1, 1, NOW(), NOW());
                INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status, farm_code, stated_area_acres, stated_area_set_at_utc)
                VALUES (@f, 'Down Farm', @o, @a, NOW(), NOW(), 3.0, 'Unchecked', 'DOWN01', 4.5, NOW());
                """, ("a", Guid.NewGuid()), ("o", Guid.NewGuid()), ("f", farm));

            const string previous = "20261207094705_AddPlotBoundaries";
            await using (var ctx = new ShramSafal.Infrastructure.Persistence.ShramSafalDbContext(PurveshDemoReseedHarness.SsfOptions(conn)))
            {
                var down = async () => await ctx.GetService<IMigrator>().MigrateAsync(previous);
                (await down.Should().ThrowAsync<Exception>()).Which.ToString().Should().Contain("stated");
            }

            (await PurveshDemoReseedHarness.CountAsync(conn, "SELECT count(*) FROM ssf.farms WHERE stated_area_acres IS NOT NULL")).Should().Be(1, "the refused rollback lost nothing");

            await PurveshDemoReseedHarness.ExecAsync(conn, "UPDATE ssf.farms SET stated_area_acres = NULL, stated_area_set_at_utc = NULL");
            await using (var ctx = new ShramSafal.Infrastructure.Persistence.ShramSafalDbContext(PurveshDemoReseedHarness.SsfOptions(conn)))
            {
                await ctx.GetService<IMigrator>().MigrateAsync(previous);
            }

            (await PurveshDemoReseedHarness.CountAsync(conn,
                    "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'farms' AND column_name IN ('stated_area_acres', 'stated_area_set_at_utc')"))
                .Should().Be(0, "an empty rollback drops the two columns");
            (await PurveshDemoReseedHarness.CountAsync(conn, "SELECT count(*) FROM ssf.farms")).Should().Be(1, "and no farm row");
        }
        finally
        {
            await PurveshDemoReseedHarness.DropDatabaseAsync(maintenance, name);
        }
    }

    // ── plumbing ─────────────────────────────────────────────────────────────────────────────────

    private static async Task SetAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string key, string value)
    {
        await using var cmd = new NpgsqlCommand("SELECT set_config(@k, @v, true)", conn, tx);
        cmd.Parameters.AddWithValue("k", key);
        cmd.Parameters.AddWithValue("v", value);
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<int> ExecAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string sql, Guid farm)
    {
        await using var cmd = new NpgsqlCommand(sql, conn, tx);
        cmd.Parameters.AddWithValue("f", farm);
        return await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<long> ScalarAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string sql, Guid farm)
    {
        await using var cmd = new NpgsqlCommand(sql, conn, tx);
        cmd.Parameters.AddWithValue("f", farm);
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }
}
