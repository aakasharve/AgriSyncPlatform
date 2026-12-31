// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review 19 Dec 2026, item A2)
// SplitFarmAuthorities carries every let-in seat's powers with ONE UPDATE of ssf.farm_memberships, a FORCE ROW LEVEL SECURITY
// table whose only policy needs a farm id the migration session never sets. Under a superuser (CI, the sibling suite) RLS is
// bypassed and the UPDATE works. Under production's runner - a role that OWNS the table but is neither superuser nor BYPASSRLS
// (agrisync_app before R17, agrisync_owner after) - the unbracketed UPDATE matched 0 rows and reported success: co-owners would
// silently lose their powers. These tests run the migration EXACTLY as production does (EF's migrator, the owner role taken at
// connect time) and assert the rows changed, and that a carry which leaves seats behind REFUSES loudly.
using System;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Infrastructure.Persistence;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Memberships;

[Trait("Category", "RequiresPostgres")]
public sealed class SplitFarmAuthoritiesAsOwnerRoleRealPostgresTests(ITestOutputHelper output) : IAsyncLifetime
{
    private const string Before2b = "20261030102448_AddDailyLogContents";
    private const string Lane2b = "20261031021129_SplitFarmAuthorities";

    private static readonly Guid Farm = Guid.Parse("a2000000-0000-0000-0000-0000000000f1");
    private static readonly Guid Account = Guid.Parse("a2000000-0000-0000-0000-0000000000c1");
    private static readonly Guid Primary = Guid.Parse("a2000000-0000-0000-0000-000000000001");
    private static readonly Guid CoOwner = Guid.Parse("a2000000-0000-0000-0000-000000000002");
    private static readonly Guid GrantedWorker = Guid.Parse("a2000000-0000-0000-0000-000000000003");
    private static readonly Guid MukadamAddCost = Guid.Parse("a2000000-0000-0000-0000-000000000004");
    private static readonly Guid PausedCoOwnerMoney = Guid.Parse("a2000000-0000-0000-0000-000000000005");
    private static readonly Guid Waiting = Guid.Parse("a2000000-0000-0000-0000-000000000006");

    private string _rootConn = string.Empty;
    private string _db = string.Empty;
    private string _superConn = string.Empty;
    private string _ownerRole = string.Empty;

    public async Task InitializeAsync()
    {
        _rootConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _db = $"ssf_a2_owner_{Guid.NewGuid():N}";
        _ownerRole = $"a2_owner_{Guid.NewGuid():N}"[..24];
        await ExecAsync(_rootConn, $"CREATE DATABASE \"{_db}\"");
        _superConn = new NpgsqlConnectionStringBuilder(_rootConn) { Database = _db }.ConnectionString;

        await IntegrationMigrationChain.ApplyAsync(_superConn);
        await MigrateSsfToAsync(_superConn, Before2b);
        await SeedAsync();

        // Production's runner: a NOLOGIN role that owns every ssf object (the schema included, as agrisync_owner owns ssf on
        // production) and is neither superuser nor BYPASSRLS.
        await ExecAsync(_superConn, $"""
            CREATE ROLE {_ownerRole} NOLOGIN NOSUPERUSER NOBYPASSRLS;
            ALTER SCHEMA ssf OWNER TO {_ownerRole};
            ALTER TABLE public."__EFMigrationsHistory" OWNER TO {_ownerRole};
            GRANT CREATE ON SCHEMA public TO {_ownerRole};
            DO $$
            DECLARE r record;
            BEGIN
                FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                          WHERE n.nspname = 'ssf' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
                            AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d
                                      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i')))
                LOOP
                    EXECUTE format('ALTER %s ssf.%I OWNER TO {_ownerRole}',
                        CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE'
                                       WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
                        r.relname);
                END LOOP;
            END $$;
            """);
    }

    public async Task DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        try
        {
            await ExecAsync(_rootConn, $"DROP DATABASE IF EXISTS \"{_db}\" WITH (FORCE)");
            await ExecAsync(_rootConn, $"DROP ROLE IF EXISTS {_ownerRole}");
        }
        catch (NpgsqlException ex)
        {
            output.WriteLine($"[teardown] scratch DB or role not dropped: {ex.GetType().Name}");
        }
    }

    [Fact]
    public async Task Run_as_a_non_bypass_owner_under_FORCE_RLS_the_carry_changes_every_let_in_seat()
    {
        await AssertTheRunnerIsBlindAsync();

        await MigrateSsfToAsync(OwnerConn(), Lane2b);

        var coOwner = await SeatAsync(CoOwner);
        output.WriteLine($"[EVIDENCE] co-owner perms={coOwner.Permissions} labour={coOwner.Labour}");
        (coOwner.Permissions & (1 | 2 | 256)).Should().Be(1 | 2 | 256, "a सहमालक seat carries take हजेरी, edit farm setup and see money");
        coOwner.Labour.Should().BeTrue("a सहमालक seat keeps its labour edits");

        var worker = await SeatAsync(GrantedWorker);
        output.WriteLine($"[EVIDENCE] granted worker perms={worker.Permissions}");
        (worker.Permissions & 128).Should().Be(128, "a stored labour grant also becomes CONFIRM RECORDS");

        var mukadam = await SeatAsync(MukadamAddCost);
        output.WriteLine($"[EVIDENCE] mukadam perms={mukadam.Permissions}");
        (mukadam.Permissions & 4).Should().Be(0, "the retired AddCost bit is cleared");

        var paused = await SeatAsync(PausedCoOwnerMoney);
        output.WriteLine($"[EVIDENCE] paused co-owner perms={paused.Permissions}");
        (paused.Permissions & (1024 | 1)).Should().Be(1024 | 1, "a paused सहमालक seat that had AddCost gets review money with see money");

        (await SeatAsync(Primary)).Permissions.Should().Be(0, "the primary owner's seat is not touched");
        (await SeatAsync(Waiting)).Permissions.Should().Be(4, "a waiting request is not touched");

        (await ForceRlsAsync()).Should().BeTrue("the lift is put straight back");
        (await AppliedAsync(Lane2b)).Should().BeTrue();
    }

    [Fact]
    public async Task A_carry_that_leaves_let_in_seats_unchanged_refuses_and_changes_nothing()
    {
        await AssertTheRunnerIsBlindAsync();

        // Rows that should change but do not: a trigger that silently drops every UPDATE of the table.
        await ExecAsync(_superConn, """
            CREATE FUNCTION public.a2_drop_every_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
            CREATE TRIGGER a2_drop_every_update BEFORE UPDATE ON ssf.farm_memberships
                FOR EACH ROW EXECUTE FUNCTION public.a2_drop_every_update();
            """);

        var act = async () => await MigrateSsfToAsync(OwnerConn(), Lane2b);

        var thrown = await act.Should().ThrowAsync<PostgresException>();
        output.WriteLine($"[EVIDENCE] refusal: {thrown.Which.MessageText}");
        thrown.Which.MessageText.Should().Contain("SplitFarmAuthorities refused")
            .And.Contain("carried 0 of 4 let-in seats")
            .And.Contain("Nothing changed");

        (await AppliedAsync(Lane2b)).Should().BeFalse("the migration rolled back");
        (await ColumnExistsAsync("authority_expires_at")).Should().BeFalse("the whole migration rolled back with the refusal");
        (await ForceRlsAsync()).Should().BeTrue("a refusal never leaves FORCE off");
        (await SeatAsync(CoOwner)).Permissions.Should().Be(0, "no seat changed");
    }

    // ── Harness ────────────────────────────────────────────────────────────────────────────

    /// <summary>Doctrine E3: the proof is vacuous unless the runner is subject to the table's row security. As the owner role,
    /// with no farm id set, the table must read EMPTY while it holds the seeded seats.</summary>
    private async Task AssertTheRunnerIsBlindAsync()
    {
        (await ScalarAsync<bool>(_superConn, $"SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = '{_ownerRole}'"))
            .Should().BeFalse("doctrine E3 - a superuser or BYPASSRLS runner proves nothing");
        (await ForceRlsAsync()).Should().BeTrue("ssf.farm_memberships carries FORCE ROW LEVEL SECURITY (20260516130000)");
        (await ScalarAsync<long>(_superConn, "SELECT count(*) FROM ssf.farm_memberships")).Should().Be(6);
        (await ScalarAsync<long>(OwnerConn(), "SELECT count(*) FROM ssf.farm_memberships"))
            .Should().Be(0, "the owner is blinded by FORCE RLS without a farm id - the condition production's boot runs in");
    }

    private string OwnerConn() =>
        new NpgsqlConnectionStringBuilder(_superConn) { Options = $"-c role={_ownerRole}", Pooling = false }.ConnectionString;

    private static async Task MigrateSsfToAsync(string conn, string target)
    {
        // The same history table as IntegrationMigrationChain (EF's default), so the migrator sees the chain's rows.
        var options = new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(conn).Options;
        await using var ssf = new ShramSafalDbContext(options);
        await ssf.Database.GetService<IMigrator>().MigrateAsync(target);
    }

    private async Task SeedAsync()
    {
        await ExecAsync(_superConn, $"""
            INSERT INTO ssf.farms ("Id", name, owner_user_id, owner_account_id, created_at_utc, modified_at_utc, weather_radius_km, geo_validation_status, farm_code)
            VALUES ('{Farm}', 'A2 owner-role copy', '{Primary}', '{Account}', NOW(), NOW(), 3.0, 'Unchecked', 'A2OWN1');
            """);
        await SeatAsync(Primary, "PrimaryOwner", 3, null, false);
        await SeatAsync(CoOwner, "SecondaryOwner", 3, null, false);
        await SeatAsync(GrantedWorker, "Worker", 3, null, true);
        await SeatAsync(MukadamAddCost, "Mukadam", 3, 4, false);
        await SeatAsync(PausedCoOwnerMoney, "SecondaryOwner", 4, 4, false);
        await SeatAsync(Waiting, "Worker", 2, 4, false);
    }

    private async Task SeatAsync(Guid user, string role, int status, int? permissions, bool grant)
    {
        await using var db = new NpgsqlConnection(_superConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = """
            INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id,
                                              status, joined_via, permissions, can_manage_labour_records, labour_grant_expires_at_utc)
            VALUES (@id, @farm, @user, @role, NOW(), NOW(), @account, @status, 2, @perms, @grant, NULL);
            """;
        cmd.Parameters.AddWithValue("id", Guid.NewGuid());
        cmd.Parameters.AddWithValue("farm", Farm);
        cmd.Parameters.AddWithValue("user", user);
        cmd.Parameters.AddWithValue("role", role);
        cmd.Parameters.AddWithValue("account", Account);
        cmd.Parameters.AddWithValue("status", status);
        cmd.Parameters.AddWithValue("perms", (object?)permissions ?? DBNull.Value);
        cmd.Parameters.AddWithValue("grant", grant);
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<(int Permissions, bool Labour)> SeatAsync(Guid user)
    {
        await using var db = new NpgsqlConnection(_superConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT COALESCE(permissions, 0), can_manage_labour_records FROM ssf.farm_memberships WHERE farm_id = @farm AND user_id = @user";
        cmd.Parameters.AddWithValue("farm", Farm);
        cmd.Parameters.AddWithValue("user", user);
        await using var r = await cmd.ExecuteReaderAsync();
        (await r.ReadAsync()).Should().BeTrue();
        return (r.GetInt32(0), r.GetBoolean(1));
    }

    private Task<bool> ForceRlsAsync() =>
        ScalarAsync<bool>(_superConn, "SELECT relforcerowsecurity FROM pg_class WHERE oid = 'ssf.farm_memberships'::regclass");

    private Task<bool> AppliedAsync(string migration) =>
        ScalarAsync<bool>(_superConn, $"SELECT EXISTS (SELECT 1 FROM public.\"__EFMigrationsHistory\" WHERE \"MigrationId\" = '{migration}')");

    private Task<bool> ColumnExistsAsync(string column) =>
        ScalarAsync<bool>(_superConn,
            $"SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'farm_memberships' AND column_name = '{column}')");

    private static async Task ExecAsync(string conn, string sql)
    {
        await using var db = new NpgsqlConnection(conn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        await cmd.ExecuteNonQueryAsync();
    }

    private static async Task<T> ScalarAsync<T>(string conn, string sql)
    {
        await using var db = new NpgsqlConnection(conn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        return (T)Convert.ChangeType((await cmd.ExecuteScalarAsync())!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
    }
}
