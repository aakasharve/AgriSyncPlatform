// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G69; doctrine E3, E5, E8)
//
// Migration 20261206005239_AddAuditEventsFarmActionIndex on a real Postgres: ONE additive index on ssf.audit_events
// (farm_id, action). It writes no row and touches no grant or policy. The money door's lookup (the opening rows that name a
// money id) is read AS THE RESTRICTED APPLICATION ROLE (E3 first) through the production repository: only the rows that name
// the id, only under the farm's own scope, and the planner can use the index behind the forced row security. Down() drops the
// index only and Up() builds it again.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Audit;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Memberships;

[Trait("Category", "RequiresPostgres")]
public sealed class AuditFarmActionIndexRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Index = "ix_audit_events_farm_id_action";
    private const string MigrationBefore = "20261204225411_AddDailyLogPlotEntries";

    private static readonly Guid Named = Guid.Parse("69000000-0000-4000-8000-000000000001");
    private static readonly Guid Other = Guid.Parse("69000000-0000-4000-8000-000000000002");

    [Fact]
    public async Task The_money_lookup_reads_only_the_rows_that_name_the_id_under_the_farm_wall_and_can_use_the_index()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await IndexDefinitionAsync()).Should().Contain("ON ssf.audit_events").And.Contain("(farm_id, action)");
        var wanted = Row(FarmA, AssignedTaskWork.OpenedAction, Named);
        var otherFarms = Row(FarmB, AssignedTaskWork.OpenedAction, Named);
        await SeedAsync(wanted, Row(FarmA, AssignedTaskWork.OpenedAction, Other), Row(FarmA, "Created", Named), otherFarms);
        // Enough ordinary history that walking all of it is not the cheap way.
        await ExecOnSuperuserAsync(
            """
            INSERT INTO ssf.audit_events ("Id", farm_id, entity_type, entity_id, action, actor_user_id, actor_role, payload, occurred_at_utc, app_version, device_id, ip_hash)
            SELECT gen_random_uuid(), @f, 'DailyLog', gen_random_uuid(), 'Created', gen_random_uuid(), 'worker', '{}', now() - (n || ' seconds')::interval, 'test', 'test', 'sha256:test'
            FROM generate_series(1, 3000) AS n
            """,
            ("f", FarmA));
        await ExecOnSuperuserAsync("ANALYZE ssf.audit_events");

        (await NamingAsAppAsync(scope: FarmA, asked: FarmA)).Should().Equal(wanted.Id);
        (await NamingAsAppAsync(scope: FarmB, asked: FarmB)).Should().Equal(otherFarms.Id);
        (await NamingAsAppAsync(scope: FarmB, asked: FarmA)).Should().BeEmpty("another farm's scope sees none of farm A's rows");

        var plan = await PlanAsAppAsync(FarmA);
        Output.WriteLine(plan);
        plan.Should().Contain(Index, "the farm and the action are found by the index behind the forced row security");
    }

    [Fact]
    public async Task Down_drops_the_index_only_loses_no_row_and_Up_builds_it_again()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await SeedAsync(Row(FarmA, AssignedTaskWork.OpenedAction, Named));
        var rows = await FingerprintAsync();
        var policies = await ScalarAsync("SELECT count(*)::text FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'audit_events'");

        await MigrateShramSafalToAsync(MigrationBefore);

        (await IndexDefinitionAsync()).Should().BeEmpty();
        (await FingerprintAsync()).Should().Be(rows, "no row is written, rewritten or removed (E5)");
        (await ScalarAsync("SELECT count(*)::text FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'audit_events'")).Should().Be(policies);

        await MigrateShramSafalToAsync(null);

        (await IndexDefinitionAsync()).Should().Contain("(farm_id, action)");
        (await FingerprintAsync()).Should().Be(rows);
    }

    private static AuditEvent Row(Guid farm, string action, Guid moneyId) => AuditEventFactory.Create(
        entityType: "DailyLog",
        entityId: Guid.NewGuid(),
        action: action,
        actorUserId: Owner,
        actorRole: "owner",
        payload: new { unpaidLineMoneyIds = new[] { moneyId } },
        farmId: farm,
        clientCommandId: null,
        appVersion: AppVersionProvider.Current,
        deviceId: "test",
        ipHash: "sha256:test");

    private ShramSafalDbContext Db(string connection) =>
        new(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(connection).Options);

    private async Task SeedAsync(params AuditEvent[] rows)
    {
        await using var db = Db(SuperuserConn);
        db.AuditEvents.AddRange(rows);
        await db.SaveChangesAsync();
    }

    private async Task<List<Guid>> NamingAsAppAsync(Guid scope, Guid asked)
    {
        await using var db = Db(AppConn);
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync("SELECT set_config('agrisync.farm_id', {0}, true)", scope.ToString());
        var rows = await new ShramSafalRepository(db).GetAuditEventsForFarmByActionNamingAsync(asked, AssignedTaskWork.OpenedAction, Named);
        return rows.Select(r => r.Id).ToList();
    }

    private async Task<string> PlanAsAppAsync(Guid farm)
    {
        await using var db = new NpgsqlConnection(AppConn);
        await db.OpenAsync();
        await using var tx = await db.BeginTransactionAsync();
        await using (var settings = new NpgsqlCommand($"SELECT set_config('agrisync.farm_id', '{farm}', true); SET LOCAL enable_seqscan = off", db, tx))
        {
            await settings.ExecuteNonQueryAsync();
        }

        await using var explain = new NpgsqlCommand(
            $"EXPLAIN SELECT * FROM ssf.audit_events WHERE farm_id = '{farm}' AND action = '{AssignedTaskWork.OpenedAction}' AND payload LIKE '%{Named}%'", db, tx);
        var plan = new StringBuilder();
        await using var reader = await explain.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            plan.AppendLine(reader.GetString(0));
        }

        return plan.ToString();
    }

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? string.Empty;
    }

    private Task<string> IndexDefinitionAsync() =>
        ScalarAsync($"SELECT coalesce((SELECT indexdef FROM pg_indexes WHERE schemaname = 'ssf' AND tablename = 'audit_events' AND indexname = '{Index}'), '')");

    private Task<string> FingerprintAsync() =>
        ScalarAsync("""SELECT count(*)::text || ':' || md5(coalesce(string_agg("Id"::text || payload, ',' ORDER BY "Id"), '')) FROM ssf.audit_events""");

    private async Task MigrateShramSafalToAsync(string? target)
    {
        await using var db = Db(SuperuserConn);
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
