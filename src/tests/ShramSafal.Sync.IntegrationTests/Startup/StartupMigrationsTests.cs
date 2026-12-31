// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review 19 Dec 2026, item A1)
// WHO applies the boot migrations: the decisions StartupMigrations makes from configuration alone, no database. Each refusal is asserted
// by its words (what to set, and that nothing was changed), and a refusal never echoes a connection string.
using System.Collections.Generic;
using AgriSync.Bootstrapper.Infrastructure;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Startup;

public sealed class StartupMigrationsTests
{
    private const string Prefix = "Refusing to apply the 3 pending migration(s) for UserDbContext";
    private const string Runtime = "Host=db.internal;Port=5432;Database=agrisync;Username=agrisync_app;Password=runtime-secret-x";
    private const string Migrator = "Host=db.internal;Port=5432;Database=agrisync;Username=agrisync_admin;Password=migrator-secret-y";
    private const string Placeholder = "OVERRIDE_VIA_ENVIRONMENT_VARIABLE";

    private static IConfiguration Config(params (string Key, string? Value)[] values)
    {
        var dict = new Dictionary<string, string?>();
        foreach (var (key, value) in values)
        {
            dict[key] = value;
        }

        return new ConfigurationBuilder().AddInMemoryCollection(dict).Build();
    }

    private static string RefusalOf(IConfiguration config, bool isProduction = true, string contextKey = "UserDb", string? runtime = Runtime)
    {
        var act = () => StartupMigrations.ForStartup(config, isProduction, Prefix, contextKey, runtime);
        var message = act.Should().Throw<StartupMigrations.RefusedException>().Which.Message;
        message.Should().StartWith(Prefix).And.EndWith("Nothing was changed.");
        message.Should().NotContain("secret", "a refusal never shows a connection string");
        return message;
    }

    [Fact]
    public void Production_without_an_owner_role_refuses_instead_of_migrating_as_the_API_role()
    {
        var message = RefusalOf(Config(("ConnectionStrings:ShramSafalDb_Migration", Migrator)));

        message.Should().Contain("Migrations__OwnerRole").And.Contain("never as the API's own role");
    }

    [Fact]
    public void Production_with_only_placeholder_migration_connections_refuses_and_names_the_settings()
    {
        var message = RefusalOf(Config(
            ("Migrations:OwnerRole", "agrisync_owner"),
            ("ConnectionStrings:UserDb_Migration", Placeholder),
            ("ConnectionStrings:ShramSafalDb_Migration", "  ")));

        message.Should().Contain("no migration connection is set")
            .And.Contain("ConnectionStrings__UserDb_Migration")
            .And.Contain("ConnectionStrings__ShramSafalDb_Migration")
            .And.Contain("may take the owner role agrisync_owner")
            .And.Contain("The API's own connection is never used for this.");
    }

    [Fact]
    public void A_migration_connection_that_logs_in_as_the_API_role_refuses()
    {
        var message = RefusalOf(Config(
            ("Migrations:OwnerRole", "agrisync_owner"),
            ("ConnectionStrings:ShramSafalDb_Migration", Runtime)));

        message.Should().Contain("ConnectionStrings:ShramSafalDb_Migration logs in as the API's own role agrisync_app");
    }

    [Fact]
    public void A_migration_connection_to_another_database_refuses()
    {
        var message = RefusalOf(Config(
            ("Migrations:OwnerRole", "agrisync_owner"),
            ("ConnectionStrings:UserDb_Migration", "Host=db.internal;Port=5432;Database=agrisync_copy;Username=agrisync_admin;Password=migrator-secret-y")));

        message.Should().Contain("ConnectionStrings:UserDb_Migration points at another database than the API's own connection");
    }

    [Fact]
    public void An_owner_role_that_is_the_API_role_refuses()
    {
        var message = RefusalOf(Config(
            ("Migrations:OwnerRole", "agrisync_app"),
            ("ConnectionStrings:ShramSafalDb_Migration", Migrator)));

        message.Should().Contain("Migrations:OwnerRole names the API's own role agrisync_app");
    }

    [Theory]
    [InlineData("Agrisync_Owner")]
    [InlineData("owner; DROP TABLE x")]
    [InlineData("owner -c search_path=evil")]
    public void An_owner_role_that_is_not_a_plain_role_name_refuses(string role)
    {
        var message = RefusalOf(Config(
            ("Migrations:OwnerRole", role),
            ("ConnectionStrings:ShramSafalDb_Migration", Migrator)));

        message.Should().Contain("must be a plain role name");
    }

    [Fact]
    public void The_plan_takes_the_owner_role_at_connect_time_through_the_first_migration_connection_that_is_set()
    {
        var config = Config(
            ("Migrations:OwnerRole", "agrisync_owner"),
            ("ConnectionStrings:UserDb_Migration", Placeholder),
            ("ConnectionStrings:ShramSafalDb_Migration", Migrator));

        var plan = StartupMigrations.ForStartup(config, isProduction: true, Prefix, "UserDb", Runtime);

        plan.Should().NotBeNull();
        plan!.ConnectionName.Should().Be("ShramSafalDb_Migration", "a placeholder is not a setting; production sets the ssf one");
        plan.OwnerRole.Should().Be("agrisync_owner");
        var built = new NpgsqlConnectionStringBuilder(plan.ConnectionString);
        built.Username.Should().Be("agrisync_admin");
        built.Database.Should().Be("agrisync");
        built.Options.Should().Be("-c role=agrisync_owner", "every connection (and every reconnect of a retrying context) takes the role");
    }

    [Fact]
    public void The_context_own_migration_connection_wins_over_the_shared_ones()
    {
        var config = Config(
            ("Migrations:OwnerRole", "agrisync_owner"),
            ("ConnectionStrings:AccountsDb_Migration", Migrator),
            ("ConnectionStrings:UserDb_Migration", "Host=db.internal;Port=5432;Database=agrisync;Username=someone_else;Password=z"));

        StartupMigrations.ForStartup(config, isProduction: true, Prefix, "AccountsDb", Runtime)!.ConnectionName.Should().Be("AccountsDb_Migration");
        StartupMigrations.CandidateNames("ShramSafalDb").Should().Equal("ShramSafalDb_Migration", "UserDb_Migration");
    }

    [Fact]
    public void Outside_production_without_an_owner_role_the_runtime_connection_is_kept_as_before()
    {
        StartupMigrations.ForStartup(Config(), isProduction: false, Prefix, "UserDb", Runtime).Should().BeNull();
        StartupMigrations.ForStartup(Config(("Migrations:OwnerRole", Placeholder)), isProduction: false, Prefix, "UserDb", Runtime)
            .Should().BeNull();
    }

    [Fact]
    public void Outside_production_a_configured_owner_role_is_used_the_same_way()
    {
        var plan = StartupMigrations.ForStartup(
            Config(("Migrations:OwnerRole", "agrisync_owner"), ("ConnectionStrings:UserDb_Migration", Migrator)),
            isProduction: false, Prefix, "UserDb", Runtime);

        plan!.OwnerRole.Should().Be("agrisync_owner");
    }

    [Fact]
    public void The_context_key_is_the_runtime_connection_name()
    {
        StartupMigrations.ContextKey(typeof(User.Infrastructure.Persistence.UserDbContext)).Should().Be("UserDb");
        StartupMigrations.ContextKey(typeof(ShramSafal.Infrastructure.Persistence.ShramSafalDbContext)).Should().Be("ShramSafalDb");
        StartupMigrations.ContextKey(typeof(Accounts.Infrastructure.Persistence.AccountsDbContext)).Should().Be("AccountsDb");
        StartupMigrations.ContextKey(typeof(AgriSync.BuildingBlocks.Analytics.AnalyticsDbContext)).Should().Be("AnalyticsDb");
    }

    [Fact]
    public void An_owner_command_in_production_needs_the_owner_role_too()
    {
        var act = () => StartupMigrations.ForOwnerCommand(
            Config(("ConnectionStrings:UserDb_Migration", Migrator)), isProduction: true, "Refusing to issue pilot codes", "UserDb", Runtime);

        act.Should().Throw<StartupMigrations.RefusedException>().Which.Message
            .Should().Contain("Migrations__OwnerRole").And.Contain("writes only as the role that owns the tables (agrisync_owner)");
    }
}
