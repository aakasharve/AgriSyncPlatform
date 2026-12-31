// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review 19 Dec 2026, item A1)
// The boot migration path against a real Postgres in production's role shape: an owner role (NOLOGIN, owns the database and so
// the public schema), a migrator login that may take it, and the API's login that is no member of it. Each test makes its own
// throwaway database on the server REQUIRES_POSTGRES_ROOT_CONN names, and its own uniquely named roles, and drops them.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Threading.Tasks;
using AgriSync.Bootstrapper.Infrastructure;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using User.Infrastructure.Persistence;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Startup;

[Trait("Category", "RequiresPostgres")]
public sealed class StartupMigrationsRealPostgresTests(ITestOutputHelper output) : IAsyncLifetime
{
    private readonly string _suffix = Guid.NewGuid().ToString("N")[..10];
    private readonly string _password = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)); // per-run, never printed
    private string _rootConn = string.Empty;
    private string _db = string.Empty;

    private string Owner => $"a1_owner_{_suffix}";
    private string Migrator => $"a1_migr_{_suffix}";
    private string App => $"a1_app_{_suffix}";
    private string Stranger => $"a1_strg_{_suffix}";

    public async Task InitializeAsync()
    {
        _rootConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _db = $"a1_boot_{_suffix}";
        await ExecAsync(_rootConn, $"""
            CREATE ROLE {Owner} NOLOGIN NOSUPERUSER NOBYPASSRLS;
            CREATE ROLE {Migrator} LOGIN PASSWORD '{_password}' NOSUPERUSER NOBYPASSRLS;
            CREATE ROLE {App} LOGIN PASSWORD '{_password}' NOSUPERUSER NOBYPASSRLS;
            CREATE ROLE {Stranger} LOGIN PASSWORD '{_password}' NOSUPERUSER NOBYPASSRLS;
            GRANT {Owner} TO {Migrator};
            """);
        await ExecAsync(_rootConn, $"CREATE DATABASE \"{_db}\" OWNER {Owner}");
    }

    public async Task DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        try
        {
            await ExecAsync(_rootConn, $"DROP DATABASE IF EXISTS \"{_db}\" WITH (FORCE)");
            foreach (var role in new[] { Migrator, App, Stranger, Owner })
            {
                await ExecAsync(_rootConn, $"DROP ROLE IF EXISTS {role}");
            }
        }
        catch (NpgsqlException ex)
        {
            output.WriteLine($"[teardown] scratch DB or roles not dropped: {ex.GetType().Name}");
        }
    }

    [Fact]
    public async Task Production_applies_through_the_migration_connection_as_the_owner_and_the_API_keeps_its_own_connection()
    {
        await AssertNotVacuousAsync();
        using var runtime = UserContext(LoginConn(App));

        var applied = await ApplyAsync(runtime, MigrationConfig(Migrator));

        applied.Should().BeTrue();
        runtime.Database.GetConnectionString().Should().Contain(App, "the API's context is never switched");
        var userMigrations = runtime.Database.GetMigrations().Count();
        (await ScalarAsync<long>(SuperConn(), "SELECT count(*) FROM public.__ef_migrations")).Should().Be(userMigrations);
        var notOwned = await ScalarAsync<long>(SuperConn(), $"""
            SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND pg_get_userbyid(c.relowner) <> '{Owner}'
            """);
        notOwned.Should().Be(0, "every object a migration made belongs to the owner role, none to the migrator's login or the API's role");
        (await ScalarAsync<long>(SuperConn(), $"""
            SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND pg_get_userbyid(c.relowner) = '{Owner}'
            """)).Should().BeGreaterThan(5);
        output.WriteLine($"[EVIDENCE] {userMigrations} User migrations applied as {Owner}; objects not owned by it: {notOwned}");
    }

    [Fact]
    public async Task Production_with_the_gate_closed_still_refuses_with_the_words_it_always_used()
    {
        using var runtime = UserContext(LoginConn(App));

        var act = async () => await StartupMigrations.ApplyIfAllowedAsync(
            runtime, () => UserContext(LoginConn(App)), MigrationConfig(Migrator), isProduction: true, productionGateOpen: false, "UserDbContext");

        (await act.Should().ThrowAsync<InvalidOperationException>()).Which.Message.Should().Be(
            "Pending migrations detected for UserDbContext. Apply them in a deployment step before starting Production.");
        (await HistoryExistsAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task An_API_role_that_belongs_to_the_owner_role_refuses_before_anything_is_applied()
    {
        await ExecAsync(_rootConn, $"GRANT {Owner} TO {App}");
        using var runtime = UserContext(LoginConn(App));

        var message = await RefusalAsync(runtime, MigrationConfig(Migrator));

        message.Should().Contain($"the API's own role {App} is, or is a member of, the migration role {Owner}")
            .And.Contain("Run ops/aws/agent-deploy-lane/move-ownership-to-agrisync-owner.sql once first");
        (await HistoryExistsAsync()).Should().BeFalse("nothing was applied");
    }

    [Fact]
    public async Task An_object_still_owned_by_the_API_role_refuses_before_anything_is_applied()
    {
        // Production before the one-time ownership move: the API's role owns what it migrated.
        await ExecAsync(SuperConn(), $"CREATE TABLE public.made_by_the_app (id int); ALTER TABLE public.made_by_the_app OWNER TO {App};");
        using var runtime = UserContext(LoginConn(App));

        var message = await RefusalAsync(runtime, MigrationConfig(Migrator));

        message.Should().Contain($"1 object(s) in the app schemas belong to a role {Owner} cannot act for (first: public.made_by_the_app (owner {App}))")
            .And.Contain("so the owner role owns every object");
        (await HistoryExistsAsync()).Should().BeFalse("nothing was applied");
    }

    [Fact]
    public async Task A_migration_login_that_may_not_take_the_owner_role_refuses()
    {
        using var runtime = UserContext(LoginConn(App));

        var message = await RefusalAsync(runtime, MigrationConfig(Stranger));

        message.Should().Contain($"the login of ConnectionStrings:ShramSafalDb_Migration cannot take the owner role {Owner}")
            .And.Contain($"GRANT {Owner} TO <that login>");
        message.Should().NotContain(_password);
        (await HistoryExistsAsync()).Should().BeFalse("nothing was applied");
    }

    // ── Harness ────────────────────────────────────────────────────────────────────────────

    private async Task AssertNotVacuousAsync()
    {
        (await ScalarAsync<bool>(_rootConn,
                $"SELECT bool_or(rolsuper OR rolbypassrls) FROM pg_roles WHERE rolname IN ('{Owner}', '{Migrator}', '{App}')"))
            .Should().BeFalse("doctrine E3 - none of the roles may bypass anything");
        (await ScalarAsync<bool>(_rootConn, $"SELECT pg_has_role('{App}', '{Owner}', 'MEMBER')")).Should().BeFalse();
    }

    private Task<bool> ApplyAsync(UserDbContext runtime, IConfiguration config) =>
        StartupMigrations.ApplyIfAllowedAsync(
            runtime, () => UserContext(LoginConn(App)), config, isProduction: true, productionGateOpen: true, "UserDbContext");

    private async Task<string> RefusalAsync(UserDbContext runtime, IConfiguration config)
    {
        var act = async () => await ApplyAsync(runtime, config);
        var message = (await act.Should().ThrowAsync<StartupMigrations.RefusedException>()).Which.Message;
        output.WriteLine($"[EVIDENCE] refusal: {message}");
        message.Should().StartWith("Refusing to apply the").And.EndWith("Nothing was changed.");
        return message;
    }

    private IConfiguration MigrationConfig(string migratorLogin) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Migrations:OwnerRole"] = Owner,
            ["ConnectionStrings:UserDb_Migration"] = "OVERRIDE_VIA_ENVIRONMENT_VARIABLE",
            ["ConnectionStrings:ShramSafalDb_Migration"] = LoginConn(migratorLogin),
        }).Build();

    private static UserDbContext UserContext(string conn) =>
        new(new DbContextOptionsBuilder<UserDbContext>()
            .UseNpgsql(conn, npgsql => npgsql.MigrationsHistoryTable("__ef_migrations", "public"))
            .Options);

    private string SuperConn() => new NpgsqlConnectionStringBuilder(_rootConn) { Database = _db }.ConnectionString;

    private string LoginConn(string login) =>
        new NpgsqlConnectionStringBuilder(_rootConn) { Database = _db, Username = login, Password = _password, Pooling = false }.ConnectionString;

    private Task<bool> HistoryExistsAsync() => ScalarAsync<bool>(SuperConn(), "SELECT to_regclass('public.__ef_migrations') IS NOT NULL");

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
